import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';

// Load .env from current working directory or monorepo root
for (const candidate of [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '../../.env'),
]) {
  if (fs.existsSync(candidate)) {
    dotenv.config({ path: candidate });
    break;
  }
}

export interface AppConfig {
  port: number;
  host: string;
  nodeEnv: string;
  databasePath: string;
  uploadsDir: string;
  familyAccessPassword: string;
  parentPin: string;
  forceSyncCredentials?: boolean;
  sessionSecret: string;
  volcArkApiKey: string;
  volcArkBaseUrl: string;
  volcArkModelId: string;
  volcSpeechApiKey: string;
  volcAsrResourceId: string;
  volcTtsBaseUrl: string;
  volcTtsModelId: string;
  debugPanelEnabled?: boolean;
}

export function loadConfig(): AppConfig {
  const nodeEnv = process.env.NODE_ENV ?? 'development';
  const debugPanelEnabled =
    process.env.DEBUG_PANEL_ENABLED !== undefined
      ? process.env.DEBUG_PANEL_ENABLED === 'true'
      : nodeEnv !== 'production';

  return {
    port: Number(process.env.PORT ?? 3001),
    host: process.env.HOST ?? '0.0.0.0',
    nodeEnv,
    databasePath: process.env.DATABASE_PATH ?? path.resolve(process.cwd(), 'data/buddy.db'),
    uploadsDir: process.env.UPLOADS_DIR ?? path.resolve(process.cwd(), 'data/uploads'),
    familyAccessPassword: process.env.FAMILY_ACCESS_PASSWORD ?? 'buddy1234',
    parentPin: process.env.PARENT_PIN ?? '1234',
    forceSyncCredentials: process.env.FORCE_SYNC_CREDENTIALS === 'true',
    sessionSecret: process.env.SESSION_SECRET ?? 'buddy-dev-secret-change-in-production',
    volcArkApiKey: (process.env.VOLC_ARK_API_KEY ?? '').trim(),
    volcArkBaseUrl: process.env.VOLC_ARK_BASE_URL ?? 'https://ark.cn-beijing.volces.com/api/v3',
    volcArkModelId: process.env.VOLC_ARK_MODEL_ID ?? 'doubao-seed-1-6-250615',
    volcSpeechApiKey: (process.env.VOLC_SPEECH_API_KEY ?? '').trim(),
    volcAsrResourceId: process.env.VOLC_ASR_RESOURCE_ID ?? 'volc.seedasr.sauc.duration',
    volcTtsBaseUrl: process.env.VOLC_TTS_BASE_URL ?? 'https://voice.cn-beijing.volces.com/api/v3',
    volcTtsModelId: process.env.VOLC_TTS_MODEL_ID ?? 'doubao-seed-tts-3.0',
    debugPanelEnabled,
  };
}
