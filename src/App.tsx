import React, { useCallback, useEffect, useRef, useState } from 'react';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { MacroPanel } from './components/MacroPanel';
import {
  executeSequence,
  getCursorViewportPos,
  loadMacro,
  recordClick,
  saveMacro,
  setClickThrough,
  startRecording,
  stopPlayback,
  stopRecording,
} from './services/tauriApi';
import type {
  EditableStep,
  MacroStepPayload,
  PlaybackInfo,
} from './types/macro';

interface Ripple {
  id: number;
  x: number;
  y: number;
}

export default function App() {
  const panelRef = useRef<HTMLDivElement>(null);
  const nextStepIdRef = useRef(1);
  const nextRippleIdRef = useRef(1);
  const lastIgnoreRef = useRef<boolean | null>(null);
  const isDraggingRef = useRef(false);

  const [steps, setSteps] = useState<EditableStep[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackInfo, setPlaybackInfo] = useState<PlaybackInfo | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [ripples, setRipples] = useState<Ripple[]>([]);

  useEffect(() => {
    let disposed = false;
    let unlistenStep: UnlistenFn | undefined;
    let unlistenDone: UnlistenFn | undefined;
    let unlistenError: UnlistenFn | undefined;

    const registerListeners = async () => {
      try {
        const stepUnlisten = await listen<PlaybackInfo>(
          'playback-step',
          (event) => {
            setPlaybackInfo(event.payload);
          },
        );
        if (disposed) {
          stepUnlisten();
          return;
        }
        unlistenStep = stepUnlisten;

        const doneUnlisten = await listen('playback-done', () => {
          setIsPlaying(false);
          setPlaybackInfo(null);
        });
        if (disposed) {
          doneUnlisten();
          return;
        }
        unlistenDone = doneUnlisten;

        const errorUnlisten = await listen<string>(
          'playback-error',
          (event) => {
            setErrorMessage(event.payload);
          },
        );
        if (disposed) {
          errorUnlisten();
          return;
        }
        unlistenError = errorUnlisten;
      } catch (err) {
        if (!disposed) {
          setErrorMessage(String(err));
        }
      }
    };

    void registerListeners();

    return () => {
      disposed = true;
      unlistenStep?.();
      unlistenDone?.();
      unlistenError?.();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const updateClickThrough = async (ignore: boolean) => {
      if (lastIgnoreRef.current === ignore) return;
      lastIgnoreRef.current = ignore;
      try {
        await setClickThrough(ignore);
      } catch {
        // Ignore transient window state errors
      }
    };

    if (isRecording) {
      void updateClickThrough(false);
      return () => {
        cancelled = true;
      };
    }

    if (isPlaying) {
      void updateClickThrough(true);
      return () => {
        cancelled = true;
      };
    }

    const syncHoverHitTest = async () => {
      if (cancelled) return;
      if (isDraggingRef.current) {
        await updateClickThrough(false);
        return;
      }

      const panelEl = panelRef.current;
      if (!panelEl) return;

      try {
        const cursor = await getCursorViewportPos();
        if (cancelled) return;
        const rect = panelEl.getBoundingClientRect();
        const isInsidePanel =
          cursor.x >= rect.left &&
          cursor.x <= rect.right &&
          cursor.y >= rect.top &&
          cursor.y <= rect.bottom;

        await updateClickThrough(!isInsidePanel);
      } catch {
        // Ignore transient cursor query errors
      }
    };

    void syncHoverHitTest();
    const timer = window.setInterval(() => {
      void syncHoverHitTest();
    }, 40);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [isRecording, isPlaying]);

  const handleDraggingChange = useCallback((dragging: boolean) => {
    isDraggingRef.current = dragging;
  }, []);

  const handleOverlayClick = async (event: React.MouseEvent<HTMLDivElement>) => {
    if (!isRecording) return;
    if (panelRef.current?.contains(event.target as Node)) return;

    const rippleId = nextRippleIdRef.current++;
    setRipples((prev) => [
      ...prev,
      { id: rippleId, x: event.clientX, y: event.clientY },
    ]);
    window.setTimeout(() => {
      setRipples((prev) => prev.filter((item) => item.id !== rippleId));
    }, 700);

    const dpr = window.devicePixelRatio || 1;
    const fallbackX = Math.round(event.screenX * dpr);
    const fallbackY = Math.round(event.screenY * dpr);

    try {
      const recorded = await recordClick(fallbackX, fallbackY);
      if (recorded) {
        setSteps((prev) => [
          ...prev,
          {
            id: nextStepIdRef.current++,
            x: recorded.x,
            y: recorded.y,
            delay: recorded.delay,
          },
        ]);
      }
    } catch (err) {
      setErrorMessage(String(err));
    }
  };

  const handleStartRecording = async () => {
    setErrorMessage(null);
    try {
      const started = await startRecording();
      if (started) {
        lastIgnoreRef.current = false;
        setIsRecording(true);
      }
    } catch (err) {
      setErrorMessage(String(err));
    }
  };

  const handleStopRecording = async () => {
    try {
      await stopRecording();
      lastIgnoreRef.current = true;
      setIsRecording(false);
    } catch (err) {
      setErrorMessage(String(err));
    }
  };

  const handleExecute = async (exportSteps: MacroStepPayload[]) => {
    if (exportSteps.length === 0) return;
    setErrorMessage(null);
    setIsPlaying(true);
    setPlaybackInfo({ current: 0, total: exportSteps.length });
    lastIgnoreRef.current = true;

    try {
      const started = await executeSequence(exportSteps);
      if (!started) {
        setIsPlaying(false);
        setPlaybackInfo(null);
      }
    } catch (err) {
      setIsPlaying(false);
      setPlaybackInfo(null);
      setErrorMessage(String(err));
    }
  };

  const handleStopPlayback = async () => {
    try {
      await stopPlayback();
    } catch (err) {
      setErrorMessage(String(err));
    } finally {
      setIsPlaying(false);
      setPlaybackInfo(null);
    }
  };

  const handleSave = async (exportSteps: MacroStepPayload[]) => {
    setErrorMessage(null);
    try {
      await saveMacro(exportSteps);
    } catch (err) {
      setErrorMessage(String(err));
    }
  };

  const handleLoad = async () => {
    setErrorMessage(null);
    try {
      const loaded = await loadMacro();
      if (loaded) {
        setSteps(
          loaded.map((item) => ({
            id: nextStepIdRef.current++,
            x: item.x,
            y: item.y,
            delay: item.delay ?? 500,
          })),
        );
      }
    } catch (err) {
      setErrorMessage(String(err));
    }
  };

  const handleUpdateStep = (
    id: number,
    field: 'x' | 'y' | 'delay',
    value: number,
  ) => {
    setSteps((prev) =>
      prev.map((step) => (step.id === id ? { ...step, [field]: value } : step)),
    );
  };

  const handleRemoveStep = (id: number) => {
    setSteps((prev) => prev.filter((step) => step.id !== id));
  };

  const handleClearAll = () => {
    setSteps([]);
  };

  return (
    <div className="overlay-root" onClick={handleOverlayClick}>
      {ripples.map((ripple) => (
        <div
          key={ripple.id}
          className="click-ripple"
          style={{ left: `${ripple.x}px`, top: `${ripple.y}px` }}
        />
      ))}

      {isRecording && (
        <div className="recording-hint">
          <span className="animate-pulse-rec text-rose-400 text-xs font-semibold tracking-wider">
            ● ĐANG GHI — Click vào bất kỳ đâu trên màn hình
          </span>
        </div>
      )}

      <MacroPanel
        ref={panelRef}
        steps={steps}
        isRecording={isRecording}
        isPlaying={isPlaying}
        playbackInfo={playbackInfo}
        errorMessage={errorMessage}
        onDismissError={() => setErrorMessage(null)}
        onStartRecording={handleStartRecording}
        onStopRecording={handleStopRecording}
        onExecute={handleExecute}
        onStopPlayback={handleStopPlayback}
        onSave={handleSave}
        onLoad={handleLoad}
        onUpdateStep={handleUpdateStep}
        onRemoveStep={handleRemoveStep}
        onClearAll={handleClearAll}
        onDraggingChange={handleDraggingChange}
      />
    </div>
  );
}
