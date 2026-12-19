import crypto from 'node:crypto';
import { SubtitleModeSchema } from '@buddy/shared';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { charactersTable, childrenTable } from '../../db/schema.js';
import { hashSecret } from '../../db/seed.js';
import {
  getFamilyTimeZone,
  isValidTimeZone,
  saveFamilyTimeZone,
} from '../../services/environmentContext.js';
import {
  type ParentRouteContext,
  parseHiddenCharacterIds,
  toChildProfileDTO,
} from './shared.js';

export function registerParentChildRoutes(ctx: ParentRouteContext): void {
  const { app, db, pinGuard } = ctx;

  app.put('/api/parent/timezone', pinGuard, async (request, reply) => {
    const parsed = z
      .object({
        familyTimezone: z.string().min(1).max(100),
      })
      .safeParse(request.body);
    if (!parsed.success || !isValidTimeZone(parsed.data.familyTimezone)) {
      return reply.status(400).send({
        error: 'INVALID_TIMEZONE',
        message: '无效的 IANA 时区标识，例如 Asia/Shanghai',
      });
    }
    const saved = saveFamilyTimeZone(db, parsed.data.familyTimezone);
    return { ok: true, familyTimezone: saved };
  });

  app.post('/api/parent/children', pinGuard, async (request, reply) => {
    const schema = z.object({
      name: z.string().trim().min(1, '请输入孩子名字').max(20),
      avatar: z.string().min(1).max(32).default('rabbit'),
      themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#3B82F6'),
      pin: z.string().regex(/^\d{4}$/, 'PIN 码必须是 4 位数字').nullable().optional(),
      subtitleMode: SubtitleModeSchema.default('pinyin'),
      singleSessionReminderMin: z.number().int().min(5).max(120).default(20),
      dailyLimitMin: z.number().int().min(5).max(240).default(45),
      bedtimeStart: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).default('21:00'),
      bedtimeEnd: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).default('07:00'),
      hiddenCharacterIds: z.array(z.string().min(1)).default([]),
    });

    const parsed = schema.safeParse(request.body ?? {});
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: parsed.error.issues[0]?.message || '参数无效',
        details: parsed.error.flatten(),
      });
    }

    const id = `child_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const data = parsed.data;
    db.insert(childrenTable)
      .values({
        id,
        name: data.name,
        avatar: data.avatar,
        themeColor: data.themeColor,
        pinHash: data.pin ? hashSecret(data.pin) : null,
        hiddenCharacterIdsJson: JSON.stringify(Array.from(new Set(data.hiddenCharacterIds))),
        subtitleMode: data.subtitleMode,
        singleSessionReminderMin: data.singleSessionReminderMin,
        dailyLimitMin: data.dailyLimitMin,
        bedtimeStart: data.bedtimeStart,
        bedtimeEnd: data.bedtimeEnd,
        tempExtensionUntil: null,
        createdAt: now,
      })
      .run();

    const created = db.select().from(childrenTable).where(eq(childrenTable.id, id)).get()!;
    return { child: toChildProfileDTO(db, created) };
  });

  app.put('/api/parent/children/:childId', pinGuard, async (request, reply) => {
    const { childId } = request.params as { childId: string };
    const existing = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get();
    if (!existing) {
      return reply.status(404).send({ error: 'CHILD_NOT_FOUND', message: '未找到该孩子档案' });
    }

    const schema = z.object({
      name: z.string().trim().min(1).max(20).optional(),
      avatar: z.string().min(1).max(32).optional(),
      themeColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
      pin: z.string().regex(/^\d{4}$/, 'PIN 码必须是 4 位数字').nullable().optional(),
      clearPin: z.boolean().optional(),
      hiddenCharacterIds: z.array(z.string().min(1)).optional(),
      subtitleMode: SubtitleModeSchema.optional(),
      singleSessionReminderMin: z.number().int().min(5).max(120).optional(),
      dailyLimitMin: z.number().int().min(5).max(240).optional(),
      bedtimeStart: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
      bedtimeEnd: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
      familyTimezone: z.string().min(1).max(100).optional(),
    });

    const parsed = schema.safeParse(request.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: parsed.error.issues[0]?.message || '参数无效',
        details: parsed.error.flatten(),
      });
    }

    const { familyTimezone, pin, clearPin, hiddenCharacterIds, ...restPatch } = parsed.data;
    if (familyTimezone !== undefined) {
      if (!isValidTimeZone(familyTimezone)) {
        return reply.status(400).send({
          error: 'INVALID_TIMEZONE',
          message: '无效的 IANA 时区标识，例如 Asia/Shanghai',
        });
      }
      saveFamilyTimeZone(db, familyTimezone);
    }

    const updateFields: Partial<typeof childrenTable.$inferInsert> = { ...restPatch };
    if (clearPin || pin === null) {
      updateFields.pinHash = null;
    } else if (typeof pin === 'string') {
      updateFields.pinHash = hashSecret(pin);
    }
    if (hiddenCharacterIds !== undefined) {
      updateFields.hiddenCharacterIdsJson = JSON.stringify(Array.from(new Set(hiddenCharacterIds)));
    }

    if (Object.keys(updateFields).length > 0) {
      db.update(childrenTable)
        .set(updateFields)
        .where(eq(childrenTable.id, childId))
        .run();
    }

    const updated = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get()!;
    return {
      ok: true,
      child: toChildProfileDTO(db, updated),
      familyTimezone: getFamilyTimeZone(db),
    };
  });

  app.delete('/api/parent/children/:childId', pinGuard, async (request, reply) => {
    const { childId } = request.params as { childId: string };
    const allChildren = db.select({ id: childrenTable.id }).from(childrenTable).all();
    const exists = allChildren.some((c) => c.id === childId);
    if (!exists) {
      return reply.status(404).send({ error: 'CHILD_NOT_FOUND', message: '未找到该孩子档案' });
    }
    if (allChildren.length <= 1) {
      return reply.status(400).send({
        error: 'LAST_CHILD_CANNOT_DELETE',
        message: '至少需要保留 1 个孩子档案，无法删除最后一个孩子。',
      });
    }

    db.delete(childrenTable).where(eq(childrenTable.id, childId)).run();
    ctx.debugController?.setEnabled(false);
    return { ok: true, deletedId: childId };
  });

  app.put(
    '/api/parent/children/:childId/characters/:characterId/visibility',
    pinGuard,
    async (request, reply) => {
      const { childId, characterId } = request.params as {
        childId: string;
        characterId: string;
      };
      const body = z.object({ visible: z.boolean() }).safeParse(request.body ?? {});
      if (!body.success) {
        return reply.status(400).send({ error: 'INVALID_PAYLOAD' });
      }

      const child = db.select().from(childrenTable).where(eq(childrenTable.id, childId)).get();
      if (!child) {
        return reply.status(404).send({ error: 'CHILD_NOT_FOUND' });
      }
      const ch = db
        .select({ id: charactersTable.id })
        .from(charactersTable)
        .where(eq(charactersTable.id, characterId))
        .get();
      if (!ch) {
        return reply.status(404).send({ error: 'CHARACTER_NOT_FOUND' });
      }

      const hiddenSet = new Set(parseHiddenCharacterIds(child.hiddenCharacterIdsJson));
      if (body.data.visible) {
        hiddenSet.delete(characterId);
      } else {
        hiddenSet.add(characterId);
      }
      const nextHidden = Array.from(hiddenSet);
      db.update(childrenTable)
        .set({ hiddenCharacterIdsJson: JSON.stringify(nextHidden) })
        .where(eq(childrenTable.id, childId))
        .run();

      return { ok: true, visible: body.data.visible, hiddenCharacterIds: nextHidden };
    },
  );

  app.post('/api/parent/children/:childId/extend', pinGuard, async (request, reply) => {
    const { childId } = request.params as { childId: string };
    const body = z
      .object({ minutes: z.number().int().min(5).max(60).default(15) })
      .safeParse(request.body ?? {});
    if (!body.success) return reply.status(400).send({ error: 'INVALID_PAYLOAD' });

    const until = new Date(Date.now() + body.data.minutes * 60 * 1000).toISOString();
    const res = db
      .update(childrenTable)
      .set({ tempExtensionUntil: until })
      .where(eq(childrenTable.id, childId))
      .run();
    if (res.changes === 0) {
      return reply.status(404).send({ error: 'CHILD_NOT_FOUND' });
    }

    return { ok: true, tempExtensionUntil: until };
  });
}
