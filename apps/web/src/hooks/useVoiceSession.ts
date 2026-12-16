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
  const [phase, setPhase] = useState<AssistantPhase>('idle');
  const [expression, setExpression] = useState<CharacterExpression>('idle');
  const [subtitleText, setSubtitleText] = useState('');
  const [partialUserText, setPartialUserText] = useState('');
  const [lastUserText, setLastUserText] = useState('');
  const [inputMode, setInputMode] = useState<InputMode>('continuous');
  const [micActive, setMicActive] = useState(false);
  const [bedtimeActive, setBedtimeActive] = useState(false);
  const [dailyLimitReached, setDailyLimitReached] = useState(false);
  const [guardrailNotice, setGuardrailNotice] = useState<string | null>(null);
  const [voiceMode, setVoiceMode] = useState<'volcengine' | 'browser_fallback'>('browser_fallback');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [canvas, setCanvas] = useState<CanvasStateDTO | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const ignoringTurnRef = useRef(false);
  const assistantDoneRef = useRef(true);
  const inputModeRef = useRef<InputMode>(inputMode);
  inputModeRef.current = inputMode;
  const voiceModeRef = useRef(voiceMode);
  voiceModeRef.current = voiceMode;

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
        if (inputModeRef.current === 'continuous') {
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
        if (inputModeRef.current === 'continuous') {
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
        if (inputModeRef.current === 'continuous') {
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

  // Connect & start session when childId / characterId changes
  useEffect(() => {
    if (!childId || !characterId) return;

    stopPlayback();
    stopMicCapture();
    setSubtitleText('');
    setPartialUserText('');
    setLastUserText('');
    setGuardrailNotice(null);
    setErrorMessage(null);
    setCanvas(null);

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${protocol}//${window.location.host}/ws/chat`);
    wsRef.current = ws;

    ws.onopen = () => {
      setConnected(true);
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
      try {
        const event = JSON.parse(msgEv.data) as WsServerEvent;
        switch (event.type) {
          case 'session.ready':
            setExpression(event.expression);
            setBedtimeActive(event.bedtimeActive);
            setDailyLimitReached(event.dailyLimitReached);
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
              if (!recorderRef.current?.isActive()) {
                setPartialUserText('');
              }
              if (!playerRef.current?.isPlaying() && !recorderRef.current?.isActive()) {
                setPhase('idle');
              }
            }
            break;
          case 'assistant.expression':
            if (!ignoringTurnRef.current) setExpression(event.expression);
            break;
          case 'assistant.text.delta':
            if (!ignoringTurnRef.current) setSubtitleText((prev) => prev + event.delta);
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
            setSubtitleText(event.fullText);
            setExpression(event.expression);
            if (voiceModeRef.current === 'browser_fallback' && event.fullText) {
              speakWithBrowserFallback(event.fullText);
            } else if (!playerRef.current?.isPlaying()) {
              setPhase('idle');
              if (inputModeRef.current === 'continuous') {
                void startMicCapture(true);
              }
            }
            break;
          case 'guardrail.notice':
            setGuardrailNotice(event.message);
            if (event.kind === 'bedtime_wrapup') setBedtimeActive(true);
            if (event.kind === 'daily_limit_reached') setDailyLimitReached(true);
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

    ws.onclose = () => {
      setConnected(false);
    };

    return () => {
      stopPlayback();
      stopMicCapture();
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'session.end' }));
      }
      ws.close();
      wsRef.current = null;
    };
  }, [childId, characterId, sendWs, speakWithBrowserFallback, startMicCapture, stopMicCapture, stopPlayback]);

  /**
   * Tap-to-barge-in: immediately stops audio playback, sends barge_in to abort LLM/TTS,
   * and opens microphone for the child.
   */
  const triggerBargeIn = useCallback(() => {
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
      const cleaned = text.trim();
      if (!cleaned) return;
      playerRef.current?.unlock();
      ignoringTurnRef.current = true;
      assistantDoneRef.current = true;
      stopPlayback();
      stopMicCapture();
      setSubtitleText('');
      setPartialUserText('');
      setLastUserText(cleaned);
      sendWs({ type: 'text.input', text: cleaned });
    },
    [sendWs, stopMicCapture, stopPlayback],
  );

  const startHoldToTalk = useCallback(() => {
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
    const fallback = recorderRef.current?.getBrowserTranscript() ?? '';
    stopMicCapture();
    sendWs({
      type: 'audio.commit',
      fallbackText: fallback || undefined,
    });
  }, [sendWs, stopMicCapture]);

  const toggleListening = useCallback(() => {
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
    guardrailNotice,
    voiceMode,
    errorMessage,
    canvas,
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
