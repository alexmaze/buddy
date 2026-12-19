import type { Scene } from '@buddy/shared';
import { isBasicMoonDiagram, moonPhaseCanvas } from './moonCanvas.js';
import { invitationCanvas } from './invitationCanvas.js';
import crypto from 'node:crypto';
import { desc, eq, sql } from 'drizzle-orm';
import { explorationCardsTable, messagesTable } from '../db/schema.js';
import { resumeSafety } from './safetyRouting.js';
import { restWindow } from './guardrailService.js';
import { generateInteractiveCanvas, type CanvasConversationTurn } from './visualGenerator.js';
import type { VoiceSessionControllerDeps } from './voiceSessionController.js';

interface ActiveCanvasDraft {
  abort: AbortController;
  diagramId: string;
  title: string;
  htmlContent: string | null;
  savedCardId?: string;
}

/** Recent conversation turns handed to the canvas model (6 turns = 3 exchanges). */
const CANVAS_CONTEXT_TURNS = 6;
const CANVAS_CONTEXT_CHAR_LIMIT = 400;

interface CanvasSession {
  childId: string;
  characterId: string;
  sessionId: string;
  ended: boolean;
}

export class CanvasCoordinator {
  private draft: ActiveCanvasDraft | null = null;
  startedCount = 0;

  constructor(
    private readonly deps: VoiceSessionControllerDeps,
    private readonly session: CanvasSession,
    private readonly enabled: boolean,
  ) {}

  save(diagramId: string): void {
    if (this.session.ended) return;
    const canvas = this.draft;
    if (!canvas || canvas.diagramId !== diagramId || !canvas.htmlContent) {
      this.deps.sendEvent({
        type: 'error',
        code: 'CANVAS_NOT_READY',
        message: '画布还在绘制中，稍等一秒再收藏哦',
      });
      return;
    }

    if (canvas.savedCardId) {
      this.deps.sendEvent({ type: 'card.saved', diagramId, cardId: canvas.savedCardId, title: canvas.title });
      return;
    }
    const cardId = `card_${crypto.randomUUID()}`;
    this.deps.db
      .insert(explorationCardsTable)
      .values({
        id: cardId,
        childId: this.session.childId,
        characterId: this.session.characterId,
        sessionId: this.session.sessionId,
        title: canvas.title,
        summary: '',
        quizQuestion: '',
        htmlContent: canvas.htmlContent,
        createdAt: new Date().toISOString(),
      })
      .run();

    canvas.savedCardId = cardId;
    this.deps.sendEvent({
      type: 'card.saved',
      diagramId: canvas.diagramId,
      cardId,
      title: canvas.title,
    });
  }

  close(): void {
    this.session.ended = true;
    this.draft?.abort.abort();
    this.draft = null;
  }

  dismiss(): void {
    if (this.session.ended) return;
    this.draft?.abort.abort();
    this.draft = null;
  }

  /** Collects the most recent conversation turns (oldest → newest) for the canvas model. */
  private collectCanvasConversation(sess: CanvasSession): CanvasConversationTurn[] {
    const rows = this.deps.db
      .select({ role: messagesTable.role, content: messagesTable.content, safetyState: messagesTable.safetyState })
      .from(messagesTable)
      .where(eq(messagesTable.sessionId, sess.sessionId))
      .orderBy(desc(messagesTable.createdAt), sql`rowid desc`)
      .limit(CANVAS_CONTEXT_TURNS)
      .all();

    // Drop both sides of a protected exchange, including the answer to a
    // confirmation of safety. Never pass it to the visual provider.
    const boundary = rows.findIndex((row) => row.safetyState != null);
    const recent = boundary < 0 ? rows : rows.slice(0, Math.max(0, boundary - 1));
    return recent
      .reverse()
      .filter((r): r is typeof r & CanvasConversationTurn => r.role === 'user' || r.role === 'assistant')
      .map((r) => ({
        role: r.role,
        content: r.content.replace(/^\[expr:[a-z]+\]\s*/, '').slice(0, CANVAS_CONTEXT_CHAR_LIMIT),
      }))
      .filter((r) => r.content.trim().length > 0);
  }

  start(params: { title: string; intent?: string; scene?: Scene }): boolean {
    const sess = this.session;
    if (sess.ended || !this.enabled) return false;
    if (this.deps.authorize && !this.deps.authorize(sess.childId, sess.characterId)) return false;
    const guard = restWindow(this.deps.db, sess.childId);
    if (guard.bedtimeActive || guard.dailyLimitReached) return false;
    if (resumeSafety(this.deps.db, sess.childId, sess.characterId)) return false;
    this.dismiss();
    this.startedCount++;

    const diagramId = `diag_${crypto.randomUUID()}`;
    const draft: ActiveCanvasDraft = {
      diagramId,
      title: params.title,
      htmlContent: null,
      abort: new AbortController(),
    };
    this.draft = draft;

    this.deps.sendEvent({
      type: 'canvas.loading',
      diagramId,
      title: params.title,
    });

    const template = params.scene && params.scene !== 'custom'
      ? invitationCanvas(params.scene, params.title)
      : isBasicMoonDiagram(params.title + ' ' + (params.intent ?? '')) ? moonPhaseCanvas() : null;
    if (template) {
      draft.htmlContent = template;
      this.deps.sendEvent({
        type: 'canvas.ready', diagramId, title: draft.title,
        htmlContent: draft.htmlContent, outputTokens: 0, tokensExact: false,
      });
      return true;
    }

    // Generate the HTML/CSS/JS canvas asynchronously with live streaming previews
    const canvasRuntime = this.deps.modelResolver
      ? this.deps.modelResolver.resolve('visual_canvas')
      : this.deps.runtime!;
    void generateInteractiveCanvas(
      canvasRuntime,
      {
        title: params.title,
        intent: params.intent,
        conversation: this.collectCanvasConversation(sess),
      },
      {
        signal: AbortSignal.any([draft.abort.signal, AbortSignal.timeout(120_000)]),
        onProgress: (progress) => {
          if (sess.ended || this.draft?.diagramId !== diagramId) return;
          this.deps.sendEvent({
            type: 'canvas.progress',
            diagramId,
            phase: progress.phase,
            outputTokens: progress.outputTokens,
          });
        },
        onPartialHtml: (partialHtml) => {
          if (sess.ended || this.draft?.diagramId !== diagramId) return;
          this.deps.sendEvent({
            type: 'canvas.partial',
            diagramId,
            htmlContent: partialHtml,
          });
        },
      },
    )
      .then((result) => {
        if (sess.ended || this.draft?.diagramId !== diagramId) return;
        draft.htmlContent = result.htmlContent;
        this.deps.sendEvent({
          type: 'canvas.ready',
          diagramId,
          title: params.title,
          htmlContent: result.htmlContent,
          outputTokens: result.outputTokens,
          tokensExact: result.tokensExact,
        });
      })
      .catch(() => {
        if (draft.abort.signal.aborted) return;
        this.deps.logger.warn({ diagramId }, 'Async HTML/SVG canvas generation failed');
        if (sess.ended || this.draft?.diagramId !== diagramId) return;
        this.deps.sendEvent({
          type: 'canvas.error',
          diagramId,
          message: '画笔稍微卡了一下，点“画给我看”可以再试一次哦',
        });
      });
    return true;
  }
}
