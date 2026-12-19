import { startOpeningWorker } from './services/openings/generation.js';
import { startReviewWorker } from './services/reviewWorker.js';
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
import { createDebugController } from './debug/debugController.js';
import { registerDebugRoutes } from './debug/debugRoutes.js';
import { openDatabase, type DatabaseHandle } from './db/client.js';
import { seedDatabase } from './db/seed.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerChildRoutes } from './routes/child.js';
import { registerParentRoutes } from './routes/parent.js';
import { registerWsChatRoute } from './routes/wsChat.js';
import { PARENT_PIN_REFRESH_HEADER } from './services/authService.js';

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

  const debugController = createDebugController(200);
  const modelResolver = new ModelRuntimeResolver(
    dbHandle.db,
    config,
    forceMockAi,
    () => debugController.isEnabled(),
  );
  const aiRuntime = modelResolver.resolve('companion');

  const app = Fastify({
    logger: config.nodeEnv !== 'test',
  });

  await app.register(cors, {
    origin: false,
    credentials: true,
    exposedHeaders: [PARENT_PIN_REFRESH_HEADER],
  });
  await app.register(cookie, {
    secret: config.sessionSecret,
  });
  await app.register(websocket, { options: { maxPayload: 96 * 1024 } });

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

  registerAuthRoutes(app, dbHandle.db, config, debugController);
  registerChildRoutes(app, dbHandle.db, config);
  const openings = startOpeningWorker(dbHandle.db, () => modelResolver.resolve('post_session'));
  const reviews = startReviewWorker(dbHandle.db, () => modelResolver.resolve('post_session'),
    (sessionId) => app.log.warn({ sessionId }, '复盘暂未完成，请检查模型与任务状态'));
  registerParentRoutes(app, dbHandle.db, config, modelResolver, forceMockAi, debugController, reviews.wake);
  registerWsChatRoute(app, dbHandle.db, config, modelResolver, reviews.wake);
  registerDebugRoutes(app, dbHandle.db, config, debugController);

  // Serve user-uploaded & AI-generated character avatars
  fs.mkdirSync(config.uploadsDir, { recursive: true });
  await app.register(fastifyStatic, {
    root: config.uploadsDir,
    prefix: '/uploads/',
    decorateReply: false,
    setHeaders: (res) => {
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  });

  // Serve built Web frontend in single-container production mode
  const webDist =
    options.webDistDir ?? path.resolve(process.cwd(), '../web/dist');
  if (fs.existsSync(webDist)) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: '/',
      setHeaders: (res, filePath) => {
        const base = path.basename(filePath);
        if (base === 'sw.js' || base === 'manifest.webmanifest' || base === 'index.html') {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    });

    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith('/api/') || request.url.startsWith('/ws/')) {
        return reply.status(404).send({ error: 'NOT_FOUND' });
      }
      return reply.sendFile('index.html');
    });
  }

  app.addHook('preClose', async () => debugController.dispose());
  app.addHook('onClose', async () => {
    await openings.stop();
    await reviews.stop();
    dbHandle.close();
  });

  return { app, dbHandle, aiRuntime, modelResolver };
}
