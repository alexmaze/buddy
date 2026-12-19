import { z } from 'zod';
import { CanvasPhaseSchema, CharacterExpressionSchema } from './types.js';

export const ClientCapabilitySchema = z.enum([
  'audio_pcm16',
  'audio_mp3',
  'pinyin_subtitle',
  'svg_canvas',
]);
export type ClientCapability = z.infer<typeof ClientCapabilitySchema>;

export const WsClientEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('client.hello'),
    clientType: z.enum(['web', 'esp32']),
    capabilities: z.array(ClientCapabilitySchema),
  }),
  z.object({
    type: z.literal('session.start'),
    explore: z.boolean().optional(),
    invitationId: z.string().max(48).optional(),
    reconnect: z.boolean().optional(),
    previewToken: z.string().max(64).optional(),
    exposureId: z.string().max(64).optional(),
    confirmOpening: z.boolean().optional(),
    cardId: z.string().min(1).max(128).optional(),
    childId: z.string().min(1),
    characterId: z.string().min(1),
  }),
  z.object({
    type: z.literal('opening.shown'),
    exposureId: z.string().max(64),
  }),
  z.object({
    type: z.literal('opening.skip'),
    exposureId: z.string().max(64),
  }),
  z.object({
    type: z.literal('audio.chunk'),
    data: z.string().min(4).max(65536).regex(/^[A-Za-z0-9+/]+={0,2}$/), // base64 encoded audio chunk
    mimeType: z.string().default('audio/pcm;rate=16000'),
  }),
  z.object({
    type: z.literal('audio.commit'),
    fallbackText: z.string().max(2000).optional(),
  }),
  z.object({
    type: z.literal('text.input'),
    suggested: z.boolean().optional(),
    text: z.string().min(1).max(2000),
  }),
  z.object({
    type: z.literal('barge_in'),
  }),
  z.object({
    type: z.literal('canvas.request_draw'),
    topic: z.string().max(200).optional(),
  }),
  z.object({
    type: z.literal('canvas.save_card'),
    diagramId: z.string().min(1),
  }),
  z.object({
    type: z.literal('canvas.dismiss'),
  }),
  z.object({
    type: z.literal('session.end'),
  }),
]);

export type WsClientEvent = z.infer<typeof WsClientEventSchema>;

export const WsServerEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('safety.status'),
    pending: z.boolean(),
    helpSaved: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('session.ready'),
    sessionId: z.string(),
    hasMet: z.boolean(),
    expression: CharacterExpressionSchema,
    greeting: z.string().optional(),
    invitationId: z.string().optional(),
    suggestedReply: z.string().optional(),
    exposureId: z.string().optional(),
    bedtimeActive: z.boolean(),
    dailyLimitReached: z.boolean(),
    remainingSeconds: z.number(),
    locked: z.boolean().optional(),
    voiceMode: z.enum(['volcengine', 'browser_fallback']),
  }),
  z.object({
    type: z.literal('opening.changed'),
    exposureId: z.string(),
    invitationId: z.string(),
    greeting: z.string(),
    suggestedReply: z.string(),
  }),
  z.object({
    type: z.literal('asr.partial'),
    text: z.string(),
  }),
  z.object({
    type: z.literal('asr.final'),
    text: z.string(),
  }),
  z.object({ type: z.literal('asr.empty') }),
  z.object({
    type: z.literal('assistant.state'),
    state: z.enum(['thinking', 'speaking', 'idle']),
  }),
  z.object({
    type: z.literal('assistant.tool_status'),
    status: z.enum(['running', 'done']),
    message: z.string(),
  }),
  z.object({
    type: z.literal('assistant.expression'),
    expression: CharacterExpressionSchema,
  }),
  z.object({
    type: z.literal('assistant.text.delta'),
    delta: z.string(),
  }),
  z.object({
    type: z.literal('assistant.audio.chunk'),
    seq: z.number().int().nonnegative(),
    data: z.string(), // base64 audio
    mimeType: z.string(),
    sentenceText: z.string(),
  }),
  z.object({
    type: z.literal('assistant.done'),
    fullText: z.string(),
    expression: CharacterExpressionSchema,
  }),
  z.object({
    type: z.literal('guardrail.notice'),
    kind: z.enum([
      'session_reminder',
      'bedtime_wrapup',
      'daily_limit_reached',
      'bedtime_locked',
      'daily_limit_locked',
    ]),
    message: z.string(),
  }),
  z.object({
    type: z.literal('canvas.loading'),
    diagramId: z.string(),
    title: z.string(),
  }),
  z.object({
    type: z.literal('canvas.progress'),
    diagramId: z.string(),
    phase: CanvasPhaseSchema,
    outputTokens: z.number().int().nonnegative(),
    tokensExact: z.boolean().optional(),
  }),
  z.object({
    type: z.literal('canvas.partial'),
    diagramId: z.string(),
    htmlContent: z.string(),
  }),
  z.object({
    type: z.literal('canvas.ready'),
    savedCardId: z.string().optional(),
    diagramId: z.string(),
    title: z.string(),
    htmlContent: z.string(),
    outputTokens: z.number().int().nonnegative(),
    tokensExact: z.boolean(),
  }),
  z.object({
    type: z.literal('canvas.error'),
    diagramId: z.string(),
    message: z.string(),
  }),
  z.object({
    type: z.literal('card.saved'),
    diagramId: z.string(),
    cardId: z.string(),
    title: z.string(),
  }),
  z.object({
    type: z.literal('error'),
    code: z.string(),
    message: z.string(),
  }),
]);

export type WsServerEvent = z.infer<typeof WsServerEventSchema>;
