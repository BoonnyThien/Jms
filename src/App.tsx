import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FloatingCodeList } from './components/FloatingCodeList';
import { FloatingControls } from './components/FloatingControls';
import { MacroPanel, toExportSteps } from './components/MacroPanel';
import {
  DEFAULT_SETTINGS,
  bindGlobalShortcut,
  executeSequence,
  getCursorViewportPos,
  isDesktopRuntime,
  loadAppSettings,
  loadCodeQueueState,
  loadMacro,
  pasteNextFromQueue,
  pausePlayback,
  recordClick,
  resumePlayback,
  saveAppSettings,
  saveCodeQueueState,
  saveMacro,
  setClickThrough,
  startRecording,
  stopPlayback,
  stopRecording,
  subscribePlaybackEvents,
} from './services/tauriApi';
import type {
  AppSettings,
  CodeQueueState,
  EditableStep,
  HotkeyBindings,
  MacroStepPayload,
  PlaybackInfo,
  PlaybackStatus,
  Point2D,
  StepAction,
} from './types/macro';
import { matchesAccelerator } from './utils/hotkeys';

interface Ripple {
  id: number;
  x: number;
  y: number;
}

export default function App() {
  const isDesktop = isDesktopRuntime();
  const fabRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const codeListRef = useRef<HTMLDivElement>(null);
  const nextStepIdRef = useRef(1);
  const nextRippleIdRef = useRef(1);
  const lastIgnoreRef = useRef<boolean | null>(null);
  const isDraggingRef = useRef(false);

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [codeListOpen, setCodeListOpen] = useState(false);
  const [codeQueue, setCodeQueue] = useState<CodeQueueState>({
    list1: [],
    list2: [],
  });
  const [lastCopiedCode, setLastCopiedCode] = useState<string | null>(null);

  const [steps, setSteps] = useState<EditableStep[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [playbackStatus, setPlaybackStatus] = useState<PlaybackStatus>('idle');
  const [playbackInfo, setPlaybackInfo] = useState<PlaybackInfo | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [ripples, setRipples] = useState<Ripple[]>([]);

  const isBusy = playbackStatus !== 'idle';

  const updateSettings = useCallback(
    (updater: (prev: AppSettings) => AppSettings) => {
      setSettings((prev) => {
        const next = updater(prev);
        void saveAppSettings(next);
        return next;
      });
    },
    [],
  );

  // Load persisted settings & code queue on startup
  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const [loadedSettings, loadedQueue] = await Promise.all([
          loadAppSettings(),
          loadCodeQueueState(),
        ]);
        if (!mounted) return;
        setSettings(loadedSettings);
        setCodeListOpen(loadedSettings.runMode === 'code_paste');
        setCodeQueue(loadedQueue);
      } catch (err) {
        if (mounted) setErrorMessage(String(err));
      } finally {
        if (mounted) setSettingsLoaded(true);
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  // Subscribe to playback & live queue events
  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;

    const setup = async () => {
      try {
        const unlisten = await subscribePlaybackEvents({
          onStep: (info) => setPlaybackInfo(info),
          onState: (status) => setPlaybackStatus(status),
          onQueueUpdate: (update) => {
            setCodeQueue({ list1: update.list1, list2: update.list2 });
            if (update.activeCode) {
              setLastCopiedCode(update.activeCode);
            }
          },
          onDone: () => {
            setPlaybackStatus('idle');
            setPlaybackInfo(null);
          },
          onError: (message) => setErrorMessage(message),
        });
        if (disposed) {
          unlisten();
          return;
        }
        cleanup = unlisten;
      } catch (err) {
        if (!disposed) {
          setErrorMessage(String(err));
        }
      }
    };

    void setup();

    return () => {
      disposed = true;
      cleanup?.();
    };
  }, []);

  // Multi-region hit-testing for transparent desktop overlay
  useEffect(() => {
    if (!isDesktop) return undefined;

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

    if (isBusy) {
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

      const targets = [
        fabRef.current,
        panelRef.current,
        codeListRef.current,
      ].filter((el): el is HTMLDivElement => el !== null);

      if (targets.length === 0) return;

      try {
        const cursor = await getCursorViewportPos();
        if (cancelled) return;

        const isInsideAnyWidget = targets.some((el) => {
          const rect = el.getBoundingClientRect();
          return (
            cursor.x >= rect.left &&
            cursor.x <= rect.right &&
            cursor.y >= rect.top &&
            cursor.y <= rect.bottom
          );
        });

        await updateClickThrough(!isInsideAnyWidget);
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
  }, [isDesktop, isRecording, isBusy, settings.panelOpen, codeListOpen, settings.runMode]);

  const handleDraggingChange = useCallback((dragging: boolean) => {
    isDraggingRef.current = dragging;
  }, []);

  const handleStartRecording = useCallback(async () => {
    if (isBusy) return;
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
  }, [isBusy]);

  const handleStopRecording = useCallback(async () => {
    try {
      await stopRecording();
      lastIgnoreRef.current = true;
      setIsRecording(false);
    } catch (err) {
      setErrorMessage(String(err));
    }
  }, []);

  const handleToggleRecord = useCallback(() => {
    if (isRecording) {
      void handleStopRecording();
    } else {
      void handleStartRecording();
    }
  }, [isRecording, handleStartRecording, handleStopRecording]);

  const handleExecute = useCallback(
    async (exportSteps: MacroStepPayload[]) => {
      if (exportSteps.length === 0 || isRecording || isBusy) return;
      if (settings.runMode === 'code_paste') {
        const hasPasteStep = exportSteps.some(
          (step) => step.action === 'paste_next_code',
        );
        if (hasPasteStep && codeQueue.list1.length === 0 && codeQueue.list2.length === 0) {
          setErrorMessage('Chế độ Dán mã cần ít nhất 1 mã trong List 1.');
          return;
        }
      }

      setErrorMessage(null);
      setPlaybackStatus('running');
      setPlaybackInfo({ current: 0, total: exportSteps.length });
      lastIgnoreRef.current = true;

      try {
        const started = await executeSequence(
          exportSteps,
          settings.runMode,
          codeQueue,
          settings.repeatAfterCycle,
        );
        if (!started) {
          setPlaybackStatus('idle');
          setPlaybackInfo(null);
        }
      } catch (err) {
        setPlaybackStatus('idle');
        setPlaybackInfo(null);
        setErrorMessage(String(err));
      }
    },
    [
      isRecording,
      isBusy,
      settings.runMode,
      settings.repeatAfterCycle,
      codeQueue,
    ],
  );

  const handlePauseOrResume = useCallback(async () => {
    try {
      if (playbackStatus === 'running') {
        await pausePlayback();
      } else if (playbackStatus === 'paused') {
        await resumePlayback();
      } else {
        await handleExecute(toExportSteps(steps));
      }
    } catch (err) {
      setErrorMessage(String(err));
    }
  }, [playbackStatus, handleExecute, steps]);

  const handleStopPlayback = useCallback(async () => {
    try {
      await stopPlayback();
    } catch (err) {
      setErrorMessage(String(err));
    } finally {
      setPlaybackStatus('idle');
      setPlaybackInfo(null);
    }
  }, []);

  const handleToggleMode = useCallback(() => {
    if (isRecording || isBusy) return;
    updateSettings((prev) => {
      const nextMode = prev.runMode === 'click' ? 'code_paste' : 'click';
      setCodeListOpen(nextMode === 'code_paste');
      return { ...prev, runMode: nextMode };
    });
  }, [isRecording, isBusy, updateSettings]);

  const handleManualPasteNext = useCallback(async () => {
    if (isRecording || isBusy) return;
    setErrorMessage(null);
    try {
      const updated = await pasteNextFromQueue(isDesktop, codeQueue);
      setCodeQueue({ list1: updated.list1, list2: updated.list2 });
      if (updated.activeCode) {
        setLastCopiedCode(updated.activeCode);
      }
    } catch (err) {
      setErrorMessage(String(err));
    }
  }, [isRecording, isBusy, isDesktop, codeQueue]);

  // Keep latest handlers for global shortcuts without re-registering on every render
  const shortcutHandlersRef = useRef({
    playPause: () => {},
    emergencyStop: () => {},
    toggleRecord: () => {},
    toggleMode: () => {},
    pasteNext: () => {},
  });

  useEffect(() => {
    shortcutHandlersRef.current = {
      playPause: () => void handlePauseOrResume(),
      emergencyStop: () => {
        if (isRecording) void handleStopRecording();
        if (isBusy) void handleStopPlayback();
      },
      toggleRecord: () => handleToggleRecord(),
      toggleMode: () => handleToggleMode(),
      pasteNext: () => void handleManualPasteNext(),
    };
  }, [
    handlePauseOrResume,
    handleStopRecording,
    handleStopPlayback,
    handleToggleRecord,
    handleToggleMode,
    handleManualPasteNext,
    isRecording,
    isBusy,
  ]);

  // Register custom global shortcuts (Desktop) or window keydown listener (Web Preview)
  useEffect(() => {
    if (!settingsLoaded) return undefined;

    const { hotkeys } = settings;

    if (!isDesktop) {
      const handleKeyDown = (event: KeyboardEvent) => {
        const target = event.target as HTMLElement | null;
        const isTypingField =
          target?.tagName === 'INPUT' ||
          target?.tagName === 'TEXTAREA' ||
          target?.tagName === 'SELECT';
        const isFunctionKey = /^F([1-9]|1[0-9]|2[0-4])$/i.test(event.key);
        if (isTypingField && !isFunctionKey && event.key !== 'Escape') {
          return;
        }

        if (matchesAccelerator(event, hotkeys.emergencyStop)) {
          event.preventDefault();
          shortcutHandlersRef.current.emergencyStop();
        } else if (matchesAccelerator(event, hotkeys.playPause)) {
          event.preventDefault();
          shortcutHandlersRef.current.playPause();
        } else if (matchesAccelerator(event, hotkeys.toggleRecord)) {
          event.preventDefault();
          shortcutHandlersRef.current.toggleRecord();
        } else if (matchesAccelerator(event, hotkeys.toggleMode)) {
          event.preventDefault();
          shortcutHandlersRef.current.toggleMode();
        } else if (matchesAccelerator(event, hotkeys.pasteNext)) {
          event.preventDefault();
          shortcutHandlersRef.current.pasteNext();
        }
      };

      window.addEventListener('keydown', handleKeyDown);
      return () => {
        window.removeEventListener('keydown', handleKeyDown);
      };
    }

    let disposed = false;
    const unregisters: (() => Promise<void>)[] = [];

    const bindAll = async () => {
      const pairs: [string, () => void][] = [
        [hotkeys.playPause, () => shortcutHandlersRef.current.playPause()],
        [
          hotkeys.emergencyStop,
          () => shortcutHandlersRef.current.emergencyStop(),
        ],
        [
          hotkeys.toggleRecord,
          () => shortcutHandlersRef.current.toggleRecord(),
        ],
        [hotkeys.toggleMode, () => shortcutHandlersRef.current.toggleMode()],
        [hotkeys.pasteNext, () => shortcutHandlersRef.current.pasteNext()],
      ];

      const seen = new Set<string>();
      for (const [acc, handler] of pairs) {
        const normalized = acc.trim().toLowerCase();
        if (!normalized || seen.has(normalized)) continue;
        seen.add(normalized);

        try {
          const unregister = await bindGlobalShortcut(acc, handler);
          if (disposed) {
            await unregister();
            return;
          }
          unregisters.push(unregister);
        } catch (err) {
          if (!disposed) {
            setErrorMessage(`Không thể gán phím tắt "${acc}": ${String(err)}`);
          }
        }
      }
    };

    void bindAll();

    return () => {
      disposed = true;
      for (const fn of unregisters) {
        void fn();
      }
    };
  }, [isDesktop, settingsLoaded, settings.hotkeys]);

  const handleOverlayClick = async (event: React.MouseEvent<HTMLDivElement>) => {
    if (!isRecording) return;
    if (
      fabRef.current?.contains(event.target as Node) ||
      panelRef.current?.contains(event.target as Node) ||
      codeListRef.current?.contains(event.target as Node)
    ) {
      return;
    }

    const rippleId = nextRippleIdRef.current++;
    setRipples((prev) => [
      ...prev,
      { id: rippleId, x: event.clientX, y: event.clientY },
    ]);
    window.setTimeout(() => {
      setRipples((prev) => prev.filter((item) => item.id !== rippleId));
    }, 700);

    const dpr = window.devicePixelRatio || 1;
    const fallbackX = isDesktop
      ? Math.round(event.screenX * dpr)
      : Math.round(event.clientX);
    const fallbackY = isDesktop
      ? Math.round(event.screenY * dpr)
      : Math.round(event.clientY);

    try {
      const recorded = await recordClick(fallbackX, fallbackY);
      if (recorded) {
        setSteps((prev) => [
          ...prev,
          {
            id: nextStepIdRef.current++,
            name: recorded.name || `Step ${prev.length + 1}`,
            action: (recorded.action as StepAction) || 'single_click',
            x: recorded.x,
            y: recorded.y,
            delay: recorded.delay,
            press_duration: recorded.press_duration ?? 60,
          },
        ]);
      }
    } catch (err) {
      setErrorMessage(String(err));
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
          loaded.map((item, idx) => ({
            id: nextStepIdRef.current++,
            name: item.name || `Step ${idx + 1}`,
            action: (item.action as StepAction) || 'single_click',
            x: item.x,
            y: item.y,
            delay: item.delay ?? 500,
            press_duration: item.press_duration ?? 60,
          })),
        );
      }
    } catch (err) {
      setErrorMessage(String(err));
    }
  };

  const handleAddPasteStep = () => {
    setSteps((prev) => [
      ...prev,
      {
        id: nextStepIdRef.current++,
        name: `Dán mã ${prev.length + 1}`,
        action: 'paste_next_code',
        x: 0,
        y: 0,
        delay: 300,
        press_duration: 60,
      },
    ]);
  };

  const handleUpdateStep = (
    id: number,
    field: 'action' | 'x' | 'y' | 'delay',
    value: string | number,
  ) => {
    setSteps((prev) =>
      prev.map((step) => {
        if (step.id !== id) return step;
        if (field === 'action') {
          return { ...step, action: value as StepAction };
        }
        return { ...step, [field]: Number(value) };
      }),
    );
  };

  const handleRemoveStep = (id: number) => {
    setSteps((prev) => prev.filter((step) => step.id !== id));
  };

  const handleClearAll = () => {
    setSteps([]);
  };

  const syncCodeQueue = (nextQueue: CodeQueueState) => {
    setCodeQueue(nextQueue);
    void saveCodeQueueState(nextQueue);
  };

  return (
    <div
      className={
        isDesktop ? 'overlay-root' : 'overlay-root overlay-root--web'
      }
      onClick={handleOverlayClick}
    >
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

      {/* ═══════ FLOATING CONTROLS (FAB) ═══════ */}
      <FloatingControls
        ref={fabRef}
        pos={settings.fabPos}
        compact={settings.fabCompact}
        runMode={settings.runMode}
        isRecording={isRecording}
        playbackStatus={playbackStatus}
        hasSteps={steps.length > 0}
        panelOpen={settings.panelOpen}
        listOpen={codeListOpen}
        list1Count={codeQueue.list1.length}
        hotkeysSummary={{
          playPause: settings.hotkeys.playPause,
          toggleMode: settings.hotkeys.toggleMode,
        }}
        onPositionChange={(pos: Point2D) =>
          updateSettings((prev) => ({ ...prev, fabPos: pos }))
        }
        onDraggingChange={handleDraggingChange}
        onToggleCompact={() =>
          updateSettings((prev) => ({
            ...prev,
            fabCompact: !prev.fabCompact,
          }))
        }
        onToggleMode={handleToggleMode}
        onTogglePanel={() =>
          updateSettings((prev) => ({
            ...prev,
            panelOpen: !prev.panelOpen,
          }))
        }
        onToggleList={() => setCodeListOpen((prev) => !prev)}
        onToggleRecord={handleToggleRecord}
        onPlayOrPause={() => void handlePauseOrResume()}
        onStopPlayback={() => void handleStopPlayback()}
      />

      {/* ═══════ FLOATING 12-DIGIT CODE LIST (Mode: Dán mã) ═══════ */}
      {settings.runMode === 'code_paste' && codeListOpen && (
        <FloatingCodeList
          ref={codeListRef}
          pos={settings.codeListPos}
          list1={codeQueue.list1}
          list2={codeQueue.list2}
          repeatAfterCycle={settings.repeatAfterCycle}
          lastCopiedCode={lastCopiedCode}
          disabled={isRecording || isBusy}
          onPositionChange={(pos: Point2D) =>
            updateSettings((prev) => ({ ...prev, codeListPos: pos }))
          }
          onDraggingChange={handleDraggingChange}
          onList1Change={(list1) =>
            syncCodeQueue({ list1, list2: codeQueue.list2 })
          }
          onMoveAllList2ToList1={() =>
            syncCodeQueue({
              list1: [...codeQueue.list1, ...codeQueue.list2],
              list2: [],
            })
          }
          onClearList1={() =>
            syncCodeQueue({ list1: [], list2: codeQueue.list2 })
          }
          onClearList2={() =>
            syncCodeQueue({ list1: codeQueue.list1, list2: [] })
          }
          onManualPasteNext={() => void handleManualPasteNext()}
          onToggleRepeat={(repeatAfterCycle) =>
            updateSettings((prev) => ({ ...prev, repeatAfterCycle }))
          }
          onClose={() => setCodeListOpen(false)}
        />
      )}

      {/* ═══════ MAIN MACRO & HOTKEY PANEL ═══════ */}
      {settings.panelOpen && (
        <MacroPanel
          ref={panelRef}
          steps={steps}
          runMode={settings.runMode}
          isRecording={isRecording}
          playbackStatus={playbackStatus}
          isWebPreview={!isDesktop}
          playbackInfo={playbackInfo}
          hotkeys={settings.hotkeys}
          errorMessage={errorMessage}
          onDismissError={() => setErrorMessage(null)}
          onStartRecording={() => void handleStartRecording()}
          onStopRecording={() => void handleStopRecording()}
          onExecute={(exportSteps) => void handleExecute(exportSteps)}
          onPauseOrResume={() => void handlePauseOrResume()}
          onStopPlayback={() => void handleStopPlayback()}
          onSave={(exportSteps) => void handleSave(exportSteps)}
          onLoad={() => void handleLoad()}
          onAddPasteStep={handleAddPasteStep}
          onUpdateStep={handleUpdateStep}
          onRemoveStep={handleRemoveStep}
          onClearAll={handleClearAll}
          onHotkeysChange={(hotkeys: HotkeyBindings) =>
            updateSettings((prev) => ({ ...prev, hotkeys }))
          }
          onDraggingChange={handleDraggingChange}
          onClosePanel={() =>
            updateSettings((prev) => ({ ...prev, panelOpen: false }))
          }
        />
      )}
    </div>
  );
}
