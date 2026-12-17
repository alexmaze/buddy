import type { FastifyInstance } from 'fastify';
import { WsClientEventSchema, type WsServerEvent } from '@buddy/shared';
import type { WebSocket } from 'ws';
import type { ModelRuntimeResolver } from '../agent/modelFactory.js';
import type { AppConfig } from '../config.js';
import type { BuddyDB } from '../db/client.js';
import { FAMILY_COOKIE_NAME, verifyFamilyToken } from '../services/authService.js';
import { VoiceSessionController } from '../services/voiceSessionController.js';

function sendEvent(socket: WebSocket, event: WsServerEvent): void {
  if (socket.readyState === 1) {
    socket.send(JSON.stringify(event));
  }
}

export function registerWsChatRoute(
  app: FastifyInstance,
  db: BuddyDB,
  config: AppConfig,
  modelResolver: ModelRuntimeResolver,
): void {
  app.get('/ws/chat', { websocket: true }, (socket, request) => {
    const cookieToken = request.cookies?.[FAMILY_COOKIE_NAME];
    if (!verifyFamilyToken(cookieToken, config.sessionSecret)) {
      sendEvent(socket, {
        type: 'error',
        code: 'FAMILY_AUTH_REQUIRED',
        message: '请先完成家庭登录验证',
      });
      socket.close(4001, 'Unauthorized');
      return;
    }

    const controller = new VoiceSessionController({
      db,
      modelResolver,
      sendEvent: (ev) => sendEvent(socket, ev),
      logger: app.log,
    });

    // Serialize async lifecycle & turn commands per socket while keeping
    // barge_in / audio.chunk / client.hello on the immediate fast path.
    let commandQueue: Promise<void> = Promise.resolve();
    const enqueue = (task: () => Promise<void>) => {
      commandQueue = commandQueue
        .then(task)
        .catch((err) => {
          app.log.error({ err }, 'WebSocket event handling error');
          sendEvent(socket, {
            type: 'error',
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : '服务处理异常',
          });
        });
    };

    socket.on('message', (raw) => {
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
            controller.handleAudioChunk(event.data);
          } else {
            controller.handleBargeIn();
          }
        } catch (err) {
          app.log.error({ err }, 'WebSocket fast-path event handling error');
          sendEvent(socket, {
            type: 'error',
            code: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : '服务处理异常',
          });
        }
        return;
      }

      // Interrupt any in-flight turn immediately so new text input never blocks behind a slow/stuck TTS finish
      if (event.type === 'text.input') {
        controller.interruptActiveTurn();
      }

      enqueue(async () => {
        switch (event.type) {
          case 'session.start':
            await controller.startSession(event.childId, event.characterId);
            break;
          case 'audio.commit':
            await controller.handleAudioCommit(event.fallbackText);
            break;
          case 'text.input':
            await controller.handleTextInput(event.text);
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
      });
    });

    socket.on('close', () => {
      controller.handleBargeIn();
      enqueue(() => controller.finalize('explicit'));
    });
  });
}
