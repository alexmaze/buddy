import type { FastifyInstance } from 'fastify';
import type { DebugSseEvent } from '@buddy/shared';
import type { AppConfig } from '../config.js';
import { requireFamilyAuth } from '../services/authService.js';
import type { DebugRuntimeController } from './debugController.js';

export function registerDebugRoutes(
  app: FastifyInstance,
  config: AppConfig,
  debugController: DebugRuntimeController,
): void {
  app.get(
    '/api/debug/traces',
    { preHandler: requireFamilyAuth(config) },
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
    { preHandler: requireFamilyAuth(config) },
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
    { preHandler: requireFamilyAuth(config) },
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

      const writeEvent = (ev: DebugSseEvent) => {
        if (res.writableEnded || res.destroyed) return;
        res.write(`data: ${JSON.stringify(ev)}\n\n`);
      };

      writeEvent({
        type: 'init',
        traces: store.listTraces(),
        maxCapacity: store.capacity,
      });

      const unsubscribe = store.subscribe(writeEvent);
      const heartbeat = setInterval(() => {
        if (res.writableEnded || res.destroyed) return;
        res.write(': keepalive\n\n');
      }, 25_000);

      const cleanup = () => {
        clearInterval(heartbeat);
        unsubscribe();
      };

      request.raw.on('close', cleanup);
      request.raw.on('aborted', cleanup);
      res.on('error', cleanup);
    },
  );
}
