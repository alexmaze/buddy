import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CharacterExpression,
  CharacterLore,
  CharacterVoicePreviewDTO,
  PeerRelation,
  ResetCharacterMemoryResultDTO,
  WhisperProgressEntry,
} from '@buddy/shared';
import {
  CharacterExpressionSchema,
  CharacterModelOverrideSchema,
} from '@buddy/shared';
import { and, asc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { safeJsonParse } from '../../agent/oneShotLlm.js';
import {
  charactersTable,
  childCharacterRelationsTable,
  childrenTable,
  explorationCardsTable,
  sessionsTable,
  whispersTable,
} from '../../db/schema.js';
import {
  CharacterGenerationError,
  generateAiCharacterDraft,
} from '../../services/characterGenerator.js';
import { getFamilyTimeZone } from '../../services/environmentContext.js';
import { formatLocalDate } from '../../services/guardrailService.js';
import { EMPTY_MEMORY } from '../../services/memoryService.js';
import {
  AvatarGenerationError,
  buildFallbackAvatarDraft,
  composeAvatarSvgs,
  generateAiCharacterAvatarDraft,
  generateCharacterSvgExpressions,
  saveCharacterAvatarSvgs,
} from '../../services/visualGenerator.js';
import {
  AvatarSvgDraftSchema,
  BUILTIN_CHARACTER_SLUGS,
  CharacterLoreInputSchema,
  type ParentRouteContext,
  mapCharacterRow,
  parseHiddenCharacterIds,
} from './shared.js';

export function registerParentCharacterRoutes(ctx: ParentRouteContext): void {
  const { app, db, config, modelResolver, pinGuard } = ctx;

  app.get('/api/parent/characters', pinGuard, async (request) => {
    const query = (request.query as { childId?: string }) ?? {};
    const childRow = query.childId
      ? db.select().from(childrenTable).where(eq(childrenTable.id, query.childId)).get()
      : db.select().from(childrenTable).orderBy(asc(childrenTable.createdAt)).get();

    const relRows = childRow
      ? db
          .select()
          .from(childCharacterRelationsTable)
          .where(eq(childCharacterRelationsTable.childId, childRow.id))
          .all()
      : [];
    const relMap = new Map(relRows.map((r) => [r.characterId, r]));
    const hiddenSet = new Set(parseHiddenCharacterIds(childRow?.hiddenCharacterIdsJson));

    const rows = db.select().from(charactersTable).orderBy(asc(charactersTable.createdAt)).all();
    return {
      characters: rows.map((ch) =>
        mapCharacterRow(ch, relMap.get(ch.id), !hiddenSet.has(ch.id)),
      ),
    };
  });

  app.post('/api/parent/characters/generate-draft', pinGuard, async (request, reply) => {
    const partialLoreSchema = z.object({
      identity: z.string().max(300).optional(),
      personality: z.array(z.string()).optional(),
      hobbies: z.array(z.string()).optional(),
      quirks: z.array(z.string()).optional(),
      catchphrases: z.array(z.string()).optional(),
      speakingStyle: z.string().max(300).optional(),
      favoriteTopics: z.array(z.string()).optional(),
      themeColor: z.string().max(20).optional(),
      accentColor: z.string().max(20).optional(),
      greetingHint: z.string().max(100).optional(),
      greetingHints: z.array(z.string().max(100)).max(20).optional(),
      appearancePrompt: z.string().max(600).optional(),
    });

    const body = z
      .object({
        prompt: z.string().max(600).optional(),
        revisionInstruction: z.string().max(600).optional(),
        currentDraft: z
          .object({
            name: z.string().max(30).optional(),
            voiceId: z.string().max(100).optional(),
            lore: partialLoreSchema.optional(),
          })
          .optional(),
      })
      .refine(
        (val) => Boolean(val.prompt?.trim() || val.revisionInstruction?.trim()),
        { message: '请输入角色想法或修改意见' },
      )
      .safeParse(request.body ?? {});

    if (!body.success) {
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: '请输入角色想法或修改意见',
        details: body.error.flatten(),
      });
    }

    try {
      const runtime = modelResolver.resolve('character_generator');
      const result = await generateAiCharacterDraft(runtime, {
        prompt: body.data.prompt,
        revisionInstruction: body.data.revisionInstruction,
        currentDraft: body.data.currentDraft,
      });
      return { result };
    } catch (err) {
      if (err instanceof CharacterGenerationError) {
        const status = err.code === 'CHARACTER_AI_UNAVAILABLE' ? 400 : 502;
        return reply.status(status).send({ error: err.code, message: err.message });
      }
      const message = err instanceof Error ? err.message : 'AI 生成角色失败';
      return reply.status(502).send({ error: 'CHARACTER_GENERATION_FAILED', message });
    }
  });

  app.post('/api/parent/characters/voice-preview', pinGuard, async (request, reply) => {
    const body = z
      .object({
        voiceId: z.string().trim().min(1).max(120),
        text: z.string().trim().max(120).optional(),
      })
      .safeParse(request.body ?? {});

    if (!body.success) {
      return reply.status(400).send({
        error: 'INVALID_PAYLOAD',
        message: '请选择有效的音色',
        details: body.error.flatten(),
      });
    }

    const voiceId = body.data.voiceId;
    const sampleText =
      body.data.text && body.data.text.length > 0
        ? body.data.text
        : '你好呀，我是你的成长伙伴，很高兴认识你，今天想一起聊点什么呢？';

    const voiceRuntime = modelResolver.resolveVoice();
    if (voiceRuntime.tts.mode !== 'volcengine') {
      const fallback: CharacterVoicePreviewDTO = {
        mode: 'browser_fallback',
        voiceId,
        text: sampleText,
        audioBase64: null,
        mimeType: null,
      };
      return fallback;
    }

    const abortController = new AbortController();
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      abortController.abort();
    }, 15_000);

    const onClientClose = () => {
      if (!reply.raw.writableEnded) {
        abortController.abort();
      }
    };
    reply.raw.on('close', onClientClose);

    try {
      const chunks: Buffer[] = [];
      const ttsFormat = voiceRuntime.config.ttsAudioFormat ?? 'mp3';
      let mimeType = ttsFormat === 'mp3' ? 'audio/mpeg' : 'audio/pcm;rate=24000';
      const session = voiceRuntime.tts.openStream(
        {
          voiceId,
          format: ttsFormat,
          speedRatio: voiceRuntime.config.defaultSpeedRatio,
          volumeRatio: voiceRuntime.config.defaultVolumeRatio,
          signal: abortController.signal,
        },
        (chunk) => {
          if (chunk.data.length > 0) {
            chunks.push(chunk.data);
          }
          if (chunk.mimeType) {
            mimeType = chunk.mimeType;
          }
        },
      );

      session.pushText(sampleText, true);
      await session.finish();

      if (timedOut) {
        return reply.status(504).send({
          error: 'VOICE_PREVIEW_TIMEOUT',
          message: '语音试听生成超时，请稍后重试',
        });
      }
      if (abortController.signal.aborted) {
        return reply.status(499).send({ error: 'VOICE_PREVIEW_ABORTED' });
      }
      if (chunks.length === 0) {
        return reply.status(502).send({
          error: 'VOICE_PREVIEW_EMPTY',
          message: '未能获取到语音音频，请检查音色配置或稍后重试',
        });
      }

      const result: CharacterVoicePreviewDTO = {
        mode: 'volcengine',
        voiceId,
        text: sampleText,
        audioBase64: Buffer.concat(chunks).toString('base64'),
        mimeType,
      };
      return result;
    } catch (err) {
      if (timedOut) {
        return reply.status(504).send({
          error: 'VOICE_PREVIEW_TIMEOUT',
          message: '语音试听生成超时，请稍后重试',
        });
      }
      if (abortController.signal.aborted) {
        return reply.status(499).send({ error: 'VOICE_PREVIEW_ABORTED' });
      }
      const message = err instanceof Error ? err.message : '生成语音试听失败';
      return reply.status(502).send({ error: 'VOICE_PREVIEW_FAILED', message });
    } finally {
      clearTimeout(timeoutId);
      reply.raw.off('close', onClientClose);
    }
  });

  app.post('/api/parent/characters', pinGuard, async (request, reply) => {
    const body = z
      .object({
        name: z.string().min(1).max(30),
        slug: z.string().min(1).max(40).optional(),
        voiceId: z.string().min(1).default('multi_female_tuanzi_v3_uranus_bigtts'),
        lore: CharacterLoreInputSchema,
        modelOverride: CharacterModelOverrideSchema.nullable().optional(),
      })
      .safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD', details: body.error.flatten() });
    }

    let baseSlug = (body.data.slug ?? `char-${Date.now().toString(36)}`)
      .toLowerCase()
      .replace(/[^a-z0-9_-]/g, '-');
    const slugExists = db
      .select({ id: charactersTable.id })
      .from(charactersTable)
      .where(eq(charactersTable.slug, baseSlug))
      .get();
    if (slugExists) {
      baseSlug = `${baseSlug}-${crypto.randomUUID().slice(0, 4)}`;
    }
    const id = `char_${crypto.randomUUID().slice(0, 8)}`;
    const expressions = generateCharacterSvgExpressions(
      config.uploadsDir,
      baseSlug,
      body.data.name,
      body.data.lore.themeColor,
      body.data.lore.accentColor,
    );
    const now = new Date().toISOString();

    db.insert(charactersTable)
      .values({
        id,
        slug: baseSlug,
        name: body.data.name.trim(),
        loreJson: JSON.stringify(body.data.lore),
        voiceProvider: 'volcengine',
        voiceId: body.data.voiceId,
        expressionsJson: JSON.stringify(expressions),
        peerRelationsJson: '[]',
        modelOverrideJson: body.data.modelOverride ? JSON.stringify(body.data.modelOverride) : null,
        isActive: true,
        createdAt: now,
      })
      .run();

    const created = db.select().from(charactersTable).where(eq(charactersTable.id, id)).get()!;
    return { character: mapCharacterRow(created) };
  });

  app.patch('/api/parent/characters/:characterId', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });

    const body = z
      .object({
        name: z.string().min(1).max(30).optional(),
        voiceId: z.string().min(1).optional(),
        lore: CharacterLoreInputSchema.optional(),
        modelOverride: CharacterModelOverrideSchema.nullable().optional(),
        isActive: z.boolean().optional(),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'INVALID_PAYLOAD' });

    const nextModelOverrideJson =
      body.data.modelOverride === undefined
        ? existing.modelOverrideJson
        : body.data.modelOverride === null
          ? null
          : JSON.stringify(body.data.modelOverride);

    db.update(charactersTable)
      .set({
        name: body.data.name ? body.data.name.trim() : existing.name,
        voiceId: body.data.voiceId ?? existing.voiceId,
        loreJson: body.data.lore ? JSON.stringify(body.data.lore) : existing.loreJson,
        modelOverrideJson: nextModelOverrideJson,
        isActive: body.data.isActive !== undefined ? body.data.isActive : existing.isActive,
      })
      .where(eq(charactersTable.id, characterId))
      .run();

    const updated = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get()!;
    return { character: mapCharacterRow(updated) };
  });

  app.delete('/api/parent/characters/:characterId', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });

    db.transaction((tx) => {
      tx.delete(whispersTable).where(eq(whispersTable.characterId, characterId)).run();

      const otherChars = tx
        .select({ id: charactersTable.id, peerRelationsJson: charactersTable.peerRelationsJson })
        .from(charactersTable)
        .where(ne(charactersTable.id, characterId))
        .all();

      for (const other of otherChars) {
        const peers = safeJsonParse<PeerRelation[]>(other.peerRelationsJson, []);
        if (!Array.isArray(peers)) continue;
        const filtered = peers.filter((p) => p.characterSlug !== existing.slug);
        if (filtered.length !== peers.length) {
          tx.update(charactersTable)
            .set({ peerRelationsJson: JSON.stringify(filtered) })
            .where(eq(charactersTable.id, other.id))
            .run();
        }
      }

      const allChildren = tx
        .select({ id: childrenTable.id, hiddenCharacterIdsJson: childrenTable.hiddenCharacterIdsJson })
        .from(childrenTable)
        .all();
      for (const child of allChildren) {
        const hidden = parseHiddenCharacterIds(child.hiddenCharacterIdsJson);
        const filtered = hidden.filter((id) => id !== characterId);
        if (filtered.length !== hidden.length) {
          tx.update(childrenTable)
            .set({ hiddenCharacterIdsJson: JSON.stringify(filtered) })
            .where(eq(childrenTable.id, child.id))
            .run();
        }
      }

      tx.delete(charactersTable).where(eq(charactersTable.id, characterId)).run();
    });

    const safeSlug = existing.slug.replace(/[^a-z0-9_-]/gi, '-').toLowerCase();
    const avatarsRoot = path.resolve(config.uploadsDir, 'avatars');
    const targetDir = path.resolve(avatarsRoot, safeSlug);
    if (safeSlug && targetDir.startsWith(`${avatarsRoot}${path.sep}`)) {
      try {
        fs.rmSync(targetDir, { recursive: true, force: true });
      } catch (err) {
        request.log.warn({ err, targetDir }, 'Failed to clean up deleted character avatar directory');
      }
    }

    ctx.debugController?.setEnabled(false);
    return { ok: true, deletedId: characterId };
  });

  app.post('/api/parent/characters/:characterId/reset-memory', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });

    const body = z
      .object({ childId: z.string().min(1).optional() })
      .safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD', details: body.error.flatten() });
    }
    const targetChildId = body.data.childId;
    const lore = safeJsonParse<Partial<CharacterLore>>(existing.loreJson, {});
    const now = new Date().toISOString();
    const today = formatLocalDate(new Date(), getFamilyTimeZone(db));

    let deletedSessions = 0;
    let deletedCards = 0;
    let clearedWhisperProgress = 0;

    db.transaction((tx) => {
      const sessionCond = targetChildId
        ? and(eq(sessionsTable.characterId, characterId), eq(sessionsTable.childId, targetChildId))
        : eq(sessionsTable.characterId, characterId);
      tx.run(sql`DELETE FROM opening_exposures WHERE character_id=${characterId}
        AND (${targetChildId ?? null} IS NULL OR child_id=${targetChildId ?? null})`);
      deletedSessions = tx.delete(sessionsTable).where(sessionCond).run().changes;

      const cardCond = targetChildId
        ? and(
            eq(explorationCardsTable.characterId, characterId),
            eq(explorationCardsTable.childId, targetChildId),
          )
        : eq(explorationCardsTable.characterId, characterId);
      deletedCards = tx.delete(explorationCardsTable).where(cardCond).run().changes;

      const relCond = targetChildId
        ? and(
            eq(childCharacterRelationsTable.characterId, characterId),
            eq(childCharacterRelationsTable.childId, targetChildId),
          )
        : eq(childCharacterRelationsTable.characterId, characterId);
      tx.update(childCharacterRelationsTable)
        .set({
          hasMet: false,
          relationshipStage: 'first_meet',
          effectiveTurns: 0,
          sessionCount: 0,
          childPreferredName: null,
          memoryJson: JSON.stringify(EMPTY_MEMORY),
          todayStatus: lore.greetingHint ?? null,
          todayStatusDate: today,
          updatedAt: now,
        })
        .where(relCond)
        .run();

      const whisperRows = targetChildId
        ? tx
            .select()
            .from(whispersTable)
            .where(eq(whispersTable.childId, targetChildId))
            .all()
        : tx.select().from(whispersTable).all();

      for (const w of whisperRows) {
        const log = safeJsonParse<WhisperProgressEntry[]>(w.progressLogJson, []);
        if (!Array.isArray(log) || log.length === 0) continue;
        const filtered = log.filter((entry) => entry.characterId !== characterId);
        if (filtered.length !== log.length) {
          clearedWhisperProgress += log.length - filtered.length;
          tx.update(whispersTable)
            .set({
              progressLogJson: JSON.stringify(filtered),
              updatedAt: now,
            })
            .where(eq(whispersTable.id, w.id))
            .run();
        }
      }
    });

    ctx.debugController?.setEnabled(false);
    const result: ResetCharacterMemoryResultDTO = {
      ok: true,
      characterId,
      deletedSessions,
      deletedCards,
      clearedWhisperProgress,
    };
    return result;
  });

  app.post('/api/parent/characters/:characterId/generate-avatars', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });

    const lore = JSON.parse(existing.loreJson) as CharacterLore;
    const expressions = generateCharacterSvgExpressions(
      config.uploadsDir,
      existing.slug,
      existing.name,
      lore.themeColor,
      lore.accentColor,
    );

    db.update(charactersTable)
      .set({ expressionsJson: JSON.stringify(expressions) })
      .where(eq(charactersTable.id, characterId))
      .run();

    const updated = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get()!;
    return { character: mapCharacterRow(updated) };
  });

  app.post('/api/parent/characters/:characterId/avatars/preview', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });

    const body = z
      .object({
        appearancePrompt: z.string().max(600).optional(),
        styleTags: z.array(z.string().min(1).max(30)).max(8).optional(),
        currentDraft: AvatarSvgDraftSchema.optional(),
        revisionInstruction: z.string().max(500).optional(),
        targetExpression: z.union([CharacterExpressionSchema, z.literal('all')]).optional(),
        useFallbackTemplate: z.boolean().optional(),
      })
      .safeParse(request.body ?? {});
    if (!body.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD', details: body.error.flatten() });
    }

    const lore = JSON.parse(existing.loreJson) as CharacterLore;
    if (body.data.useFallbackTemplate) {
      const draft = buildFallbackAvatarDraft(existing.name, lore.themeColor, lore.accentColor);
      return {
        preview: {
          draft,
          svgs: composeAvatarSvgs(draft),
          promptUsed: body.data.appearancePrompt ?? lore.appearancePrompt ?? '',
          mode: 'fallback' as const,
          modelLabel: '本地默认模板',
        },
      };
    }

    try {
      const runtime = modelResolver.resolve('avatar_generator');
      const preview = await generateAiCharacterAvatarDraft(runtime, {
        name: existing.name,
        lore,
        appearancePrompt: body.data.appearancePrompt ?? lore.appearancePrompt,
        styleTags: body.data.styleTags,
        currentDraft: body.data.currentDraft,
        revisionInstruction: body.data.revisionInstruction,
        targetExpression: body.data.targetExpression,
      });
      return { preview };
    } catch (err) {
      if (err instanceof AvatarGenerationError) {
        const status = err.code === 'AVATAR_AI_UNAVAILABLE' ? 400 : 502;
        return reply.status(status).send({ error: err.code, message: err.message });
      }
      const message = err instanceof Error ? err.message : '生成头像失败';
      return reply.status(502).send({ error: 'AVATAR_GENERATION_FAILED', message });
    }
  });

  app.post('/api/parent/characters/:characterId/avatars/apply', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });

    const body = z
      .object({
        draft: AvatarSvgDraftSchema,
        appearancePrompt: z.string().max(600).optional(),
      })
      .safeParse(request.body);
    if (!body.success) {
      return reply.status(400).send({ error: 'INVALID_PAYLOAD', details: body.error.flatten() });
    }

    const svgs = composeAvatarSvgs(body.data.draft);
    const expressions = saveCharacterAvatarSvgs(config.uploadsDir, existing.slug, svgs);

    const lore = JSON.parse(existing.loreJson) as CharacterLore;
    const nextLore: CharacterLore =
      body.data.appearancePrompt !== undefined
        ? {
            ...lore,
            appearancePrompt: body.data.appearancePrompt.trim() || undefined,
          }
        : lore;

    db.update(charactersTable)
      .set({
        expressionsJson: JSON.stringify(expressions),
        loreJson: JSON.stringify(nextLore),
      })
      .where(eq(charactersTable.id, characterId))
      .run();

    const updated = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get()!;
    return { character: mapCharacterRow(updated) };
  });

  app.post('/api/parent/characters/:characterId/avatars/reset-builtin', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });
    if (!BUILTIN_CHARACTER_SLUGS.has(existing.slug)) {
      return reply.status(400).send({
        error: 'NOT_BUILTIN_CHARACTER',
        message: '该角色不是内置角色，无法恢复内置形象',
      });
    }

    const expressions: Record<CharacterExpression, string> = {
      idle: `/avatars/${existing.slug}/idle.svg`,
      listening: `/avatars/${existing.slug}/listening.svg`,
      thinking: `/avatars/${existing.slug}/thinking.svg`,
      happy: `/avatars/${existing.slug}/happy.svg`,
      surprised: `/avatars/${existing.slug}/surprised.svg`,
      comforting: `/avatars/${existing.slug}/comforting.svg`,
      sleepy: `/avatars/${existing.slug}/sleepy.svg`,
    };

    db.update(charactersTable)
      .set({ expressionsJson: JSON.stringify(expressions) })
      .where(eq(charactersTable.id, characterId))
      .run();

    const updated = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get()!;
    return { character: mapCharacterRow(updated) };
  });

  app.post('/api/parent/characters/:characterId/avatar', pinGuard, async (request, reply) => {
    const { characterId } = request.params as { characterId: string };
    const existing = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get();
    if (!existing) return reply.status(404).send({ error: 'NOT_FOUND' });

    const body = z
      .object({
        expression: CharacterExpressionSchema,
        dataUrl: z.string().min(20).max(2_500_000),
      })
      .safeParse(request.body);
    if (!body.success) return reply.status(400).send({ error: 'INVALID_PAYLOAD' });

    const match = body.data.dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
    if (!match) return reply.status(400).send({ error: 'UNSUPPORTED_IMAGE_FORMAT' });

    const extMap: Record<string, string> = {
      png: 'png',
      jpeg: 'jpg',
      jpg: 'jpg',
      webp: 'webp',
    };
    const ext = extMap[match[1]!.toLowerCase()] ?? 'png';
    const safeSlug = existing.slug.replace(/[^a-z0-9_-]/gi, '-').toLowerCase();
    const dir = path.join(config.uploadsDir, 'avatars', safeSlug);
    fs.mkdirSync(dir, { recursive: true });

    const filePath = path.join(dir, `${body.data.expression}.${ext}`);
    fs.writeFileSync(filePath, Buffer.from(match[2]!, 'base64'));

    const expressions = safeJsonParse<Record<CharacterExpression, string>>(
      existing.expressionsJson,
      {} as Record<CharacterExpression, string>,
    );
    expressions[body.data.expression] = `/uploads/avatars/${safeSlug}/${body.data.expression}.${ext}?v=${Date.now()}`;

    db.update(charactersTable)
      .set({ expressionsJson: JSON.stringify(expressions) })
      .where(eq(charactersTable.id, characterId))
      .run();

    const updated = db
      .select()
      .from(charactersTable)
      .where(eq(charactersTable.id, characterId))
      .get()!;
    return { character: mapCharacterRow(updated) };
  });
}
