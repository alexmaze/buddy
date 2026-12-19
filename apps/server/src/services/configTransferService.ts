import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BuddyConfigBundle,
  CharacterExpression,
  CharacterLore,
  ConfigImportRequest,
  ConfigImportResultDTO,
  ExportedCharacter,
  ExportedChildConfig,
  PeerRelation,
} from '@buddy/shared';
import { asc, eq } from 'drizzle-orm';
import type { AppConfig } from '../config.js';
import type { BuddyDB } from '../db/client.js';
import { charactersTable, childrenTable } from '../db/schema.js';
import {
  getFamilyTimeZone,
  isValidTimeZone,
  saveFamilyTimeZone,
} from './environmentContext.js';
import {
  getStoredMcpSettings,
  replaceStoredMcpSettings,
} from './mcpConfigService.js';
import {
  getStoredModelSettings,
  invalidateModelSettingsCache,
  parseCharacterModelOverride,
  saveModelSettings,
} from './modelConfigService.js';
import { generateCharacterSvgExpressions } from './visualGenerator.js';

const ALL_EXPRESSIONS: CharacterExpression[] = [
  'idle',
  'listening',
  'thinking',
  'happy',
  'surprised',
  'comforting',
  'sleepy',
];

function areExpressionsUsableOnDisk(
  uploadsDir: string,
  expressions: Record<string, string>,
): boolean {
  const resolvedRoot = path.resolve(uploadsDir);
  for (const key of ALL_EXPRESSIONS) {
    const val = expressions[key];
    if (!val || typeof val !== 'string') return false;
    if (val.startsWith('/avatars/')) {
      if (val.includes('..')) return false;
      continue;
    }
    if (val.startsWith('/uploads/')) {
      const relPath = val.replace(/^\/uploads\//, '').split('?')[0] ?? '';
      if (!relPath) return false;
      const targetPath = path.resolve(resolvedRoot, relPath);
      if (!targetPath.startsWith(`${resolvedRoot}${path.sep}`) || !fs.existsSync(targetPath)) {
        return false;
      }
      continue;
    }
    // Reject arbitrary external URLs or unsafe schemes
    return false;
  }
  return true;
}

export function exportFullConfigBundle(db: BuddyDB, config: AppConfig, includeSecrets = false): BuddyConfigBundle {
  const storedModels = getStoredModelSettings(db, config);
  const storedMcp = getStoredMcpSettings(db);

  const charRows = db
    .select()
    .from(charactersTable)
    .orderBy(asc(charactersTable.createdAt))
    .all();

  const characters: ExportedCharacter[] = charRows.map((ch) => ({
    slug: ch.slug,
    name: ch.name,
    lore: JSON.parse(ch.loreJson) as CharacterLore,
    voiceProvider: ch.voiceProvider,
    voiceId: ch.voiceId,
    expressions: JSON.parse(ch.expressionsJson) as Record<string, string>,
    peerRelations: JSON.parse(ch.peerRelationsJson) as PeerRelation[],
    modelOverride: parseCharacterModelOverride(ch.modelOverrideJson),
    isActive: ch.isActive,
  }));

  const charIdToSlug = new Map(charRows.map((ch) => [ch.id, ch.slug]));

  const childRows = db
    .select()
    .from(childrenTable)
    .orderBy(asc(childrenTable.createdAt))
    .all();

  const children: ExportedChildConfig[] = childRows.map((c) => {
    let hiddenIds: string[] = [];
    try {
      const parsed = JSON.parse(c.hiddenCharacterIdsJson || '[]');
      if (Array.isArray(parsed)) {
        hiddenIds = parsed.filter((x): x is string => typeof x === 'string');
      }
    } catch {
      hiddenIds = [];
    }
    const hiddenCharacterSlugs = hiddenIds
      .map((id) => charIdToSlug.get(id))
      .filter((s): s is string => Boolean(s));

    return {
      id: c.id,
      name: c.name,
      avatar: c.avatar || 'bear',
      themeColor: c.themeColor || '#F59E0B',
      hiddenCharacterSlugs,
      subtitleMode: c.subtitleMode as 'pinyin' | 'hanzi' | 'hidden',
      singleSessionReminderMin: c.singleSessionReminderMin,
      dailyLimitMin: c.dailyLimitMin,
      bedtimeStart: c.bedtimeStart,
      bedtimeEnd: c.bedtimeEnd,
    };
  });

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    familyTimezone: getFamilyTimeZone(db),
    modelSettings: !includeSecrets ? undefined : {
      providers: storedModels.providers.map((p) => ({
        id: p.id,
        name: p.name,
        api: p.api,
        baseUrl: p.baseUrl,
        apiKey: p.apiKey,
        thinkingFormat: p.thinkingFormat,
        headers: p.headers,
        enabled: p.enabled,
      })),
      slots: storedModels.slots,
      voice: {
        enabled: storedModels.voice.enabled,
        provider: storedModels.voice.provider,
        apiKey: storedModels.voice.apiKey,
        asrEndpoint: storedModels.voice.asrEndpoint,
        asrResourceId: storedModels.voice.asrResourceId,
        ttsBaseUrl: storedModels.voice.ttsBaseUrl,
        ttsModelId: storedModels.voice.ttsModelId,
        ttsAudioFormat: storedModels.voice.ttsAudioFormat,
        defaultSpeedRatio: storedModels.voice.defaultSpeedRatio,
        defaultVolumeRatio: storedModels.voice.defaultVolumeRatio,
        customVoices: storedModels.voice.customVoices,
      },
    },
    mcpSettings: !includeSecrets ? undefined : {
      servers: storedMcp.servers.map((s) => ({
        id: s.id,
        name: s.name,
        enabled: s.enabled,
        transport: s.transport,
        url: s.url,
        headers: s.headers,
        timeoutMs: s.timeoutMs,
        disabledTools: s.disabledTools,
        cachedTools: s.cachedTools,
      })),
    },
    characters,
    children,
  };
}

export function importFullConfigBundle(
  db: BuddyDB,
  config: AppConfig,
  req: ConfigImportRequest,
): ConfigImportResultDTO {
  const { bundle, options } = req;

  try {
    const result = db.transaction((tx) => {
      const txDb = tx as unknown as BuddyDB;
      let importedModelSettings = false;
    let importedMcpSettings = false;
    let charactersUpdated = 0;
    let charactersCreated = 0;
    let childrenUpdated = 0;
    let childrenCreated = 0;

    // 0. Family Timezone (when present and valid)
    if (bundle.familyTimezone && isValidTimeZone(bundle.familyTimezone)) {
      saveFamilyTimeZone(txDb, bundle.familyTimezone);
    }

    // 1. Model & Voice Settings (full replace)
    if (options.importModelSettings && bundle.modelSettings) {
      const normalizedProviders = bundle.modelSettings.providers.map((p) => ({
        ...p,
        ...(p.apiKey === '' ? { clearApiKey: true } : {}),
      }));
      const normalizedVoice = {
        ...bundle.modelSettings.voice,
        ...(bundle.modelSettings.voice.apiKey === '' ? { clearApiKey: true } : {}),
      };
      saveModelSettings(txDb, config, {
        providers: normalizedProviders,
        slots: bundle.modelSettings.slots,
        voice: normalizedVoice,
      });
      importedModelSettings = true;
    }

    // 1b. Remote MCP Settings (full replace when present)
    if (options.importMcpSettings && bundle.mcpSettings) {
      replaceStoredMcpSettings(
        txDb,
        bundle.mcpSettings.servers.map((s) => ({
          id: s.id.trim(),
          name: s.name.trim(),
          enabled: s.enabled,
          transport: s.transport,
          url: s.url.trim(),
          headers: s.headers ?? {},
          timeoutMs: s.timeoutMs,
          disabledTools: [...new Set([...(s.disabledTools ?? []), ...(s.cachedTools ?? []).map((t) => t.name)])],
          cachedTools: s.cachedTools ?? [],
          lastSyncedAt: null,
          lastError: null,
        })),
      );
      importedMcpSettings = true;
    }

    // 2. Characters (safe upsert by slug; never delete existing rows to protect memories/sessions)
    if (options.importCharacters && Array.isArray(bundle.characters)) {
      const now = new Date().toISOString();
      for (const ch of bundle.characters) {
        const existing = txDb
          .select()
          .from(charactersTable)
          .where(eq(charactersTable.slug, ch.slug))
          .get();

        const modelOverrideJson = ch.modelOverride ? JSON.stringify(ch.modelOverride) : null;

        if (existing) {
          const nextExpressionsJson = areExpressionsUsableOnDisk(
            config.uploadsDir,
            ch.expressions,
          )
            ? JSON.stringify(ch.expressions)
            : existing.expressionsJson;

          txDb
            .update(charactersTable)
            .set({
              name: ch.name.trim(),
              loreJson: JSON.stringify(ch.lore),
              voiceProvider: ch.voiceProvider,
              voiceId: ch.voiceId,
              expressionsJson: nextExpressionsJson,
              peerRelationsJson: JSON.stringify(ch.peerRelations),
              modelOverrideJson,
              isActive: ch.isActive,
            })
            .where(eq(charactersTable.id, existing.id))
            .run();
          charactersUpdated += 1;
        } else {
          const expressions = areExpressionsUsableOnDisk(config.uploadsDir, ch.expressions)
            ? ch.expressions
            : generateCharacterSvgExpressions(
                config.uploadsDir,
                ch.slug,
                ch.name,
                ch.lore.themeColor,
                ch.lore.accentColor,
              );

          txDb
            .insert(charactersTable)
            .values({
              id: `char_${crypto.randomUUID().slice(0, 8)}`,
              slug: ch.slug,
              name: ch.name.trim(),
              loreJson: JSON.stringify(ch.lore),
              voiceProvider: ch.voiceProvider,
              voiceId: ch.voiceId,
              expressionsJson: JSON.stringify(expressions),
              peerRelationsJson: JSON.stringify(ch.peerRelations),
              modelOverrideJson,
              isActive: ch.isActive,
              createdAt: now,
            })
            .run();
          charactersCreated += 1;
        }
      }
    }

    // 3. Children profiles & guardrails (safe upsert by id; never delete existing rows)
    if (options.importChildren && Array.isArray(bundle.children)) {
      const now = new Date().toISOString();
      const allCharsNow = txDb
        .select({ id: charactersTable.id, slug: charactersTable.slug })
        .from(charactersTable)
        .all();
      const slugToCharId = new Map(allCharsNow.map((c) => [c.slug, c.id]));

      for (const child of bundle.children) {
        const hiddenIds = (child.hiddenCharacterSlugs ?? [])
          .map((slug) => slugToCharId.get(slug))
          .filter((id): id is string => Boolean(id));

        const existing = txDb
          .select()
          .from(childrenTable)
          .where(eq(childrenTable.id, child.id))
          .get();

        if (existing) {
          txDb
            .update(childrenTable)
            .set({
              name: child.name.trim(),
              avatar: child.avatar || existing.avatar || 'bear',
              themeColor: child.themeColor || existing.themeColor || '#F59E0B',
              hiddenCharacterIdsJson: JSON.stringify(Array.from(new Set(hiddenIds))),
              subtitleMode: child.subtitleMode,
              singleSessionReminderMin: child.singleSessionReminderMin,
              dailyLimitMin: child.dailyLimitMin,
              bedtimeStart: child.bedtimeStart,
              bedtimeEnd: child.bedtimeEnd,
            })
            .where(eq(childrenTable.id, existing.id))
            .run();
          childrenUpdated += 1;
        } else {
          txDb
            .insert(childrenTable)
            .values({
              id: child.id,
              name: child.name.trim(),
              avatar: child.avatar || 'bear',
              themeColor: child.themeColor || '#F59E0B',
              pinHash: null,
              hiddenCharacterIdsJson: JSON.stringify(Array.from(new Set(hiddenIds))),
              subtitleMode: child.subtitleMode,
              singleSessionReminderMin: child.singleSessionReminderMin,
              dailyLimitMin: child.dailyLimitMin,
              bedtimeStart: child.bedtimeStart,
              bedtimeEnd: child.bedtimeEnd,
              createdAt: now,
            })
            .run();
          childrenCreated += 1;
        }
      }
    }

      return {
        ok: true as const,
        importedModelSettings,
        importedMcpSettings,
        charactersUpdated,
        charactersCreated,
        childrenUpdated,
        childrenCreated,
      };
    });
    if (result.importedModelSettings) {
      invalidateModelSettingsCache(db);
    }
    return result;
  } catch (err) {
    invalidateModelSettingsCache(db);
    throw err;
  }
}
