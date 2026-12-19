import type { FastifyInstance } from 'fastify';
import { WsClientEventSchema, type WsServerEvent } from '@buddy/shared';
import type { WebSocket } from 'ws';
import type { ModelRuntimeResolver } from '../agent/modelFactory.js';
import type { AppConfig } from '../config.js';
import type { BuddyDB } from '../db/client.js';
import { childAccess } from '../services/accessPolicy.js';
import { familySession } from '../services/authService.js';
import { VoiceSessionController } from '../services/voiceSessionController.js';

function sendEvent(socket: WebSocket, event: WsServerEvent): void {
  if (socket.readyState === 1) {
    if (socket.bufferedAmount > 4 * 1024 * 1024) {
      socket.close(1013, 'Slow connection');
      return;
    }
    if (socket.bufferedAmount > 512 * 1024 && event.type === 'canvas.partial') return;
    socket.send(JSON.stringify(event));
  }
}

export function registerWsChatRoute(
  app: FastifyInstance,
  db: BuddyDB,
  config: AppConfig,
  modelResolver: ModelRuntimeResolver,
  wakeReviews: () => void,
): void {
  const connections = new Set<{ validate: () => void; close: () => Promise<void> }>();
  app.addHook('onResponse', async (request) => {
    if (
      request.method !== 'GET' ||
      request.routeOptions.url === '/api/children/:childId/characters'
    ) {
      for (const connection of connections) connection.validate();
    }
  });
  app.addHook('preClose', async () => {
    await Promise.all([...connections].map((c) => c.close()));
  });
  app.get('/ws/chat', { websocket: true }, (socket, request) => {
    const origin = request.headers.origin;
    if (origin && (!URL.canParse(origin) || new URL(origin).host !== request.headers.host)) {
      socket.close(4003, 'Origin rejected');
      return;
    }
    const family = familySession(db, config, request);
    if (!family) {
      sendEvent(socket, {
        type: 'error',
        code: 'FAMILY_AUTH_REQUIRED',
        message: '请先完成家庭登录验证',
      });
      socket.close(4001, 'Unauthorized');
      return;
    }

    let closed = false;
    let generation = 0;
    let queued = 0;
    let audioBytes = 0;
    const controller = new VoiceSessionController({
      wakeReviews,
      owner: family.id,
      authorize: (childId, characterId) => {
        if (closed) return false;
        const reason = childAccess(db, config, request, childId, characterId);
        if (reason) {
          sendEvent(socket, {
            type: 'error',
            code: reason,
            message: '请返回首页重新选择孩子和伙伴。',
          });
          void close(reason === 'FAMILY_AUTH_REQUIRED' ? 4001 : 4003);
        }
        return !reason;
      },
      db,
      modelResolver,
      sendEvent: (ev) => sendEvent(socket, ev),
      logger: app.log,
    });

    const check = setInterval(() => {
      try {
        connection.validate();
        if (!closed) controller.checkpointUsage();
      } catch {
        app.log.error('会话状态保存失败');
        void close(1011);
      }
    }, 15_000);
    check.unref();
    const close = async (code = 1000) => {
      if (closed) return;
      closed = true;
      clearInterval(check);
      connections.delete(connection);
      if (socket.readyState === 1) socket.close(code);
      try {
        await controller.finalize();
      } catch {
        app.log.error('会话归档失败');
      }
    };
    const connection = {
      close,
      validate() {
        if (!familySession(db, config, request)) void close(4001);
        else if (!controller.validateSession()) void close(4003);
      },
    };
    connections.add(connection);

    // Serialize async lifecycle & turn commands per socket while keeping
    // barge_in / audio.chunk / client.hello on the immediate fast path.
    let commandQueue: Promise<void> = Promise.resolve();
    const enqueue = (task: () => Promise<void>, cancellable: boolean) => {
      if (queued >= 24) {
        void close(1013);
        return;
      }
      queued++;
      const issued = generation;
      commandQueue = commandQueue
        .then(() => {
          if (!closed && (!cancellable || issued === generation)) return task();
        })
        .catch((err) => {
          app.log.error(
            { kind: err instanceof Error ? err.name : 'unknown' },
            'WebSocket event handling error',
          );
          sendEvent(socket, {
            type: 'error',
            code: 'INTERNAL_ERROR',
            message: '伙伴暂时无法回应，请稍后再试。',
          });
        })
        .finally(() => {
          queued--;
        });
    };

    socket.on('message', (raw) => {
      if (closed) return;
      let event;
      try {
        const parsed = JSON.parse(raw.toString('utf-8'));
        const validated = WsClientEventSchema.safeParse(parsed);
        if (!validated.success) {
          sendEvent(socket, {
            type: 'error',
            code: 'INVALID_EVENT',
            message: '消息格式无效',
          });
          return;
        }
        event = validated.data;
      } catch {
        sendEvent(socket, {
          type: 'error',
          code: 'INVALID_JSON',
          message: 'JSON 解析失败',
        });
        return;
      }

      // Fast-path synchronous events must not wait behind an active LLM/TTS turn
      if (
        event.type === 'client.hello' ||
        event.type === 'audio.chunk' ||
        event.type === 'barge_in'
      ) {
        try {
          if (event.type === 'client.hello') {
            controller.setClientHello(event.clientType, event.capabilities);
          } else if (event.type === 'audio.chunk') {
            audioBytes += event.data.length;
            if (audioBytes > 5_200_000) {
              void close(1009);
              return;
            }
            controller.handleAudioChunk(event.data);
          } else {
            generation++;
            audioBytes = 0;
            controller.handleBargeIn();
          }
        } catch (err) {
          app.log.error(
            { kind: err instanceof Error ? err.name : 'unknown' },
            'WebSocket fast-path event handling error',
          );
          sendEvent(socket, {
            type: 'error',
            code: 'INTERNAL_ERROR',
            message: '伙伴暂时无法回应，请稍后再试。',
          });
        }
        return;
      }

      // Interrupt any in-flight turn immediately so new text input never blocks behind a slow/stuck TTS finish
      if (event.type === 'audio.commit') audioBytes = 0;
      if (
        event.type === 'text.input' ||
        event.type === 'session.end' ||
        event.type === 'session.start'
      ) {
        generation++;
        audioBytes = 0;
        controller.interruptActiveTurn();
      }

      enqueue(
        async () => {
          switch (event.type) {
            case 'opening.shown':
              controller.confirmOpening(event.exposureId);
              break;
            case 'opening.skip':
              await controller.skipOpening(event.exposureId);
              break;
            case 'session.start':
              await controller.startSession(event.childId, event.characterId, {
                explore: event.explore,
                invitationId: event.invitationId,
                reconnect: event.reconnect,
                confirmOpening: event.confirmOpening,
                exposureId: event.exposureId,
                previewToken: event.previewToken,
                cardId: event.cardId,
              });
              break;
            case 'audio.commit':
              await controller.handleAudioCommit(event.fallbackText);
              break;
            case 'text.input':
              await controller.handleTextInput(event.text, event.suggested);
              break;
            case 'canvas.request_draw':
              await controller.handleRequestDraw(event.topic);
              break;
            case 'canvas.save_card':
              controller.handleSaveCard(event.diagramId);
              break;
            case 'canvas.dismiss':
              controller.handleDismissCanvas();
              break;
            case 'session.end':
              await controller.finalize('explicit');
              break;
          }
        },
        // Interrupting speech must not silently drop a pending save or dismissal.
        event.type === 'audio.commit' || event.type === 'text.input' || event.type === 'canvas.request_draw',
      );
    });

    socket.on('close', () => void close());
  });
}
