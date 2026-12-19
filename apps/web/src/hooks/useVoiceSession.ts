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

const VOICE_BARGE_IN_STORAGE_KEY = 'buddy:voice_barge_in';

function readStoredVoiceBargeIn(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(VOICE_BARGE_IN_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

interface UseVoiceSessionOptions {
  childId: string | null;
  characterId: string | null;
  cardId?: string;
  invitationId?: string;
  previewToken?: string;
}

export function useVoiceSession({ childId, characterId, cardId, invitationId, previewToken }: UseVoiceSessionOptions) {
  const [connected, setConnected] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [phase, setPhase] = useState<AssistantPhase>('idle');
  const [expression, setExpression] = useState<CharacterExpression>('idle');
  const exposureRef = useRef<string | undefined>(undefined);
  const [suggestedReply, setSuggestedReply] = useState<string>();
  const [changingOpening, setChangingOpening] = useState(false);
  const [subtitleText, setSubtitleText] = useState('');
  const [partialUserText, setPartialUserText] = useState('');
  const [lastUserText, setLastUserText] = useState('');
  const [inputMode, setInputMode] = useState<InputMode>('continuous');
  const [voiceBargeIn, setVoiceBargeInState] = useState<boolean>(readStoredVoiceBargeIn);
  const [paused, setPaused] = useState(false);
  // Only an explicit microphone gesture may start a continuous conversation.
  // Playback completion, text replies and delayed callbacks must respect pause.
  const continuousEnabled = useRef(false);
  const [micActive, setMicActive] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [bedtimeActive, setBedtimeActive] = useState(false);
  const [dailyLimitReached, setDailyLimitReached] = useState(false);
  const [guardrailLocked, setGuardrailLocked] = useState(false);
  const [helpSaved, setHelpSaved] = useState(false);
  const [safetyPending, setSafetyPending] = useState(false);
  const [guardrailNotice, setGuardrailNotice] = useState<string | null>(null);
  const [voiceMode, setVoiceMode] = useState<'volcengine' | 'browser_fallback'>('browser_fallback');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [canvas, setCanvas] = useState<CanvasStateDTO | null>(null);
  const [toolStatus, setToolStatus] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const ignoringTurnRef = useRef(false);
  const assistantDoneRef = useRef(true);
  const hasMicStartedRef = useRef(false);
  const speechSynthGenRef = useRef(0);
  const phaseRef = useRef<AssistantPhase>(phase);
  phaseRef.current = phase;
  const inputModeRef = useRef<InputMode>(inputMode);
  inputModeRef.current = inputMode;
  const voiceBargeInRef = useRef<boolean>(voiceBargeIn);
  voiceBargeInRef.current = voiceBargeIn;
  const voiceModeRef = useRef(voiceMode);
  voiceModeRef.current = voiceMode;
  const guardrailLockedRef = useRef(guardrailLocked);
  guardrailLockedRef.current = guardrailLocked;

  const updatePhase = useCallback((next: AssistantPhase) => {
    phaseRef.current = next;
    setPhase(next);
  }, []);

  const setVoiceBargeIn = useCallback((enabled: boolean) => {
    voiceBargeInRef.current = enabled;
    setVoiceBargeInState(enabled);
    try {
      window.localStorage.setItem(VOICE_BARGE_IN_STORAGE_KEY, String(enabled));
    } catch {
      // ignore storage errors (e.g., private browsing)
    }
  }, []);

  const shouldMonitorBargeIn = useCallback(
    () =>
      continuousEnabled.current &&
      voiceBargeInRef.current &&
      inputModeRef.current === 'continuous' &&
      !guardrailLockedRef.current,
    [],
  );

  const recorderRef = useRef<MicVadRecorder | null>(null);
  if (!recorderRef.current) {
    recorderRef.current = new MicVadRecorder();
  }

  const startMicRef = useRef<(continuousVad: boolean) => Promise<void>>(async () => {});
  const startBargeInMonitorRef = useRef<(armDelayMs?: number) => Promise<void>>(async () => {});

  const playerRef = useRef<PcmStreamPlayer | null>(null);
  if (!playerRef.current) {
    playerRef.current = new PcmStreamPlayer(() => {
      if (assistantDoneRef.current) {
        updatePhase('idle');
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
    speechSynthGenRef.current += 1;
    playerRef.current?.stop();
  }, []);

  const stopMicCapture = useCallback(() => {
    recorderRef.current?.stop();
    setMicActive(false);
    setMicLevel(0);
  }, []);

  const handleVolumeLevel = useCallback((level: number) => {
    setMicLevel((prev) => (level === 0 ? 0 : level > prev ? level * 0.75 + prev * 0.25 : level * 0.45 + prev * 0.55));
  }, []);

  const handleVoiceBargeInDetected = useCallback(() => {
    if (
      !shouldMonitorBargeIn() ||
      (phaseRef.current !== 'thinking' && phaseRef.current !== 'speaking')
    ) {
      recorderRef.current?.stop();
      setMicActive(false);
      return;
    }
    playerRef.current?.unlock();
    ignoringTurnRef.current = true;
    assistantDoneRef.current = true;
    stopPlayback();
    setPartialUserText('');
    setLastUserText('');
    sendWs({ type: 'barge_in' });
    setMicActive(true);
    updatePhase('listening');
    setExpression('listening');
  }, [sendWs, shouldMonitorBargeIn, stopPlayback, updatePhase]);

  const startBargeInMonitor = useCallback(
    async (armDelayMs?: number) => {
      const recorder = recorderRef.current;
      if (!recorder || !shouldMonitorBargeIn()) return;
      try {
        await recorder.startBargeInMonitor({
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
            setMicLevel(0);
            sendWs({
              type: 'audio.commit',
              fallbackText: fallbackText || undefined,
            });
          },
          onVolumeLevel: handleVolumeLevel,
          keepOpenForBargeIn: shouldMonitorBargeIn,
          onBargeInDetected: handleVoiceBargeInDetected,
          armDelayMs,
        });
        if (!recorder.isMonitoringBargeIn()) return;
        hasMicStartedRef.current = true;
        setMicActive(false);
      } catch {
        setMicActive(false);
      }
    },
    [handleVoiceBargeInDetected, handleVolumeLevel, sendWs, shouldMonitorBargeIn],
  );
  startBargeInMonitorRef.current = startBargeInMonitor;

  const startMicCapture = useCallback(
    async (continuousVad: boolean) => {
      const recorder = recorderRef.current;
      if (!recorder || recorder.isActive() || guardrailLockedRef.current ||
          (continuousVad && !continuousEnabled.current)) return;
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
            setMicLevel(0);
            sendWs({
              type: 'audio.commit',
              fallbackText: fallbackText || undefined,
            });
          },
          onVolumeLevel: handleVolumeLevel,
          keepOpenForBargeIn: shouldMonitorBargeIn,
          onBargeInDetected: handleVoiceBargeInDetected,
        });
        if (!recorder.isActive()) return;
        hasMicStartedRef.current = true;
        setMicActive(true);
        updatePhase('listening');
        setExpression('listening');
      } catch {
        continuousEnabled.current = false;
        updatePhase('idle');
        setExpression('idle');
        setErrorMessage('听不到你的声音，可以点「打字」，或请家长帮忙打开麦克风。');
        setMicActive(false);
        setMicLevel(0);
      }
    },
    [handleVoiceBargeInDetected, handleVolumeLevel, sendWs, shouldMonitorBargeIn, updatePhase],
  );
  startMicRef.current = startMicCapture;

  const speakWithBrowserFallback = useCallback(
    (text: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) {
        updatePhase('idle');
        if (inputModeRef.current === 'continuous' && !guardrailLockedRef.current) {
          void startMicCapture(true);
        }
        return;
      }
      window.speechSynthesis.cancel();
      const synthGen = ++speechSynthGenRef.current;
      const utter = new SpeechSynthesisUtterance(text);
      utter.lang = 'zh-CN';
      utter.rate = 1.02;
      utter.onstart = () => {
        if (speechSynthGenRef.current !== synthGen || ignoringTurnRef.current) return;
        updatePhase('speaking');
        if (shouldMonitorBargeIn() && (recorderRef.current?.isOpen() || hasMicStartedRef.current)) {
          void startBargeInMonitorRef.current();
        }
      };
      utter.onend = () => {
        if (speechSynthGenRef.current !== synthGen || ignoringTurnRef.current) return;
        updatePhase('idle');
        if (inputModeRef.current === 'continuous' && !guardrailLockedRef.current) {
          void startMicCapture(true);
        }
      };
      utter.onerror = utter.onend;
      window.speechSynthesis.speak(utter);
    },
    [shouldMonitorBargeIn, startMicCapture, updatePhase],
  );

  const pauseListening = useCallback(() => {
    const wasListening = continuousEnabled.current || phaseRef.current === 'listening';
    continuousEnabled.current = false;
    stopMicCapture();
    if (!wasListening) return;
    setPaused(true);
    if (phaseRef.current === 'listening') {
      // Discard the partial ASR stream too, so it cannot leak into the next turn.
      ignoringTurnRef.current = true;
      sendWs({ type: 'barge_in' });
      setPartialUserText('');
      updatePhase('idle');
      setExpression('idle');
    }
  }, [sendWs, stopMicCapture, updatePhase]);

  // Immediately sync mic & barge-in monitor when toggling voiceBargeIn / inputMode / lock mid-turn
  useEffect(() => {
    if (inputMode === 'hold_to_talk') {
      pauseListening();
      setPaused(false);
      return;
    }

    const isBusy = phaseRef.current === 'thinking' || phaseRef.current === 'speaking';
    if (isBusy && shouldMonitorBargeIn()) {
      void startBargeInMonitor(200);
    } else if (!shouldMonitorBargeIn() && recorderRef.current?.isMonitoringBargeIn()) {
      stopMicCapture();
    }
  }, [
    pauseListening,
    voiceBargeIn,
    inputMode,
    guardrailLocked,
    shouldMonitorBargeIn,
    startBargeInMonitor,
    stopMicCapture,
    updatePhase,
  ]);

  // Dispose AudioContext only on hook unmount
  useEffect(() => {
    return () => {
      playerRef.current?.dispose();
    };
  }, []);

  // Connect & start session when childId / characterId changes (with automatic reconnect)
  useEffect(() => {
    if (!childId || !characterId) return;

    continuousEnabled.current = false;
    setPaused(false);
    setConnected(false);
    updatePhase('idle');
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

    exposureRef.current = undefined;
    setSuggestedReply(undefined);
    setChangingOpening(false);
    let started = false;
    let pendingInvitation = invitationId;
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
        setReconnecting(false);
        setErrorMessage(null);
        sendWs({
          type: 'client.hello',
          clientType: 'web',
          capabilities: PcmStreamPlayer.supportsStreamingMp3()
            ? ['audio_mp3', 'audio_pcm16', 'pinyin_subtitle', 'svg_canvas']
            : ['audio_pcm16', 'pinyin_subtitle', 'svg_canvas'],
        });
        sendWs({
          type: 'session.start',
          explore: true,
          reconnect: started,
          confirmOpening: true,
          previewToken: !cardId && !started ? previewToken : undefined,
          exposureId: started ? exposureRef.current : undefined,
          invitationId: cardId ? undefined : pendingInvitation,
          cardId,
          childId,
          characterId,
        });
      };

      ws.onmessage = (msgEv) => {
        if (disposed || wsRef.current !== ws) return;
        try {
          const event = JSON.parse(msgEv.data) as WsServerEvent;
          switch (event.type) {
            case 'opening.changed':
            case 'session.ready': {
              const id = event.exposureId;
              exposureRef.current = id;
              if (id) requestAnimationFrame(() => {
                if (!disposed && wsRef.current === ws && exposureRef.current === id) {
                  sendWs({ type: 'opening.shown', exposureId: id });
                }
              });
              setChangingOpening(false);
              started = true;
              pendingInvitation = event.invitationId;
              setSuggestedReply(event.suggestedReply);
              if (event.type === 'opening.changed') {
                setSubtitleText(event.greeting);
                setErrorMessage(null);
                break;
              }
              setConnected(true);
              voiceModeRef.current = event.voiceMode;
              guardrailLockedRef.current = Boolean(event.locked);
              setExpression(event.expression);
              setBedtimeActive(event.bedtimeActive);
              setDailyLimitReached(event.dailyLimitReached);
              setGuardrailLocked(Boolean(event.locked));
              setVoiceMode(event.voiceMode);
              if (event.greeting) {
                setSubtitleText(event.greeting);
              }
              break;
            }
            case 'asr.partial':
              if (recorderRef.current?.isActive()) setPartialUserText(event.text);
              break;
            case 'asr.final':
              setPartialUserText('');
              setLastUserText(event.text);
              break;
            case 'asr.empty':
              if (guardrailLockedRef.current || recorderRef.current?.isActive()) break;
              setPartialUserText('');
              if (inputModeRef.current === 'continuous') {
                if (!continuousEnabled.current) break;
                setSubtitleText('我在听，慢慢说。');
                void startMicCapture(true);
              } else {
                setSubtitleText('刚刚我没听清，按住说几个字就好。');
              }
              break;
            case 'assistant.state':
              if (event.state === 'thinking') {
                setToolStatus(null);
                ignoringTurnRef.current = false;
                assistantDoneRef.current = false;
                stopPlayback();
                if (
                  shouldMonitorBargeIn() &&
                  (recorderRef.current?.isOpen() || hasMicStartedRef.current)
                ) {
                  void startBargeInMonitorRef.current();
                } else {
                  stopMicCapture();
                }
                setPartialUserText('');
                setSubtitleText('');
                updatePhase('thinking');
              } else if (event.state === 'speaking') {
                if (!ignoringTurnRef.current) updatePhase('speaking');
              } else if (event.state === 'idle') {
                setToolStatus(null);
                if (!recorderRef.current?.isActive()) {
                  setPartialUserText('');
                }
                if (!playerRef.current?.isPlaying() && !recorderRef.current?.isActive() && !window.speechSynthesis?.speaking && !window.speechSynthesis?.pending) {
                  if (recorderRef.current?.isMonitoringBargeIn()) {
                    stopMicCapture();
                  }
                  updatePhase('idle');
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
              // Close mic while assistant speaks when voice barge-in is off (avoids Bluetooth SCO downgrade);
              // when voice barge-in is on, keep mic in monitor-only mode without streaming PCM.
              if (shouldMonitorBargeIn()) {
                if (recorderRef.current?.isActive()) {
                  void startBargeInMonitorRef.current();
                }
              } else if (recorderRef.current?.isOpen()) {
                stopMicCapture();
              }
              if (event.mimeType.startsWith('audio/mpeg')) {
                playerRef.current?.enqueueBase64Mp3(event.data);
              } else if (event.mimeType.startsWith('audio/pcm')) {
                playerRef.current?.enqueueBase64Pcm(event.data, event.mimeType);
              }
              break;
            case 'assistant.done':
              pendingInvitation = undefined;
              exposureRef.current = undefined;
              setSuggestedReply(undefined);
              if (ignoringTurnRef.current) break;
              assistantDoneRef.current = true;
              playerRef.current?.markStreamEnd();
              setToolStatus(null);
              setSubtitleText(event.fullText);
              setExpression(event.expression);
              if (voiceModeRef.current === 'browser_fallback' && event.fullText) {
                speakWithBrowserFallback(event.fullText);
              } else if (!playerRef.current?.isPlaying()) {
                updatePhase('idle');
                if (inputModeRef.current === 'continuous' && !guardrailLockedRef.current) {
                  void startMicCapture(true);
                }
              }
              break;
            case 'safety.status':
              setSafetyPending(event.pending);
              setHelpSaved(Boolean(event.helpSaved));
              if (event.pending) {
                pendingInvitation = undefined;
                exposureRef.current = undefined;
                setSuggestedReply(undefined);
                setCanvas(null);
                setToolStatus(null);
              }
              break;
            case 'guardrail.notice':
              setGuardrailNotice(event.message);
              if (event.kind === 'bedtime_wrapup') setBedtimeActive(true);
              if (event.kind === 'daily_limit_reached') setDailyLimitReached(true);
              if (event.kind === 'bedtime_locked') {
                setBedtimeActive(true);
                continuousEnabled.current = false;
                guardrailLockedRef.current = true;
                setGuardrailLocked(true);
                stopMicCapture();
              }
              if (event.kind === 'daily_limit_locked') {
                setDailyLimitReached(true);
                continuousEnabled.current = false;
                guardrailLockedRef.current = true;
                setGuardrailLocked(true);
                stopMicCapture();
              }
              break;
            case 'canvas.loading':
              setCanvas({
                diagramId: event.diagramId,
                title: event.title,
                status: 'generating',
                phase: 'thinking',
                outputTokens: 0,
                // Use the local clock so phone/server clock skew never skews the elapsed readout.
                startedAtMs: Date.now(),
              });
              break;
            case 'canvas.progress':
              setCanvas((prev) =>
                prev && prev.diagramId === event.diagramId && prev.status === 'generating'
                  ? {
                      ...prev,
                      phase: event.phase,
                      outputTokens: event.outputTokens,
                      tokensExact: event.tokensExact ?? false,
                    }
                  : prev,
              );
              break;
            case 'canvas.partial':
              setCanvas((prev) =>
                prev && prev.diagramId === event.diagramId && prev.status === 'generating'
                  ? { ...prev, htmlContent: event.htmlContent }
                  : prev,
              );
              break;
            case 'canvas.ready':
              setCanvas((prev) => ({
                diagramId: event.diagramId,
                title: event.title,
                status: 'ready',
                savedCardId: event.savedCardId,
                phase: 'done',
                outputTokens: event.outputTokens,
                tokensExact: event.tokensExact,
                htmlContent: event.htmlContent,
                startedAtMs:
                  prev?.diagramId === event.diagramId ? prev.startedAtMs : Date.now(),
              }));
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
              setChangingOpening(false);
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
        setChangingOpening(false);
        setConnected(false);
        continuousEnabled.current = false;
        stopMicCapture();
        stopPlayback();
        updatePhase('idle');

        if (closeEv.code === 4003) {
          setReconnecting(false);
          setSubtitleText('');
          setLastUserText('');
          setCanvas(null);
          window.location.replace('/');
          return;
        }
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
      continuousEnabled.current = false;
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
  }, [
    childId,
    characterId,
    cardId,
    invitationId,
    previewToken,
    sendWs,
    shouldMonitorBargeIn,
    speakWithBrowserFallback,
    startMicCapture,
    stopMicCapture,
    stopPlayback,
    updatePhase,
  ]);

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
    if (inputModeRef.current === 'continuous') {
      continuousEnabled.current = true;
      setPaused(false);
      void startMicCapture(true);
    }
  }, [sendWs, startMicCapture, stopPlayback]);

  const sendTextInput = useCallback(
    (text: string, suggested = false) => {
      if (guardrailLockedRef.current) return;
      const cleaned = text.trim();
      if (!cleaned) return;
      playerRef.current?.unlock();
      setErrorMessage(null);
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
      sendWs({ type: 'text.input', text: cleaned, suggested });
    },
    [sendWs, stopMicCapture, stopPlayback],
  );

  // Before the first exchange, skipping an invitation is navigation. Don't
  // send it to the model or record it as something the child said.
  const changeTopic = () => {
    if (changingOpening || !connected || guardrailLocked || safetyPending) return;
    if (childId && characterId && suggestedReply && !cardId && !lastUserText && !micActive && phase === 'idle') {
      setChangingOpening(true);
      if (exposureRef.current) sendWs({ type: 'opening.skip', exposureId: exposureRef.current });
      else sendWs({ type: 'session.start', childId, characterId, explore: true });
      return;
    }
    sendTextInput('换个话题吧', true);
  };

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
    if (!recorderRef.current?.isActive()) {
      stopMicCapture();
      return;
    }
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
      pauseListening();
    } else {
      continuousEnabled.current = true;
      setPaused(false);
      setPartialUserText('');
      void startMicCapture(true);
    }
  }, [micActive, phase, pauseListening, startMicCapture, triggerBargeIn]);

  const askForHelp = useCallback(() => {
    if (!guardrailLockedRef.current) return;
    playerRef.current?.unlock();
    setLastUserText('');
    setSubtitleText('');
    setPartialUserText('');
    stopPlayback();
    sendWs({ type: 'text.input', text: '我现在有危险，需要帮助。' });
  }, [sendWs, stopPlayback]);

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
    suggestedReply,
    changingOpening,
    changeTopic,
    partialUserText,
    lastUserText,
    inputMode,
    setInputMode,
    voiceBargeIn,
    setVoiceBargeIn,
    micActive,
    micLevel,
    bedtimeActive,
    dailyLimitReached,
    guardrailLocked,
    safetyPending,
    helpSaved,
    askForHelp,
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
    paused,
    pauseListening,
    startHoldToTalk,
    stopHoldToTalk,
    sendTextInput,
  };
}
