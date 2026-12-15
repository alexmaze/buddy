import fs from 'node:fs';
import path from 'node:path';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { createModelRuntime, type BuddyModelRuntime } from './agent/modelFactory.js';
import type { AppConfig } from './config.js';
import { openDatabase, type DatabaseHandle } from './db/client.js';
import { seedDatabase } from './db/seed.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerChildRoutes } from './routes/child.js';
import { registerParentRoutes } from './routes/parent.js';
import { registerWsChatRoute } from './routes/wsChat.js';
import { createVoiceProviders } from './voice/mock/mockVoiceProviders.js';

export interface CreateAppOptions {
  config: AppConfig;
  forceMockAi?: boolean;
  webDistDir?: string;
}

export interface BuddyAppContext {
  app: FastifyInstance;
  dbHandle: DatabaseHandle;
  aiRuntime: BuddyModelRuntime;
}

export async function createApp(options: CreateAppOptions): Promise<BuddyAppContext> {
  const { config, forceMockAi = false } = options;

  const dbHandle = openDatabase(config.databasePath);
  seedDatabase(dbHandle.db, config);

  const aiRuntime = createModelRuntime(config, forceMockAi);
  const voiceProviders = createVoiceProviders(config, forceMockAi);

  const app = Fastify({
    logger: config.nodeEnv !== 'test',
  });

  await app.register(cors, {
    origin: true,
    credentials: true,
  });
  await app.register(cookie, {
    secret: config.sessionSecret,
  });
  await app.register(websocket);

  app.get('/api/health', async () => ({
    status: 'ok',
    llmMode: aiRuntime.mode,
    asrMode: voiceProviders.asr.mode,
    ttsMode: voiceProviders.tts.mode,
  }));

  registerAuthRoutes(app, dbHandle.db, config);
  registerChildRoutes(app, dbHandle.db, config);
  registerParentRoutes(app, dbHandle.db, config, aiRuntime, voiceProviders);
  registerWsChatRoute(app, dbHandle.db, config, aiRuntime, voiceProviders);

  // Serve user-uploaded & AI-generated character avatars
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  await app.register(fastifyStatic, {
    root: config.uploadsDir,
    prefix: '/uploads/',
    decorateReply: false,
  });

  // Serve built Web frontend in single-container production mode
  const webDist =
    options.webDistDir ?? path.resolve(process.cwd(), '../web/dist');
  if (fs.existsSync(webDist)) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: '/',
    });

    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/') || request.url.startsWith('/ws/')) {
        return reply.status(404).send({ error: 'NOT_FOUND' });
      }
      return reply.sendFile('index.html');
    });
  }

  app.addHook('onClose', async () => {
    dbHandle.close();
  });

  return { app, dbHandle, aiRuntime };
}
