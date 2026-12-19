import type { FastifyInstance } from 'fastify';
import type { DebugSseEvent } from '@buddy/shared';
import type { AppConfig } from '../config.js';
import type { BuddyDB } from '../db/client.js';
import { hasParentGrant, requireParentPin } from '../services/authService.js';
import type { DebugRuntimeController } from './debugController.js';

export function registerDebugRoutes(
  app: FastifyInstance,
  db: BuddyDB,
  config: AppConfig,
  debugController: DebugRuntimeController,
): void {
  app.get(
    '/api/debug/traces',
    { preHandler: requireParentPin(db, config, false) },
    async (request, reply) => {
      const store = debugController.getStore();
      if (!store) {
        return reply.status(404).send({ error: 'DEBUG_PANEL_DISABLED' });
      }
      const query = (request.query ?? {}) as { slot?: string; status?: string };
      return {
        traces: store.listTraces({ slot: query.slot, status: query.status }),
        maxCapacity: store.capacity,
      };
    },
  );

  app.delete(
    '/api/debug/traces',
    { preHandler: requireParentPin(db, config, false) },
    async (_request, reply) => {
      const store = debugController.getStore();
      if (!store) {
        return reply.status(404).send({ error: 'DEBUG_PANEL_DISABLED' });
      }
      store.clear();
      return { ok: true };
    },
  );

  app.get(
    '/api/debug/stream',
    { preHandler: requireParentPin(db, config, false) },
    async (request, reply) => {
      const store = debugController.getStore();
      if (!store) {
        return reply.status(404).send({ error: 'DEBUG_PANEL_DISABLED' });
      }

      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });

      let cleaned = false;
      let unsubscribe = () => {};
      let unsubDispose = () => {};
      let heartbeat: NodeJS.Timeout | null = null;

      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (heartbeat) {
          clearInterval(heartbeat);
          heartbeat = null;
        }
        unsubscribe();
        unsubDispose();
      };

      const writeRaw = (chunk: string) => {
        if (cleaned || res.writableEnded || res.destroyed) return;
        try {
          if (!hasParentGrant(db, config, request) || !res.write(chunk)) {
            cleanup();
            res.end();
          }
        } catch {
          cleanup();
        }
      };

      const writeEvent = (ev: DebugSseEvent) => {
        writeRaw(`data: ${JSON.stringify(ev)}\n\n`);
      };

      writeEvent({
        type: 'init',
        traces: store.listTraces(),
        maxCapacity: store.capacity,
      });
      if (cleaned) return;

      unsubscribe = store.subscribe(writeEvent);
      unsubDispose = store.onDispose(() => {
        cleanup();
        if (!res.writableEnded && !res.destroyed) {
          try {
            res.end();
          } catch {
            // ignore
          }
        }
      });
      heartbeat = setInterval(() => {
        writeRaw(': keepalive\n\n');
      }, 25_000);

      res.on('close', cleanup);
      request.raw.on('aborted', cleanup);
      res.on('error', cleanup);
    },
  );
}
