import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CanvasStateDTO,
  CharacterExpression,
  WsClientEvent,
  WsServerEvent,
} from '@buddy/shared';
import { MicVadRecorder } from '@/lib/audio/micVadRecorder';
import { PcmStreamPlayer } from '@/lib/audio/pcmStreamPlayer';

export type InputMode = 'continuous' | 'hold_to_talk';
export type AssistantPhase = 'idle' | 'listening' | 'thinking' | 'speaking';

interface UseVoiceSessionOptions {
  childId: string | null;
  characterId: string | null;
}

export function useVoiceSession({ childId, characterId }: UseVoiceSessionOptions) {
  const [connected, setConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [phase, setPhase] = useState<AssistantPhase>('idle');
  const [expression, setExpression] = useState<CharacterExpression>('idle');
  const [subtitleText, setSubtitleText] = useState('');
  const [partialUserText, setPartialUserText] = useState('');
  const [lastUserText, setLastUserText] = useState('');
  const [inputMode, setInputMode] = useState<InputMode>('continuous');
  const [micActive, setMicActive] = useState(false);
  const [bedtimeActive, setBedtimeActive] = useState(false);
  const [dailyLimitReached, setDailyLimitReached] = useState(false);
  const [guardrailLocked, setGuardrailLocked] = useState(false);
  const [guardrailNotice, setGuardrailNotice] = useState<string | null>(null);
  const [voiceMode, setVoiceMode] = useState<'volcengine' | 'browser_fallback'>('browser_fallback');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [canvas, setCanvas] = useState<CanvasStateDTO | null>(null);
  const [toolStatus, setToolStatus] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const ignoringTurnRef = useRef(false);
  const assistantDoneRef = useRef(true);
  const inputModeRef = useRef<InputMode>(inputMode);
  inputModeRef.current = inputMode;
  const voiceModeRef = useRef(voiceMode);
  voiceModeRef.current = voiceMode;
  const guardrailLockedRef = useRef(guardrailLocked);
  guardrailLockedRef.current = guardrailLocked;

  const recorderRef = useRef<MicVadRecorder | null>(null);
  if (!recorderRef.current) {
    recorderRef.current = new MicVadRecorder();
  }

  const startMicRef = useRef<(continuousVad: boolean) => Promise<void>>(async () => {});

  const playerRef = useRef<PcmStreamPlayer | null>(null);
  if (!playerRef.current) {
    playerRef.current = new PcmStreamPlayer(() => {
      if (assistantDoneRef.current) {
        setPhase('idle');
        if (inputModeRef.current === 'continuous' && !guardrailLockedRef.current) {
          void startMicRef.current(true);
        }
      }
    });
  }

  const sendWs = useCallback((ev: WsClientEvent) => {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify(ev));
    }
  }, []);

  const stopPlayback = useCallback(() => {
    playerRef.current?.stop();
  }, []);

  const stopMicCapture = useCallback(() => {
    recorderRef.current?.stop();
    setMicActive(false);
  }, []);

  const startMicCapture = useCallback(
    async (continuousVad: boolean) => {
      const recorder = recorderRef.current;
      if (!recorder || recorder.isActive()) return;
      setErrorMessage(null);

      try {
        await recorder.start({
          continuousVad,
          streamPcm: voiceModeRef.current === 'volcengine',
          useBrowserSpeechFallback: voiceModeRef.current === 'browser_fallback',
          onPcmChunk: (data) => {
            sendWs({
              type: 'audio.chunk',
              data,
              mimeType: 'audio/pcm;rate=16000',
            });
          },
          onInterimTranscript: (text) => {
            setPartialUserText(text);
          },
          onVadSpeechEnd: (fallbackText) => {
            setMicActive(false);
            sendWs({
              type: 'audio.commit',
              fallbackText: fallbackText || undefined,
            });
          },
        });
        setMicActive(true);
        setPhase('listening');
        setExpression('listening');
      } catch {
        setErrorMessage(
          '无法访问麦克风，请检查浏览器权限（iPad/手机需在 HTTPS 下使用），也可以直接用下方文字体验。',
        );
        setMicActive(false);
      }
    },
    [sendWs],
  );
  startMicRef.current = startMicCapture;

  const speakWithBrowserFallback = useCallback(
    (text: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) {
        if (inputModeRef.current === 'continuous' && !guardrailLockedRef.current) {
          void startMicCapture(true);
        }
        return;
      }
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'zh-CN';
      utter.rate = 1.02;
      utter.onstart = () => setPhase('speaking');
      utter.onend = () => {
        setPhase('idle');
        if (inputModeRef.current === 'continuous' && !guardrailLockedRef.current) {
          void startMicCapture(true);
        }
      };
      utter.onerror = () => setPhase('idle');
      window.speechSynthesis.speak(utter);
    },
    [startMicCapture],
  );

  // Dispose AudioContext only on hook unmount
  useEffect(() => {
    return () => {
      playerRef.current?.dispose();
    };
  }, []);

  // Connect & start session when childId / characterId changes (with automatic reconnect)
  useEffect(() => {
    if (!childId || !characterId) return;

    stopPlayback();
    stopMicCapture();
    setSubtitleText('');
    setPartialUserText('');
    setLastUserText('');
    setGuardrailNotice(null);
    setGuardrailLocked(false);
    setErrorMessage(null);
    setCanvas(null);
    setToolStatus(null);

    let disposed = false;
    let reconnectAttempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const connect = () => {
      if (disposed) return;
      clearReconnectTimer();

      const existing = wsRef.current;
      if (
        existing &&
        (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }

      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/chat`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed || wsRef.current !== ws) return;
        reconnectAttempt = 0;
        setConnected(true);
        setReconnecting(false);
        setErrorMessage(null);
        sendWs({
          type: 'client.hello',
          clientType: 'web',
          capabilities: ['audio_pcm16', 'pinyin_subtitle', 'svg_canvas'],
        });
        sendWs({
          type: 'session.start',
          childId,
          characterId,
        });
      };

      ws.onmessage = (msgEv) => {
        if (disposed || wsRef.current !== ws) return;
        try {
          const event = JSON.parse(msgEv.data) as WsServerEvent;
          switch (event.type) {
            case 'session.ready':
              setExpression(event.expression);
              setBedtimeActive(event.bedtimeActive);
              setDailyLimitReached(event.dailyLimitReached);
              setGuardrailLocked(Boolean(event.locked));
              setVoiceMode(event.voiceMode);
              if (event.greeting) {
                setSubtitleText(event.greeting);
              }
              break;
            case 'asr.partial':
              setPartialUserText(event.text);
              break;
            case 'asr.final':
              setPartialUserText('');
              setLastUserText(event.text);
              break;
            case 'assistant.state':
              if (event.state === 'thinking') {
                ignoringTurnRef.current = false;
                assistantDoneRef.current = false;
                stopPlayback();
                stopMicCapture();
                setPartialUserText('');
                setSubtitleText('');
                setPhase('thinking');
              } else if (event.state === 'speaking') {
                if (!ignoringTurnRef.current) setPhase('speaking');
              } else if (event.state === 'idle') {
                setToolStatus(null);
                if (!recorderRef.current?.isActive()) {
                  setPartialUserText('');
                }
                if (!playerRef.current?.isPlaying() && !recorderRef.current?.isActive()) {
                  setPhase('idle');
                }
              }
              break;
            case 'assistant.tool_status':
              if (!ignoringTurnRef.current) {
                setToolStatus(event.status === 'running' ? event.message : null);
              }
              break;
            case 'assistant.expression':
              if (!ignoringTurnRef.current) setExpression(event.expression);
              break;
            case 'assistant.text.delta':
              if (!ignoringTurnRef.current) {
                setToolStatus(null);
                setSubtitleText((prev) => prev + event.delta);
              }
              break;
            case 'assistant.audio.chunk':
              if (ignoringTurnRef.current) break;
              // Ensure mic is closed while assistant speaks so audio doesn't drop to narrowband SCO
              if (recorderRef.current?.isActive()) {
                stopMicCapture();
              }
              if (event.mimeType.startsWith('audio/pcm')) {
                playerRef.current?.enqueueBase64Pcm(event.data, event.mimeType);
              }
              break;
            case 'assistant.done':
              if (ignoringTurnRef.current) break;
              assistantDoneRef.current = true;
              setToolStatus(null);
              setSubtitleText(event.fullText);
              setExpression(event.expression);
              if (voiceModeRef.current === 'browser_fallback' && event.fullText) {
                speakWithBrowserFallback(event.fullText);
              } else if (!playerRef.current?.isPlaying()) {
                setPhase('idle');
                if (inputModeRef.current === 'continuous' && !guardrailLockedRef.current) {
                  void startMicCapture(true);
                }
              }
              break;
            case 'guardrail.notice':
              setGuardrailNotice(event.message);
              if (event.kind === 'bedtime_wrapup') setBedtimeActive(true);
              if (event.kind === 'daily_limit_reached') setDailyLimitReached(true);
              if (event.kind === 'bedtime_locked') {
                setBedtimeActive(true);
                setGuardrailLocked(true);
                stopMicCapture();
              }
              if (event.kind === 'daily_limit_locked') {
                setDailyLimitReached(true);
                setGuardrailLocked(true);
                stopMicCapture();
              }
              break;
            case 'canvas.loading':
              setCanvas({
                diagramId: event.diagramId,
                title: event.title,
                summary: event.summary,
                visualType: event.visualType,
                status: 'generating',
              });
              break;
            case 'canvas.ready':
              setCanvas({
                diagramId: event.diagramId,
                title: event.title,
                summary: event.summary,
                visualType: event.visualType,
                status: 'ready',
                htmlContent: event.htmlContent,
                quizQuestion: event.quizQuestion,
              });
              break;
            case 'canvas.error':
              setCanvas((prev) =>
                prev && prev.diagramId === event.diagramId
                  ? { ...prev, status: 'failed', errorMessage: event.message }
                  : prev,
              );
              break;
            case 'card.saved':
              setCanvas((prev) =>
                prev && prev.diagramId === event.diagramId
                  ? { ...prev, savedCardId: event.cardId }
                  : prev,
              );
              break;
            case 'error':
              setErrorMessage(event.message);
              break;
          }
        } catch {
          // ignore invalid json
        }
      };

      ws.onclose = (closeEv) => {
        if (disposed || wsRef.current !== ws) return;
        wsRef.current = null;
        setConnected(false);
        stopMicCapture();
        stopPlayback();
        setPhase('idle');

        if (closeEv.code === 4001) {
          setReconnecting(false);
          setErrorMessage('登录状态已过期，请刷新页面重新登录。');
          return;
        }

        const delayMs = Math.min(15_000, 1000 * 2 ** reconnectAttempt);
        reconnectAttempt += 1;
        setReconnecting(true);
        reconnectTimer = setTimeout(() => {
          connect();
        }, delayMs);
      };
    };

    const handleWakeReconnect = () => {
      if (disposed) return;
      if (document.visibilityState === 'hidden') return;
      const cur = wsRef.current;
      if (!cur || cur.readyState === WebSocket.CLOSED || cur.readyState === WebSocket.CLOSING) {
        reconnectAttempt = 0;
        setReconnecting(true);
        connect();
      }
    };

    connect();
    window.addEventListener('online', handleWakeReconnect);
    document.addEventListener('visibilitychange', handleWakeReconnect);

    return () => {
      disposed = true;
      clearReconnectTimer();
      window.removeEventListener('online', handleWakeReconnect);
      document.removeEventListener('visibilitychange', handleWakeReconnect);
      stopPlayback();
      stopMicCapture();
      const cur = wsRef.current;
      wsRef.current = null;
      if (cur) {
        if (cur.readyState === WebSocket.OPEN) {
          cur.send(JSON.stringify({ type: 'session.end' }));
        }
        cur.close();
      }
    };
  }, [childId, characterId, sendWs, speakWithBrowserFallback, startMicCapture, stopMicCapture, stopPlayback]);

  /**
   * Tap-to-barge-in: immediately stops audio playback, sends barge_in to abort LLM/TTS,
   * and opens microphone for the child.
   */
  const triggerBargeIn = useCallback(() => {
    if (guardrailLockedRef.current) return;
    playerRef.current?.unlock();
    ignoringTurnRef.current = true;
    assistantDoneRef.current = true;
    stopPlayback();
    setPartialUserText('');
    setLastUserText('');
    sendWs({ type: 'barge_in' });
    setPhase('listening');
    setExpression('listening');
    if (inputModeRef.current === 'continuous') {
      void startMicCapture(true);
    }
  }, [sendWs, startMicCapture, stopPlayback]);

  const sendTextInput = useCallback(
    (text: string) => {
      if (guardrailLockedRef.current) return;
      const cleaned = text.trim();
      if (!cleaned) return;
      playerRef.current?.unlock();
      const shouldBargeIn = !assistantDoneRef.current || Boolean(playerRef.current?.isPlaying());
      ignoringTurnRef.current = true;
      assistantDoneRef.current = true;
      stopPlayback();
      stopMicCapture();
      setSubtitleText('');
      setPartialUserText('');
      setLastUserText(cleaned);
      if (shouldBargeIn) {
        sendWs({ type: 'barge_in' });
      }
      sendWs({ type: 'text.input', text: cleaned });
    },
    [sendWs, stopMicCapture, stopPlayback],
  );

  const startHoldToTalk = useCallback(() => {
    if (guardrailLockedRef.current) return;
    playerRef.current?.unlock();
    ignoringTurnRef.current = true;
    assistantDoneRef.current = true;
    stopPlayback();
    setPartialUserText('');
    setLastUserText('');
    sendWs({ type: 'barge_in' });
    void startMicCapture(false);
  }, [sendWs, startMicCapture, stopPlayback]);

  const stopHoldToTalk = useCallback(() => {
    if (guardrailLockedRef.current) return;
    const fallback = recorderRef.current?.getBrowserTranscript() ?? '';
    stopMicCapture();
    sendWs({
      type: 'audio.commit',
      fallbackText: fallback || undefined,
    });
  }, [sendWs, stopMicCapture]);

  const toggleListening = useCallback(() => {
    if (guardrailLockedRef.current) return;
    playerRef.current?.unlock();
    if (phase === 'speaking' || phase === 'thinking') {
      triggerBargeIn();
      return;
    }
    if (micActive) {
      const fallback = recorderRef.current?.getBrowserTranscript() ?? '';
      stopMicCapture();
      if (fallback || voiceModeRef.current === 'volcengine') {
        sendWs({
          type: 'audio.commit',
          fallbackText: fallback || undefined,
        });
      } else {
        setPartialUserText('');
        setPhase('idle');
        setExpression('idle');
      }
    } else {
      setPartialUserText('');
      setSubtitleText('');
      void startMicCapture(inputMode === 'continuous');
    }
  }, [inputMode, micActive, phase, sendWs, startMicCapture, stopMicCapture, triggerBargeIn]);

  const requestDraw = useCallback(
    (topic?: string) => {
      if (guardrailLockedRef.current) return;
      sendWs({ type: 'canvas.request_draw', topic });
    },
    [sendWs],
  );

  const saveCurrentCard = useCallback(
    (diagramId: string) => {
      sendWs({ type: 'canvas.save_card', diagramId });
    },
    [sendWs],
  );

  const dismissCanvas = useCallback(() => {
    setCanvas(null);
    sendWs({ type: 'canvas.dismiss' });
  }, [sendWs]);

  return {
    connected,
    reconnecting,
    phase,
    expression,
    subtitleText,
    partialUserText,
    lastUserText,
    inputMode,
    setInputMode,
    micActive,
    bedtimeActive,
    dailyLimitReached,
    guardrailLocked,
    guardrailNotice,
    voiceMode,
    errorMessage,
    canvas,
    toolStatus,
    requestDraw,
    saveCurrentCard,
    dismissCanvas,
    triggerBargeIn,
    toggleListening,
    startHoldToTalk,
    stopHoldToTalk,
    sendTextInput,
  };
}
