import fs from 'node:fs';
import path from 'node:path';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  ModelRuntimeResolver,
  type BuddyModelRuntime,
} from './agent/modelFactory.js';
import type { AppConfig } from './config.js';
import { registerDebugRoutes } from './debug/debugRoutes.js';
import { DebugTraceStore } from './debug/debugStore.js';
import { setDebugSink } from './debug/telemetryBus.js';
import { openDatabase, type DatabaseHandle } from './db/client.js';
import { seedDatabase } from './db/seed.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerChildRoutes } from './routes/child.js';
import { registerParentRoutes } from './routes/parent.js';
import { registerWsChatRoute } from './routes/wsChat.js';

export interface CreateAppOptions {
  config: AppConfig;
  forceMockAi?: boolean;
  webDistDir?: string;
}

export interface BuddyAppContext {
  app: FastifyInstance;
  dbHandle: DatabaseHandle;
  aiRuntime: BuddyModelRuntime;
  modelResolver: ModelRuntimeResolver;
}

export async function createApp(options: CreateAppOptions): Promise<BuddyAppContext> {
  const { config, forceMockAi = false } = options;

  const dbHandle = openDatabase(config.databasePath);
  seedDatabase(dbHandle.db, config);

  const modelResolver = new ModelRuntimeResolver(dbHandle.db, config, forceMockAi);
  const aiRuntime = modelResolver.resolve('companion');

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

  app.get('/api/health', async () => {
    const companion = modelResolver.resolve('companion');
    const voice = modelResolver.resolveVoice();
    return {
      status: 'ok',
      llmMode: companion.mode,
      asrMode: voice.asr.mode,
      ttsMode: voice.tts.mode,
    };
  });

  registerAuthRoutes(app, dbHandle.db, config);
  registerChildRoutes(app, dbHandle.db, config);
  registerParentRoutes(app, dbHandle.db, config, modelResolver, forceMockAi);
  registerWsChatRoute(app, dbHandle.db, config, modelResolver);

  let debugStore: DebugTraceStore | null = null;
  if (config.debugPanelEnabled) {
    debugStore = new DebugTraceStore(200);
    setDebugSink(debugStore.handleEvent);
    registerDebugRoutes(app, config, debugStore);
  }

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
    if (debugStore) {
      setDebugSink(null);
      debugStore.dispose();
      debugStore = null;
    }
    dbHandle.close();
  });

  return { app, dbHandle, aiRuntime, modelResolver };
}
