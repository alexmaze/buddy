import {
  ConfigImportRequestSchema,
  McpServerInputSchema,
  McpSettingsUpdateSchema,
  ModelSettingsUpdateSchema,
  ModelSlotIdSchema,
  ModelThinkingLevelSchema,
} from '@buddy/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { appConfigTable } from '../../db/schema.js';
import { hashSecret, verifySecret } from '../../db/seed.js';
import {
  exportFullConfigBundle,
  importFullConfigBundle,
} from '../../services/configTransferService.js';
import { testMcpServerConnection } from '../../services/mcpClientService.js';
import {
  getStoredMcpSettings,
  saveMcpSettings,
  toPublicMcpSettingsDTO,
  updateMcpServerSyncResult,
} from '../../services/mcpConfigService.js';
import {
  getStoredModelSettings,
  saveModelSettings,
  toPublicModelSettingsDTO,
} from '../../services/modelConfigService.js';
import type { ParentRouteContext } from './shared.js';

export function registerParentSettingsRoutes(ctx: ParentRouteContext): void {
  const { app, db, config, modelResolver, forceMockAi, pinGuard } = ctx;

  // Model & Voice Configuration Center
  app.get('/api/parent/model-settings', pinGuard, async () => {
    const stored = getStoredModelSettings(db, config);
    return toPublicModelSettingsDTO(stored, forceMockAi);
  });

  app.put('/api/parent/model-settings', pinGuard, async (request, reply) => {
    const parsed = ModelSettingsUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      const summary = parsed.error.issues
        .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
        .join('；');
      request.log.warn({ issues: parsed.error.issues }, 'Invalid model-settings payload');
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: summary || 'INVALID_PAYLOAD',
        details: parsed.error.flatten(),
      });
    }
    const saved = saveModelSettings(db, config, parsed.data);
    return toPublicModelSettingsDTO(saved, forceMockAi);
  });

  app.post('/api/parent/model-settings/test', pinGuard, async (request, reply) => {
    const body = z
      .object({
        slotId: ModelSlotIdSchema.optional(),
        providerId: z.string().min(1).max(64).optional(),
        modelId: z.string().min(1).max(200).optional(),
        thinkingLevel: ModelThinkingLevelSchema.optional(),
      })
      .safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD', details: body.error.flatten() });
    }
    return modelResolver.testModelConnection(body.data);
  });

  app.post('/api/parent/model-settings/test-voice', pinGuard, async () => {
    return modelResolver.testVoiceConnection();
  });

  // Full System Config Export / Import
  app.get('/api/parent/config/export', pinGuard, async () => {
    return exportFullConfigBundle(db, config);
  });

  app.post('/api/parent/config/import', pinGuard, async (request, reply) => {
    const parsed = ConfigImportRequestSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'INVALID_CONFIG_BUNDLE', details: parsed.error.flatten() });
    }
    return importFullConfigBundle(db, config, parsed.data);
  });

  // Remote MCP Tools Configuration
  app.get('/api/parent/mcp-settings', pinGuard, async () => {
    const stored = getStoredMcpSettings(db);
    return toPublicMcpSettingsDTO(stored);
  });

  app.put('/api/parent/mcp-settings', pinGuard, async (request, reply) => {
    const parsed = McpSettingsUpdateSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: parsed.error.issues[0]?.message ?? 'MCP 配置格式不正确',
        details: parsed.error.flatten(),
      });
    }
    const saved = saveMcpSettings(db, parsed.data);
    return toPublicMcpSettingsDTO(saved);
  });

  app.post('/api/parent/mcp-settings/test', pinGuard, async (request, reply) => {
    const parsed = z
      .object({
        serverId: z.string().min(1).max(64).optional(),
        server: McpServerInputSchema.optional(),
      })
      .refine((v) => Boolean(v.serverId || v.server), {
        message: '请提供要测试的 MCP 服务配置或 ID',
      })
      .safeParse(request.body);

    if (!parsed.success) {
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: parsed.error.issues[0]?.message ?? '测试参数不正确',
      });
    }

    const stored = getStoredMcpSettings(db);
    const storedById = parsed.data.serverId
      ? stored.servers.find((s) => s.id === parsed.data.serverId)
      : parsed.data.server
        ? stored.servers.find((s) => s.id === parsed.data.server!.id)
        : undefined;

    let targetServer: {
      id: string;
      url: string;
      transport: 'auto' | 'streamable-http' | 'sse';
      headers: Record<string, string>;
      timeoutMs: number;
    };

    if (parsed.data.server) {
      const input = parsed.data.server;
      const prevHeaders = storedById?.headers ?? {};
      const prevLower = new Map<string, string>();
      for (const [k, v] of Object.entries(prevHeaders)) {
        prevLower.set(k.toLowerCase(), v);
      }
      const headers: Record<string, string> = {};
      for (const h of input.headers) {
        const key = h.key.trim();
        if (!key) continue;
        if (h.keepExisting) {
          const preserved = prevHeaders[key] ?? prevLower.get(key.toLowerCase());
          if (preserved !== undefined) {
            headers[key] = preserved;
            continue;
          }
        }
        if (typeof h.value === 'string' && h.value.length > 0) {
          headers[key] = h.value;
        }
      }
      targetServer = {
        id: input.id.trim(),
        url: input.url.trim(),
        transport: input.transport,
        headers,
        timeoutMs: input.timeoutMs,
      };
    } else {
      if (!storedById) {
        return reply.status(404).send({
          error: 'NOT_FOUND',
          message: '未找到该 MCP 服务，请先保存配置后再测试。',
        });
      }
      targetServer = {
        id: storedById.id,
        url: storedById.url,
        transport: storedById.transport,
        headers: storedById.headers,
        timeoutMs: storedById.timeoutMs,
      };
    }

    const result = await testMcpServerConnection(targetServer);

    if (storedById) {
      updateMcpServerSyncResult(db, storedById.id, {
        ...(result.ok ? { tools: result.tools, lastSyncedAt: new Date().toISOString() } : {}),
        lastError: result.ok ? null : (result.error ?? '连接失败'),
      });
    }

    return {
      result,
      settings: toPublicMcpSettingsDTO(getStoredMcpSettings(db)),
    };
  });

  // Security: Update Family Password & Parent PIN
  app.put('/api/parent/security/credentials', pinGuard, async (request, reply) => {
    const body = z
      .object({
        currentPin: z.string().min(4).max(8),
        newPin: z
          .string()
          .regex(/^\d{4}$/, 'PIN 码需为固定 4 位数字')
          .optional(),
        newFamilyPassword: z.string().min(6, '家庭密码至少 6 位').max(64).optional(),
      })
      .refine((data) => Boolean(data.newPin || data.newFamilyPassword), {
        message: '请至少填写一项需要修改的凭据',
      })
      .safeParse(request.body);

    if (!body.success) {
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: body.error.issues[0]?.message ?? '输入格式不正确',
      });
    }

    const pinRow = db
      .select()
      .from(appConfigTable)
      .where(eq(appConfigTable.key, 'parent_pin_hash'))
      .get();

    if (!pinRow || !verifySecret(body.data.currentPin, pinRow.value)) {
      return reply.status(403).send({ error: 'INVALID_PIN', message: '当前家长 PIN 码不正确' });
    }

    const now = new Date().toISOString();
    if (body.data.newPin) {
      db.update(appConfigTable)
        .set({ value: hashSecret(body.data.newPin), updatedAt: now })
        .where(eq(appConfigTable.key, 'parent_pin_hash'))
        .run();
    }

    if (body.data.newFamilyPassword) {
      db.insert(appConfigTable)
        .values({
          key: 'family_password_hash',
          value: hashSecret(body.data.newFamilyPassword),
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: appConfigTable.key,
          set: { value: hashSecret(body.data.newFamilyPassword), updatedAt: now },
        })
        .run();
    }

    return {
      ok: true,
      updatedPin: Boolean(body.data.newPin),
      updatedFamilyPassword: Boolean(body.data.newFamilyPassword),
    };
  });
}
