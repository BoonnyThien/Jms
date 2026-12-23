import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FloatingCodeList } from './components/FloatingCodeList';
import { FloatingControls } from './components/FloatingControls';
import { MacroPanel, toExportSteps } from './components/MacroPanel';
import { PinnedCard } from './components/snip/PinnedCard';
import { TextSnipOverlay, TextSnipResultCard } from './components/TextSnipOverlay';
import {
  DEFAULT_LAYOUT,
  DEFAULT_SETTINGS,
  beginOcrSnapshot,
  beginTextSnip,
  bindGlobalShortcut,
  cancelOcrRun,
  captureScreenText,
  clearOcrSnapshot,
  closePinItem,
  copyImageBytes,
  copyTextToClipboard,
  createPinItem,
  executeSequence,
  exportMacroHistory,
  getCursorViewportPos,
  getElevationStatus,
  getMacroHistoryPath,
  importMacroHistory,
  installWindowsOcrPack,
  isDesktopRuntime,
  loadAppSettings,
  loadCodeQueueState,
  loadLayoutConfig,
  loadMacro,
  loadMacroHistory,
  minimizeMainWindow,
  pasteNextFromQueue,
  pausePlayback,
  queueResetBatch,
  queueResetFromIndex,
  queueStepBackOne,
  recordClick,
  relaunchAsAdmin,
  resumePlayback,
  saveAppSettings,
  saveCodeQueueState,
  saveLayoutConfig,
  saveMacro,
  saveMacroHistory,
  setClickThrough,
  startRecording,
  stopPlayback,
  stopRecording,
  subscribeOcrProgress,
  subscribePinAppendCodes,
  subscribePlaybackEvents,
  updatePinAlwaysOnTop,
} from './services/tauriApi';
import type {
  AppSettings,
  CodeQueueState,
  EditableStep,
  ElevationStatus,
  HotkeyBindings,
  LayoutConfig,
  MacroHistoryItem,
  MacroStepPayload,
  OcrEngineStatus,
  OcrProgressEvent,
  OcrSnapshotData,
  OcrWordBox,
  PinItem,
  PlaybackInfo,
  PlaybackStatus,
  Point2D,
  SnapGuideLines,
  SnipPhase,
  SnipRect,
  StepAction,
  ToolbarButtonId,
} from './types/macro';
import {
  detectHotkeyMacroConflicts,
  matchesAccelerator,
} from './utils/hotkeys';
import { imageUrlToRgba } from './utils/snipComposite';

interface Ripple {
  id: number;
  x: number;
  y: number;
}

interface SnipResultState {
  text: string;
  language: string;
  availableLanguages: string[];
  words: OcrWordBox[];
  engineStatus: OcrEngineStatus;
  missingRecommendedPacks: string[];
  warnings: string[];
  stripCount: number;
  elapsedMs: number;
  rect: SnipRect;
  anchor: Point2D;
  autoCopied: boolean;
}

const STEP_LABELS: Record<StepAction, string> = {
  single_click: 'Click',
  double_click: '2× Click',
  right_click: 'Chuột phải',
  key_press: 'Phím ấn',
  paste_next_code: 'Dán mã',
  pause_macro: 'Tạm dừng',
};

export default function App() {
  const isDesktop = isDesktopRuntime();
  const fabRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const codeListRef = useRef<HTMLDivElement>(null);
  const snipResultRef = useRef<HTMLDivElement>(null);
  const nextStepIdRef = useRef(1);
  const nextRippleIdRef = useRef(1);
  const snipRequestIdRef = useRef(0);
  const activeOcrRunIdRef = useRef<string | null>(null);
  const snapshotRef = useRef<OcrSnapshotData | null>(null);
  const playbackStatusRef = useRef<PlaybackStatus>('idle');
  const lastIgnoreRef = useRef<boolean | null>(null);
  const isDraggingRef = useRef(false);
  const activeRunIdRef = useRef(0);
  const runAbortRef = useRef<AbortController | null>(null);
  const historySaveTimerRef = useRef<number | null>(null);
  const pendingHistoryRef = useRef<MacroHistoryItem[] | null>(null);
  const queueSaveTimerRef = useRef<number | null>(null);
  const pendingQueueRef = useRef<CodeQueueState | null>(null);

  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [layout, setLayout] = useState<LayoutConfig>(DEFAULT_LAYOUT);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [elevationStatus, setElevationStatus] =
    useState<ElevationStatus | null>(null);
  const [codeQueue, setCodeQueue] = useState<CodeQueueState>({
    list1: [],
    list2: [],
    initialBatch: [],
  });
  const [lastCopiedCode, setLastCopiedCode] = useState<string | null>(null);

  const [steps, setSteps] = useState<EditableStep[]>([]);
  const [macroHistory, setMacroHistory] = useState<MacroHistoryItem[]>([]);
  const [activeHistoryId, setActiveHistoryId] = useState<string | null>(null);
  const [historyFilePath, setHistoryFilePath] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [playbackStatus, setPlaybackStatus] = useState<PlaybackStatus>('idle');
  const [playbackInfo, setPlaybackInfo] = useState<PlaybackInfo | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [ripples, setRipples] = useState<Ripple[]>([]);
  const [snapGuides, setSnapGuides] = useState<SnapGuideLines | null>(null);
  const [capturingKeysCount, setCapturingKeysCount] = useState(0);
  const [snipPhase, setSnipPhase] = useState<SnipPhase>('idle');
  const [isPreparingSnapshot, setIsPreparingSnapshot] = useState(false);
  const [capturingRect, setCapturingRect] = useState<SnipRect | null>(null);
  const [snipResult, setSnipResult] = useState<SnipResultState | null>(null);
  const [ocrProgress, setOcrProgress] = useState<OcrProgressEvent | null>(null);
  const [ocrSnapshotUrl, setOcrSnapshotUrl] = useState<string | null>(null);
  const [fallbackPins, setFallbackPins] = useState<PinItem[]>([]);
  const [installingOcrPack, setInstallingOcrPack] = useState<string | null>(null);
  const wasMinimizedBeforeSnipRef = useRef(false);

  playbackStatusRef.current = playbackStatus;

  const isRunning = playbackStatus === 'running';
  const isPaused = playbackStatus === 'paused';
  const isBusy = isRunning || isPaused;
  const isCapturingKey = capturingKeysCount > 0;
  const isSnipping = isPreparingSnapshot || snipPhase !== 'idle';
  const isInteractiveSnip =
    snipPhase === 'selecting' ||
    snipPhase === 'adjusting' ||
    snipPhase === 'annotating';
  const isCapturingSnip = snipPhase === 'capturing';

  const hotkeyConflicts = useMemo(
    () => detectHotkeyMacroConflicts(settings.hotkeys, steps),
    [settings.hotkeys, steps],
  );

  const flushPendingSaves = useCallback(() => {
    if (historySaveTimerRef.current !== null) {
      window.clearTimeout(historySaveTimerRef.current);
      historySaveTimerRef.current = null;
    }
    if (pendingHistoryRef.current) {
      const batch = pendingHistoryRef.current;
      pendingHistoryRef.current = null;
      void saveMacroHistory(batch);
    }
    if (queueSaveTimerRef.current !== null) {
      window.clearTimeout(queueSaveTimerRef.current);
      queueSaveTimerRef.current = null;
    }
    if (pendingQueueRef.current) {
      const q = pendingQueueRef.current;
      pendingQueueRef.current = null;
      void saveCodeQueueState(q);
    }
  }, []);

  const scheduleSaveHistory = useCallback((items: MacroHistoryItem[]) => {
    pendingHistoryRef.current = items;
    if (historySaveTimerRef.current !== null) {
      window.clearTimeout(historySaveTimerRef.current);
    }
    historySaveTimerRef.current = window.setTimeout(() => {
      historySaveTimerRef.current = null;
      const batch = pendingHistoryRef.current;
      pendingHistoryRef.current = null;
      if (batch) void saveMacroHistory(batch);
    }, 250);
  }, []);

  const scheduleSaveQueue = useCallback((queue: CodeQueueState) => {
    pendingQueueRef.current = queue;
    if (queueSaveTimerRef.current !== null) {
      window.clearTimeout(queueSaveTimerRef.current);
    }
    queueSaveTimerRef.current = window.setTimeout(() => {
      queueSaveTimerRef.current = null;
      const q = pendingQueueRef.current;
      pendingQueueRef.current = null;
      if (q) void saveCodeQueueState(q);
    }, 150);
  }, []);

  useEffect(() => {
    const onUnload = () => flushPendingSaves();
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      flushPendingSaves();
    };
  }, [flushPendingSaves]);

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

  const updateLayout = useCallback(
    (updater: (prev: LayoutConfig) => LayoutConfig) => {
      setLayout((prev) => {
        const next = updater(prev);
        void saveLayoutConfig(next);
        return next;
      });
    },
    [],
  );

  const handleCapturingKeyChange = useCallback((capturing: boolean) => {
    setCapturingKeysCount((prev) =>
      Math.max(0, prev + (capturing ? 1 : -1)),
    );
  }, []);

  // Load persisted settings, layout, queue, and elevation status on startup
  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const [
          loadedSettings,
          loadedLayout,
          loadedQueue,
          elevation,
          loadedHistory,
          histPath,
        ] = await Promise.all([
          loadAppSettings(),
          loadLayoutConfig(),
          loadCodeQueueState(),
          getElevationStatus(),
          loadMacroHistory(),
          getMacroHistoryPath(),
        ]);
        if (!mounted) return;
        setSettings(loadedSettings);
        setLayout(loadedLayout);
        setCodeQueue(loadedQueue);
        setElevationStatus(elevation);
        setMacroHistory(loadedHistory);
        setHistoryFilePath(histPath);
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

  // Subscribe to playback & live queue events (filtered by monotonic runId)
  useEffect(() => {
    let disposed = false;
    let cleanup: (() => void) | undefined;

    const setup = async () => {
      try {
        const unlisten = await subscribePlaybackEvents({
          onStep: (info) => {
            if (
              info.runId &&
              activeRunIdRef.current !== 0 &&
              info.runId < activeRunIdRef.current
            ) {
              return;
            }
            if (info.runId) activeRunIdRef.current = info.runId;
            setPlaybackInfo(info);
          },
          onState: (event) => {
            if (
              event.runId &&
              activeRunIdRef.current !== 0 &&
              event.runId < activeRunIdRef.current
            ) {
              return;
            }
            if (event.runId) activeRunIdRef.current = event.runId;
            setPlaybackStatus(event.status);
          },
          onQueueUpdate: (update) => {
            setCodeQueue({
              list1: update.list1,
              list2: update.list2,
              initialBatch: update.initialBatch,
            });
            if (update.activeCode) {
              setLastCopiedCode(update.activeCode);
            }
          },
          onDone: (event) => {
            if (
              event.runId &&
              activeRunIdRef.current !== 0 &&
              event.runId < activeRunIdRef.current
            ) {
              return;
            }
            runAbortRef.current?.abort();
            runAbortRef.current = null;
            setPlaybackStatus('idle');
            setPlaybackInfo(null);
          },
          onError: (event) => {
            if (
              event.runId &&
              activeRunIdRef.current !== 0 &&
              event.runId < activeRunIdRef.current
            ) {
              return;
            }
            setErrorMessage(event.message);
          },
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

  // Multi-region hit-testing:
  // - RECORDING: full overlay capture
  // - RUNNING: keep ONLY FloatingControls interactive (so Pause / Emergency Stop remain clickable by mouse!)
  // - IDLE & PAUSED: all visible panels/lists/controls interactive
  useEffect(() => {
    if (!isDesktop) return undefined;

    let cancelled = false;

    const updateClickThrough = async (ignore: boolean, force = false) => {
      if (!force && lastIgnoreRef.current === ignore) return;
      lastIgnoreRef.current = ignore;
      try {
        await setClickThrough(ignore);
      } catch {
        // Ignore transient window state errors
      }
    };

    if (isRecording) {
      void updateClickThrough(false, true);
      return () => {
        cancelled = true;
      };
    }

    if (isInteractiveSnip) {
      lastIgnoreRef.current = false;
      void beginTextSnip();
      return () => {
        cancelled = true;
        lastIgnoreRef.current = null;
      };
    }

    const syncHoverHitTest = async () => {
      if (cancelled) return;
      if (isDraggingRef.current) {
        await updateClickThrough(false);
        return;
      }

      if (isCapturingSnip) {
        const banner = document.querySelector<HTMLElement>(
          '[data-testid="ocr-progress-banner"] button',
        );
        if (!banner) {
          await updateClickThrough(true);
          return;
        }
        try {
          const cursor = await getCursorViewportPos();
          if (cancelled) return;
          const r = banner.getBoundingClientRect();
          const hit =
            cursor.x >= r.left - 8 &&
            cursor.x <= r.right + 8 &&
            cursor.y >= r.top - 8 &&
            cursor.y <= r.bottom + 8;
          await updateClickThrough(!hit);
        } catch {
          // Ignore transient cursor query errors
        }
        return;
      }

      const keyMenuEl = document.querySelector<HTMLDivElement>(
        '[data-key-combo-menu="true"]',
      );
      const wordLayerEl = document.querySelector<HTMLDivElement>(
        '[data-testid="word-selection-layer"]',
      );
      const pinEls = Array.from(
        document.querySelectorAll<HTMLDivElement>('[data-pin-card="true"]'),
      );

      const targets = (
        isRunning
          ? [fabRef.current]
          : layout.ghostMode
            ? [fabRef.current, snipResultRef.current, wordLayerEl, keyMenuEl, ...pinEls]
            : [
                fabRef.current,
                panelRef.current,
                codeListRef.current,
                snipResultRef.current,
                wordLayerEl,
                keyMenuEl,
                ...pinEls,
              ]
      ).filter((el): el is HTMLDivElement => el !== null);

      if (targets.length === 0) {
        await updateClickThrough(true);
        return;
      }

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
        return isInsideAnyWidget;
      } catch {
        // Ignore transient cursor query errors
        return false;
      }
    };

    // Adaptive polling: 35ms while hovering/active/dragging, 110ms when idle outside widgets, paused when hidden.
    let timeoutId: number | null = null;
    const scheduleNext = async () => {
      if (cancelled) return;
      if (document.hidden) {
        timeoutId = window.setTimeout(() => void scheduleNext(), 250);
        return;
      }
      const hovered = await syncHoverHitTest();
      if (cancelled) return;
      const nextDelay =
        hovered || isDraggingRef.current || isCapturingSnip
          ? 35
          : 110;
      timeoutId = window.setTimeout(() => void scheduleNext(), nextDelay);
    };

    void scheduleNext();

    return () => {
      cancelled = true;
      if (timeoutId !== null) window.clearTimeout(timeoutId);
    };
  }, [
    isDesktop,
    isRecording,
    isRunning,
    isPaused,
    isCapturingKey,
    isInteractiveSnip,
    isCapturingSnip,
    snipResult,
    fallbackPins.length,
    layout.ghostMode,
    layout.panelOpen,
    layout.codeListOpen,
    settings.runMode,
  ]);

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
        if (
          hasPasteStep &&
          codeQueue.list1.length === 0 &&
          codeQueue.list2.length === 0
        ) {
          setErrorMessage('Chế độ Dán mã cần ít nhất 1 mã trong List 1.');
          return;
        }
      }

      runAbortRef.current?.abort();
      const controller = new AbortController();
      runAbortRef.current = controller;

      flushPendingSaves();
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
        if (!started || controller.signal.aborted) {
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
      flushPendingSaves,
    ],
  );

  const handlePauseOrResume = useCallback(async () => {
    try {
      if (playbackStatus === 'running') {
        await pausePlayback();
      } else if (playbackStatus === 'paused') {
        // Send any step/delay/queue edits made while paused!
        await resumePlayback(
          toExportSteps(steps),
          codeQueue,
          settings.repeatAfterCycle,
        );
      } else {
        await handleExecute(toExportSteps(steps));
      }
    } catch (err) {
      setErrorMessage(String(err));
    }
  }, [
    playbackStatus,
    handleExecute,
    steps,
    codeQueue,
    settings.repeatAfterCycle,
  ]);

  const handleStopPlayback = useCallback(async () => {
    runAbortRef.current?.abort();
    runAbortRef.current = null;
    activeRunIdRef.current += 1;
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
      updateLayout((prevLayout) => ({
        ...prevLayout,
        codeListOpen: nextMode === 'code_paste',
      }));
      return { ...prev, runMode: nextMode };
    });
  }, [isRecording, isBusy, updateSettings, updateLayout]);

  const handleManualPasteNext = useCallback(async () => {
    if (isRecording || isRunning) return;
    setErrorMessage(null);
    try {
      const pasteStep = steps.find((s) => s.action === 'paste_next_code');
      const updated = await pasteNextFromQueue(
        isDesktop,
        codeQueue,
        pasteStep?.pasteMode ?? 'ctrl_v_safe',
        pasteStep?.afterPasteKey ?? 'None',
      );
      setCodeQueue({
        list1: updated.list1,
        list2: updated.list2,
        initialBatch: updated.initialBatch,
      });
      if (updated.activeCode) {
        setLastCopiedCode(updated.activeCode);
      }
    } catch (err) {
      setErrorMessage(String(err));
    }
  }, [isRecording, isRunning, isDesktop, codeQueue, steps]);

  const handleStepBackOne = useCallback(async () => {
    if (isRecording || isRunning) return;
    setErrorMessage(null);
    try {
      const updated = await queueStepBackOne(codeQueue);
      setCodeQueue(updated);
    } catch (err) {
      setErrorMessage(String(err));
    }
  }, [isRecording, isRunning, codeQueue]);

  const handleResetFromSelected = useCallback(
    async (selectedIndex: number) => {
      if (isRecording || isRunning) return;
      setErrorMessage(null);
      try {
        const updated = await queueResetFromIndex(selectedIndex, codeQueue);
        setCodeQueue(updated);
      } catch (err) {
        setErrorMessage(String(err));
      }
    },
    [isRecording, isRunning, codeQueue],
  );

  const handleResetFullBatch = useCallback(async () => {
    if (isRecording || isRunning) return;
    setErrorMessage(null);
    try {
      const updated = await queueResetBatch(codeQueue);
      setCodeQueue(updated);
    } catch (err) {
      setErrorMessage(String(err));
    }
  }, [isRecording, isRunning, codeQueue]);

  const handleRelaunchAsAdmin = useCallback(async () => {
    setErrorMessage(null);
    try {
      await relaunchAsAdmin();
    } catch (err) {
      setErrorMessage(String(err));
    }
  }, []);

  const handleToggleGhostMode = useCallback(() => {
    updateLayout((prev) => ({
      ...prev,
      ghostMode: !prev.ghostMode,
    }));
  }, [updateLayout]);

  const handleToggleUiSize = useCallback(() => {
    updateLayout((prev) => ({
      ...prev,
      uiSize: prev.uiSize === 'minimal' ? 'standard' : 'minimal',
    }));
  }, [updateLayout]);

  const releaseOcrSnapshot = useCallback(() => {
    if (snapshotRef.current) {
      snapshotRef.current.revoke();
      snapshotRef.current = null;
    }
    setOcrSnapshotUrl(null);
    void clearOcrSnapshot();
  }, []);

  const restoreMinimizedIfNeeded = useCallback(() => {
    if (wasMinimizedBeforeSnipRef.current) {
      wasMinimizedBeforeSnipRef.current = false;
      void minimizeMainWindow();
    }
  }, []);

  const handleCloseSnipResult = useCallback(() => {
    setSnipResult(null);
    releaseOcrSnapshot();
    restoreMinimizedIfNeeded();
  }, [releaseOcrSnapshot, restoreMinimizedIfNeeded]);

  const handleCancelTextSnip = useCallback(() => {
    snipRequestIdRef.current += 1;
    const activeRun = activeOcrRunIdRef.current;
    activeOcrRunIdRef.current = null;
    if (activeRun) {
      void cancelOcrRun(activeRun);
    }
    setIsPreparingSnapshot(false);
    setOcrProgress(null);
    setSnipPhase('idle');
    setCapturingRect(null);
    releaseOcrSnapshot();
    restoreMinimizedIfNeeded();
  }, [releaseOcrSnapshot, restoreMinimizedIfNeeded]);

  const waitForCleanOverlayFrame = useCallback(() => {
    return new Promise<void>((resolve) => {
      if (document.hidden) {
        window.setTimeout(resolve, 10);
        return;
      }
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const fallback = window.setTimeout(done, 140);
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          window.setTimeout(() => {
            window.clearTimeout(fallback);
            done();
          }, 35);
        });
      });
    });
  }, []);

  const handleStartTextSnip = useCallback(() => {
    if (isRecording || isRunning) return;
    if (
      snipPhase === 'selecting' ||
      snipPhase === 'adjusting' ||
      snipPhase === 'annotating'
    ) {
      handleCancelTextSnip();
      return;
    }
    if (snipPhase === 'capturing' || isPreparingSnapshot) return;
    const startSeq = ++snipRequestIdRef.current;
    setErrorMessage(null);
    setSnipResult(null);
    setCapturingRect(null);
    setOcrProgress(null);
    releaseOcrSnapshot();
    lastIgnoreRef.current = null;
    setIsPreparingSnapshot(true);

    void (async () => {
      // Wait for overlay widgets to disappear cleanly (100% transparent frame, NO Spotlight veil yet!)
      // Skips rAF immediately when window is minimized (`document.hidden`) so global hotkey never hangs.
      await waitForCleanOverlayFrame();
      if (snipRequestIdRef.current !== startSeq) return;
      try {
        const snap = await beginOcrSnapshot();
        if (snipRequestIdRef.current !== startSeq) {
          snap.revoke();
          void clearOcrSnapshot();
          return;
        }
        wasMinimizedBeforeSnipRef.current = Boolean(snap.meta.wasMinimized);
        snapshotRef.current = snap;
        setOcrSnapshotUrl(snap.imageUrl);
      } catch {
        // Proceed smoothly even if live snapshot isn't available; OCR falls back to live capture
      } finally {
        if (snipRequestIdRef.current === startSeq) {
          await beginTextSnip();
          if (snipRequestIdRef.current === startSeq) {
            setIsPreparingSnapshot(false);
            setSnipPhase('selecting');
          }
        }
      }
    })();
  }, [
    isRecording,
    isRunning,
    snipPhase,
    isPreparingSnapshot,
    handleCancelTextSnip,
    releaseOcrSnapshot,
    waitForCleanOverlayFrame,
  ]);

  const handleSnipRegionSelected = useCallback(
    async (rect: SnipRect) => {
      const requestId = ++snipRequestIdRef.current;
      const runId = `ocr_${requestId}_${Date.now()}`;
      activeOcrRunIdRef.current = runId;
      setCapturingRect(rect);
      setOcrProgress({
        runId,
        phase: 'capturing',
        currentStrip: 0,
        totalStrips: 0,
        percent: 5,
        message: 'Đang chuẩn bị cắt vùng ảnh trên RAM...',
      });
      setSnipPhase('capturing');

      const hasSnap = snapshotRef.current !== null;
      if (!hasSnap) {
        await waitForCleanOverlayFrame();
      }

      if (snipRequestIdRef.current !== requestId) return;

      try {
        const result = await captureScreenText(
          rect.x,
          rect.y,
          rect.width,
          rect.height,
          'auto',
          runId,
          hasSnap,
        );
        if (
          snipRequestIdRef.current !== requestId ||
          activeOcrRunIdRef.current !== runId
        ) {
          return;
        }

        let autoCopied = false;
        if (result.text.trim().length > 0) {
          try {
            await copyTextToClipboard(result.text);
            autoCopied = true;
          } catch {
            // Clipboard write failure shouldn't block showing OCR result
          }
        }

        setSnipResult({
          text: result.text,
          language: result.language,
          availableLanguages: result.availableLanguages ?? [],
          words: result.words ?? [],
          engineStatus: result.engineStatus ?? 'ok',
          missingRecommendedPacks: result.missingRecommendedPacks ?? [],
          warnings: result.warnings ?? [],
          stripCount: result.stripCount ?? 1,
          elapsedMs: result.elapsedMs ?? 0,
          rect,
          anchor: {
            x: rect.x,
            y: rect.y + rect.height + 12,
          },
          autoCopied,
        });
      } catch (err) {
        const msg = String(err);
        if (
          snipRequestIdRef.current === requestId &&
          !msg.includes('CANCELLED')
        ) {
          setErrorMessage(msg);
        }
      } finally {
        if (snipRequestIdRef.current === requestId) {
          activeOcrRunIdRef.current = null;
          setOcrProgress(null);
          setSnipPhase('idle');
          setCapturingRect(null);
        }
      }
    },
    [waitForCleanOverlayFrame],
  );

  const handleCreatePin = useCallback(
    async (payload: {
      imageDataUrl: string | null;
      pngBytes?: Uint8Array | null;
      text: string;
      width: number;
      height: number;
      x: number;
      y: number;
      initialView: 'image' | 'text';
    }) => {
      try {
        const created = await createPinItem({
          ...payload,
          alwaysOnTop: true,
        });
        if (!created.nativeWindow) {
          setFallbackPins((prev) => [...prev, created]);
        } else if (payload.imageDataUrl?.startsWith('blob:')) {
          URL.revokeObjectURL(payload.imageDataUrl);
        }
        // Close snipping selection after pinning an image directly from overlay
        if (snipPhase !== 'idle') {
          snipRequestIdRef.current += 1;
          setSnipPhase('idle');
          setCapturingRect(null);
          if (!snipResult) {
            releaseOcrSnapshot();
            if (created.nativeWindow) {
              restoreMinimizedIfNeeded();
            }
          }
        }
      } catch (err) {
        if (payload.imageDataUrl?.startsWith('blob:')) {
          URL.revokeObjectURL(payload.imageDataUrl);
        }
        setErrorMessage(String(err));
      }
    },
    [snipPhase, snipResult, releaseOcrSnapshot, restoreMinimizedIfNeeded],
  );

  const handleCloseFallbackPin = useCallback((id: string) => {
    setFallbackPins((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.imageDataUrl?.startsWith('blob:')) {
        URL.revokeObjectURL(target.imageDataUrl);
      }
      return prev.filter((p) => p.id !== id);
    });
    void closePinItem(id);
  }, []);

  // Subscribe to OCR incremental progress events (filtered strictly by active runId)
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void subscribeOcrProgress((event) => {
      if (disposed) return;
      if (!activeOcrRunIdRef.current || event.runId !== activeOcrRunIdRef.current) {
        return;
      }
      setOcrProgress(event);
    }).then((fn) => {
      if (disposed) {
        fn();
        return;
      }
      unlisten = fn;
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);

  // Cleanup RAM snapshot if App unmounts
  useEffect(() => {
    return () => {
      if (snapshotRef.current) {
        snapshotRef.current.revoke();
        snapshotRef.current = null;
      }
    };
  }, []);

  const handleInstallOcrPack = useCallback(
    async (languageTag: string) => {
      if (installingOcrPack) return;
      setInstallingOcrPack(languageTag);
      setErrorMessage(null);
      try {
        await installWindowsOcrPack(languageTag);
        if (snipResult) {
          await handleSnipRegionSelected(snipResult.rect);
        }
      } catch (err) {
        setErrorMessage(String(err));
      } finally {
        setInstallingOcrPack(null);
      }
    },
    [installingOcrPack, snipResult, handleSnipRegionSelected],
  );

  // Keep latest handlers for global shortcuts
  const shortcutHandlersRef = useRef({
    playPause: () => {},
    emergencyStop: () => {},
    toggleRecord: () => {},
    toggleMode: () => {},
    pasteNext: () => {},
    toggleGhost: () => {},
    snipText: () => {},
  });

  useEffect(() => {
    shortcutHandlersRef.current = {
      playPause: () => void handlePauseOrResume(),
      emergencyStop: () => {
        if (isSnipping) handleCancelTextSnip();
        if (isRecording) void handleStopRecording();
        if (isBusy) void handleStopPlayback();
      },
      toggleRecord: () => handleToggleRecord(),
      toggleMode: () => handleToggleMode(),
      pasteNext: () => void handleManualPasteNext(),
      toggleGhost: () => handleToggleGhostMode(),
      snipText: () => handleStartTextSnip(),
    };
  }, [
    handlePauseOrResume,
    handleStopRecording,
    handleStopPlayback,
    handleToggleRecord,
    handleToggleMode,
    handleManualPasteNext,
    handleToggleGhostMode,
    handleStartTextSnip,
    handleCancelTextSnip,
    isRecording,
    isBusy,
    isSnipping,
  ]);

  // Register custom global shortcuts; temporarily disable playPause while RUNNING
  // (infinite-loop prevention) and pause all shortcuts while user is capturing a key chip.
  useEffect(() => {
    if (!settingsLoaded) return undefined;

    const { hotkeys } = settings;

    if (!isDesktop) {
      const handleKeyDown = (event: KeyboardEvent) => {
        if (isCapturingKey) return;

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
        } else if (
          !isRunning &&
          matchesAccelerator(event, hotkeys.playPause)
        ) {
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
        } else if (matchesAccelerator(event, hotkeys.toggleGhost)) {
          event.preventDefault();
          shortcutHandlersRef.current.toggleGhost();
        } else if (matchesAccelerator(event, hotkeys.snipText)) {
          event.preventDefault();
          shortcutHandlersRef.current.snipText();
        }
      };

      window.addEventListener('keydown', handleKeyDown);
      return () => {
        window.removeEventListener('keydown', handleKeyDown);
      };
    }

    if (isCapturingKey) {
      return undefined;
    }

    let disposed = false;
    const unregisters: (() => Promise<void>)[] = [];

    const bindAll = async () => {
      const pairs: [string, () => void][] = [
        [
          hotkeys.emergencyStop,
          () => shortcutHandlersRef.current.emergencyStop(),
        ],
        [
          hotkeys.toggleGhost,
          () => shortcutHandlersRef.current.toggleGhost(),
        ],
      ];

      // Suspend playPause global shortcut while RUNNING to prevent self-triggering loops
      if (!isRunning) {
        pairs.push([
          hotkeys.playPause,
          () => shortcutHandlersRef.current.playPause(),
        ]);
        pairs.push([
          hotkeys.toggleRecord,
          () => shortcutHandlersRef.current.toggleRecord(),
        ]);
        pairs.push([
          hotkeys.toggleMode,
          () => shortcutHandlersRef.current.toggleMode(),
        ]);
        pairs.push([
          hotkeys.pasteNext,
          () => shortcutHandlersRef.current.pasteNext(),
        ]);
        pairs.push([
          hotkeys.snipText,
          () => shortcutHandlersRef.current.snipText(),
        ]);
      }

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
  }, [isDesktop, settingsLoaded, settings.hotkeys, isRunning, isCapturingKey]);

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
            keyCombo: recorded.keyCombo || 'Enter',
            pasteMode: recorded.pasteMode || 'ctrl_v_safe',
            afterPasteKey: recorded.afterPasteKey ?? 'Enter',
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
            keyCombo: item.keyCombo || 'Enter',
            pasteMode: item.pasteMode || 'ctrl_v_safe',
            afterPasteKey: item.afterPasteKey ?? 'Enter',
          })),
        );
      }
    } catch (err) {
      setErrorMessage(String(err));
    }
  };

  const createEditableStep = (action: StepAction): EditableStep => ({
    id: nextStepIdRef.current++,
    name: STEP_LABELS[action],
    action,
    x: 0,
    y: 0,
    delay: action === 'single_click' || action === 'double_click' || action === 'right_click' ? 500 : 300,
    press_duration: 60,
    keyCombo: 'Enter',
    pasteMode: 'ctrl_v_safe',
    afterPasteKey: 'Enter',
  });

  const handleInsertStep = (action: StepAction, atIndex?: number) => {
    if (isRecording || isRunning) return;
    setSteps((prev) => {
      const nextStep = createEditableStep(action);
      if (
        atIndex === undefined ||
        atIndex < 0 ||
        atIndex >= prev.length
      ) {
        return [...prev, nextStep];
      }
      const copy = [...prev];
      copy.splice(atIndex, 0, nextStep);
      return copy;
    });
  };

  const handleDuplicateStep = (id: number) => {
    if (isRecording || isRunning) return;
    setSteps((prev) => {
      const index = prev.findIndex((s) => s.id === id);
      if (index === -1) return prev;
      const src = prev[index];
      const clone: EditableStep = {
        ...src,
        id: nextStepIdRef.current++,
      };
      const copy = [...prev];
      copy.splice(index + 1, 0, clone);
      return copy;
    });
  };

  const handleReorderStep = (fromIndex: number, toIndex: number) => {
    if (isRecording || isRunning) return;
    setSteps((prev) => {
      if (
        fromIndex < 0 ||
        fromIndex >= prev.length ||
        toIndex < 0 ||
        toIndex >= prev.length ||
        fromIndex === toIndex
      ) {
        return prev;
      }
      const copy = [...prev];
      const [moved] = copy.splice(fromIndex, 1);
      copy.splice(toIndex, 0, moved);
      return copy;
    });
  };

  const handleUpdateStep = (
    id: number,
    patch: Partial<
      Pick<
        EditableStep,
        'action' | 'x' | 'y' | 'delay' | 'keyCombo' | 'pasteMode' | 'afterPasteKey'
      >
    >,
  ) => {
    setSteps((prev) =>
      prev.map((step) => (step.id === id ? { ...step, ...patch } : step)),
    );
  };

  const handleRemoveStep = (id: number) => {
    setSteps((prev) => prev.filter((step) => step.id !== id));
  };

  const handleClearAll = () => {
    setSteps([]);
  };

  // Auto-save step changes into the active history entry whenever steps update
  useEffect(() => {
    if (!activeHistoryId) return;
    const exported = toExportSteps(steps);
    setMacroHistory((prev) => {
      const target = prev.find((item) => item.id === activeHistoryId);
      if (!target) return prev;
      if (JSON.stringify(target.steps) === JSON.stringify(exported)) {
        return prev;
      }
      const next = prev.map((item) =>
        item.id === activeHistoryId
          ? { ...item, steps: exported, updatedAt: Date.now() }
          : item,
      );
      scheduleSaveHistory(next);
      return next;
    });
  }, [steps, activeHistoryId, scheduleSaveHistory]);

  const handleCreateHistory = useCallback(
    (rawName: string) => {
      const id = `hist_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const name = rawName.trim() || `Lịch sử ${macroHistory.length + 1}`;
      const preserveCurrentSteps = activeHistoryId === null && steps.length > 0;
      const initialSteps = preserveCurrentSteps ? toExportSteps(steps) : [];
      const initialHotkeys: HotkeyBindings = preserveCurrentSteps
        ? { ...settings.hotkeys }
        : { ...DEFAULT_SETTINGS.hotkeys };
      const newItem: MacroHistoryItem = {
        id,
        name,
        steps: initialSteps,
        hotkeys: initialHotkeys,
        updatedAt: Date.now(),
      };
      setMacroHistory((prev) => {
        const next = [newItem, ...prev];
        void saveMacroHistory(next);
        return next;
      });
      setActiveHistoryId(id);
      if (!preserveCurrentSteps) {
        setSteps([]);
        updateSettings((prev) => ({ ...prev, hotkeys: initialHotkeys }));
      }
    },
    [macroHistory.length, activeHistoryId, steps, settings.hotkeys, updateSettings],
  );

  const handleSelectHistory = useCallback(
    (id: string) => {
      const found = macroHistory.find((item) => item.id === id);
      if (!found) return;
      setActiveHistoryId(id);
      setSteps(
        found.steps.map((item, idx) => ({
          id: nextStepIdRef.current++,
          name: item.name || `Step ${idx + 1}`,
          action: (item.action as StepAction) || 'single_click',
          x: item.x,
          y: item.y,
          delay: item.delay ?? 500,
          press_duration: item.press_duration ?? 60,
          keyCombo: item.keyCombo || 'Enter',
          pasteMode: item.pasteMode || 'ctrl_v_safe',
          afterPasteKey: item.afterPasteKey ?? 'Enter',
        })),
      );
      const historyHotkeys: HotkeyBindings = {
        ...DEFAULT_SETTINGS.hotkeys,
        ...(found.hotkeys ?? {}),
      };
      updateSettings((prev) => ({ ...prev, hotkeys: historyHotkeys }));
    },
    [macroHistory, updateSettings],
  );

  const handleHotkeysChange = useCallback(
    (nextHotkeys: HotkeyBindings) => {
      updateSettings((prev) => ({ ...prev, hotkeys: nextHotkeys }));
      if (!activeHistoryId) return;
      setMacroHistory((prev) => {
        const next = prev.map((item) =>
          item.id === activeHistoryId
            ? { ...item, hotkeys: { ...nextHotkeys }, updatedAt: Date.now() }
            : item,
        );
        void saveMacroHistory(next);
        return next;
      });
    },
    [activeHistoryId, updateSettings],
  );

  const handleRenameHistory = useCallback((id: string, nextName: string) => {
    const trimmed = nextName.trim();
    if (!trimmed) return;
    setMacroHistory((prev) => {
      const next = prev.map((item) =>
        item.id === id
          ? { ...item, name: trimmed, updatedAt: Date.now() }
          : item,
      );
      void saveMacroHistory(next);
      return next;
    });
  }, []);

  const handleReorderHistory = useCallback(
    (fromIndex: number, toIndex: number) => {
      setMacroHistory((prev) => {
        if (
          fromIndex < 0 ||
          fromIndex >= prev.length ||
          toIndex < 0 ||
          toIndex >= prev.length ||
          fromIndex === toIndex
        ) {
          return prev;
        }
        const next = [...prev];
        const [moved] = next.splice(fromIndex, 1);
        next.splice(toIndex, 0, moved);
        void saveMacroHistory(next);
        return next;
      });
    },
    [],
  );

  const handleImportHistoryItems = useCallback(
    (imported: MacroHistoryItem[]) => {
      if (imported.length === 0) return;
      setMacroHistory((prev) => {
        const existingIds = new Set(prev.map((item) => item.id));
        const normalizedImported = imported.map((item, idx) => {
          const nextId = existingIds.has(item.id)
            ? `hist_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`
            : item.id;
          existingIds.add(nextId);
          return {
            ...item,
            id: nextId,
            updatedAt: Date.now(),
          };
        });
        const next = [...normalizedImported, ...prev];
        void saveMacroHistory(next);
        return next;
      });
    },
    [],
  );

  const handleExportHistoryAll = useCallback(async () => {
    setErrorMessage(null);
    try {
      await exportMacroHistory(macroHistory, 'macro_history.json');
    } catch (err) {
      setErrorMessage(String(err));
    }
  }, [macroHistory]);

  const handleExportHistoryOne = useCallback(
    async (id: string) => {
      const target = macroHistory.find((item) => item.id === id);
      if (!target) return;
      setErrorMessage(null);
      try {
        const safeName =
          target.name
            .replace(/[\\/:*?"<>|]+/g, '_')
            .replace(/\s+/g, '_')
            .slice(0, 48) || 'macro_history';
        await exportMacroHistory([target], `${safeName}.json`);
      } catch (err) {
        setErrorMessage(String(err));
      }
    },
    [macroHistory],
  );

  const handleImportHistoryJson = useCallback(async () => {
    setErrorMessage(null);
    try {
      const imported = await importMacroHistory();
      if (!imported || imported.length === 0) return;
      handleImportHistoryItems(imported);
    } catch (err) {
      setErrorMessage(String(err));
    }
  }, [handleImportHistoryItems]);

  const handleDeleteHistory = useCallback((id: string) => {
    setMacroHistory((prev) => {
      const next = prev.filter((item) => item.id !== id);
      void saveMacroHistory(next);
      return next;
    });
    setActiveHistoryId((prevId) => (prevId === id ? null : prevId));
  }, []);

  const syncCodeQueue = (nextQueue: CodeQueueState) => {
    setCodeQueue(nextQueue);
    scheduleSaveQueue(nextQueue);
  };

  const handleAppendCodesToList1 = useCallback(
    (codes: string[], dedupe = false) => {
      if (codes.length === 0) return;
      wasMinimizedBeforeSnipRef.current = false;
      if (playbackStatusRef.current === 'running') {
        setErrorMessage('Hãy Tạm dừng hoặc Dừng macro trước khi thêm mã vào List 1.');
        return;
      }
      setCodeQueue((prev) => {
        const additions = dedupe
          ? codes.filter((c, i) => !prev.list1.includes(c) && codes.indexOf(c) === i)
          : codes;
        if (additions.length === 0) return prev;
        const nextList1 = [...prev.list1, ...additions];
        const nextQueue: CodeQueueState = {
          list1: nextList1,
          list2: prev.list2,
          initialBatch: prev.list2.length === 0 ? [...nextList1] : prev.initialBatch,
        };
        scheduleSaveQueue(nextQueue);
        return nextQueue;
      });
      updateLayout((prev) => ({ ...prev, codeListOpen: true }));
    },
    [updateLayout, scheduleSaveQueue],
  );

  // Listen for codes sent from standalone native Pin windows
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    void subscribePinAppendCodes((codes) => {
      if (disposed) return;
      handleAppendCodesToList1(codes, false);
    }).then((fn) => {
      if (disposed) {
        fn();
        return;
      }
      unlisten = fn;
    });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [handleAppendCodesToList1]);

  const handleToggleButtonVisibility = (id: ToolbarButtonId) => {
    updateLayout((prev) => {
      const isCurrentlyHidden = prev.hiddenButtons.includes(id);
      const nextHidden = isCurrentlyHidden
        ? prev.hiddenButtons.filter((btn) => btn !== id)
        : [...prev.hiddenButtons, id];
      return { ...prev, hiddenButtons: nextHidden };
    });
  };

  return (
    <div
      className={
        isDesktop ? 'overlay-root' : 'overlay-root overlay-root--web'
      }
      onClick={handleOverlayClick}
    >
      {/* Magnetic Snap Guide Lines */}
      {snapGuides?.verticalX !== null && snapGuides?.verticalX !== undefined && (
        <div
          className="snap-guide-v"
          style={{ left: `${snapGuides.verticalX}px` }}
        />
      )}
      {snapGuides?.horizontalY !== null &&
        snapGuides?.horizontalY !== undefined && (
          <div
            className="snap-guide-h"
            style={{ top: `${snapGuides.horizontalY}px` }}
          />
        )}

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

      {!isPreparingSnapshot && snipPhase !== 'idle' && (
        <TextSnipOverlay
          phase={snipPhase}
          snapshotUrl={ocrSnapshotUrl}
          capturingRect={capturingRect}
          progress={ocrProgress}
          hotkeyLabel={settings.hotkeys.snipText}
          onPhaseChange={(next) => setSnipPhase(next)}
          onRegionOcr={(rect) => void handleSnipRegionSelected(rect)}
          onCopyImage={copyImageBytes}
          onPinImage={(payload) =>
            handleCreatePin({
              imageDataUrl: payload.imageDataUrl,
              pngBytes: payload.pngBytes,
              text: '',
              width: payload.width,
              height: payload.height,
              x: payload.x,
              y: payload.y,
              initialView: 'image',
            })
          }
          onCancel={handleCancelTextSnip}
        />
      )}

      {snipPhase === 'idle' && snipResult && (
        <TextSnipResultCard
          ref={snipResultRef}
          initialText={snipResult.text}
          availableLanguages={snipResult.availableLanguages}
          words={snipResult.words}
          rect={snipResult.rect}
          snapshotUrl={ocrSnapshotUrl}
          engineStatus={snipResult.engineStatus}
          missingRecommendedPacks={snipResult.missingRecommendedPacks}
          warnings={snipResult.warnings}
          stripCount={snipResult.stripCount}
          elapsedMs={snipResult.elapsedMs}
          anchor={snipResult.anchor}
          autoCopied={snipResult.autoCopied}
          isPlaybackRunning={isRunning}
          onCopy={copyTextToClipboard}
          onAppendCodesToList1={handleAppendCodesToList1}
          onInstallOcrPack={isDesktop ? handleInstallOcrPack : undefined}
          installingOcrPack={installingOcrPack}
          onPinResult={handleCreatePin}
          onSnipAgain={handleStartTextSnip}
          onDraggingChange={handleDraggingChange}
          onClose={handleCloseSnipResult}
        />
      )}

      {/* Fallback in-overlay Pinned cards (Web Preview & Wayland fallback) */}
      {!isSnipping &&
        fallbackPins.map((pin) => (
          <PinnedCard
            key={pin.id}
            item={pin}
            standalone={false}
            onToggleAlwaysOnTop={(id, next) => void updatePinAlwaysOnTop(id, next)}
            onCopyText={copyTextToClipboard}
            onCopyImage={async (imgUrl) => {
              const { width, height, rgba } = await imageUrlToRgba(imgUrl);
              await copyImageBytes(width, height, rgba);
            }}
            onAppendCodesToList1={(codes) => handleAppendCodesToList1(codes, false)}
            onClose={handleCloseFallbackPin}
            onDraggingChange={handleDraggingChange}
          />
        ))}

      {/* ═══════ FLOATING CONTROLS (FAB / TOOLBAR) ═══════ */}
      {!isSnipping && (
        <FloatingControls
          ref={fabRef}
          pos={layout.fabPos}
          peerRefs={[panelRef, codeListRef]}
          snapEnabled={layout.snapEnabled}
          uiSize={layout.uiSize}
          ghostMode={layout.ghostMode}
          compact={layout.fabCompact}
          orientation={layout.fabOrientation}
          toolbarOrder={layout.toolbarOrder}
          hiddenButtons={layout.hiddenButtons}
          runMode={settings.runMode}
          isRecording={isRecording}
          isSnipping={isSnipping}
          playbackStatus={playbackStatus}
          hasSteps={steps.length > 0}
          panelOpen={layout.panelOpen}
          listOpen={layout.codeListOpen}
          list1Count={codeQueue.list1.length}
          hasBatchCodes={
            codeQueue.list1.length > 0 ||
            codeQueue.list2.length > 0 ||
            codeQueue.initialBatch.length > 0
          }
          hotkeysSummary={{
            playPause: settings.hotkeys.playPause,
            toggleMode: settings.hotkeys.toggleMode,
            emergencyStop: settings.hotkeys.emergencyStop,
            toggleGhost: settings.hotkeys.toggleGhost,
            snipText: settings.hotkeys.snipText,
          }}
          onPositionChange={(fabPos: Point2D) =>
            updateLayout((prev) => ({ ...prev, fabPos }))
          }
          onDraggingChange={handleDraggingChange}
          onSnapGuidesChange={setSnapGuides}
          onToggleCompact={() =>
            updateLayout((prev) => ({
              ...prev,
              fabCompact: !prev.fabCompact,
            }))
          }
          onToggleOrientation={() =>
            updateLayout((prev) => ({
              ...prev,
              fabOrientation:
                prev.fabOrientation === 'horizontal' ? 'vertical' : 'horizontal',
            }))
          }
          onToggleSnap={(snapEnabled) =>
            updateLayout((prev) => ({ ...prev, snapEnabled }))
          }
          onToggleUiSize={handleToggleUiSize}
          onToggleGhostMode={handleToggleGhostMode}
          onToolbarOrderChange={(toolbarOrder) =>
            updateLayout((prev) => ({ ...prev, toolbarOrder }))
          }
          onToggleButtonVisibility={handleToggleButtonVisibility}
          onToggleMode={handleToggleMode}
          onTogglePanel={() =>
            updateLayout((prev) => ({ ...prev, panelOpen: !prev.panelOpen }))
          }
          onToggleList={() =>
            updateLayout((prev) => ({
              ...prev,
              codeListOpen: !prev.codeListOpen,
            }))
          }
          onToggleRecord={handleToggleRecord}
          onPlayOrPause={() => void handlePauseOrResume()}
          onStopPlayback={() => void handleStopPlayback()}
          onStartTextSnip={handleStartTextSnip}
          onQuickReset={() => void handleResetFullBatch()}
          onMinimizeWindow={isDesktop ? () => void minimizeMainWindow() : undefined}
        />
      )}

      {/* ═══════ FLOATING 12-DIGIT CODE LIST ═══════ */}
      {!isSnipping && layout.codeListOpen && (
        <FloatingCodeList
          ref={codeListRef}
          pos={layout.codeListPos}
          peerRefs={[fabRef, panelRef]}
          snapEnabled={layout.snapEnabled}
          uiSize={layout.uiSize}
          ghostMode={layout.ghostMode}
          list1={codeQueue.list1}
          list2={codeQueue.list2}
          initialBatch={codeQueue.initialBatch}
          repeatAfterCycle={settings.repeatAfterCycle}
          lastCopiedCode={lastCopiedCode}
          disabled={isRecording || isRunning}
          onPositionChange={(codeListPos: Point2D) =>
            updateLayout((prev) => ({ ...prev, codeListPos }))
          }
          onDraggingChange={handleDraggingChange}
          onSnapGuidesChange={setSnapGuides}
          onList1Change={(list1) =>
            syncCodeQueue({
              list1,
              list2: codeQueue.list2,
              initialBatch:
                codeQueue.list2.length === 0
                  ? [...list1]
                  : codeQueue.initialBatch,
            })
          }
          onStepBackOne={() => void handleStepBackOne()}
          onResetFromSelected={(idx) => void handleResetFromSelected(idx)}
          onResetFullBatch={() => void handleResetFullBatch()}
          onClearList1={() =>
            syncCodeQueue({
              list1: [],
              list2: codeQueue.list2,
              initialBatch:
                codeQueue.list2.length === 0 ? [] : codeQueue.initialBatch,
            })
          }
          onManualPasteNext={() => void handleManualPasteNext()}
          onToggleRepeat={(repeatAfterCycle) =>
            updateSettings((prev) => ({ ...prev, repeatAfterCycle }))
          }
          onClose={() =>
            updateLayout((prev) => ({ ...prev, codeListOpen: false }))
          }
        />
      )}

      {/* ═══════ MAIN MACRO & HOTKEY PANEL ═══════ */}
      {!isSnipping && layout.panelOpen && (
        <MacroPanel
          ref={panelRef}
          pos={layout.panelPos}
          collapsed={layout.panelCollapsed}
          snapEnabled={layout.snapEnabled}
          uiSize={layout.uiSize}
          ghostMode={layout.ghostMode}
          peerRefs={[fabRef, codeListRef]}
          steps={steps}
          runMode={settings.runMode}
          isRecording={isRecording}
          playbackStatus={playbackStatus}
          isWebPreview={!isDesktop}
          playbackInfo={playbackInfo}
          hotkeys={settings.hotkeys}
          conflicts={hotkeyConflicts}
          history={macroHistory}
          activeHistoryId={activeHistoryId}
          historyFilePath={historyFilePath}
          elevationStatus={elevationStatus}
          errorMessage={errorMessage}
          onDismissError={() => setErrorMessage(null)}
          onRelaunchAsAdmin={() => void handleRelaunchAsAdmin()}
          onCreateHistory={handleCreateHistory}
          onSelectHistory={handleSelectHistory}
          onRenameHistory={handleRenameHistory}
          onReorderHistory={handleReorderHistory}
          onExportHistoryAll={() => void handleExportHistoryAll()}
          onExportHistoryOne={(id) => void handleExportHistoryOne(id)}
          onImportHistoryJson={() => void handleImportHistoryJson()}
          onImportHistoryItems={handleImportHistoryItems}
          onDeleteHistory={handleDeleteHistory}
          onPositionChange={(panelPos: Point2D) =>
            updateLayout((prev) => ({ ...prev, panelPos }))
          }
          onToggleCollapsed={() =>
            updateLayout((prev) => ({
              ...prev,
              panelCollapsed: !prev.panelCollapsed,
            }))
          }
          onToggleSnap={(snapEnabled) =>
            updateLayout((prev) => ({ ...prev, snapEnabled }))
          }
          onToggleUiSize={handleToggleUiSize}
          onToggleGhostMode={handleToggleGhostMode}
          onSnapGuidesChange={setSnapGuides}
          onStartRecording={() => void handleStartRecording()}
          onStopRecording={() => void handleStopRecording()}
          onExecute={(exportSteps) => void handleExecute(exportSteps)}
          onPauseOrResume={() => void handlePauseOrResume()}
          onStopPlayback={() => void handleStopPlayback()}
          onSave={(exportSteps) => void handleSave(exportSteps)}
          onLoad={() => void handleLoad()}
          onInsertStep={handleInsertStep}
          onDuplicateStep={handleDuplicateStep}
          onReorderStep={handleReorderStep}
          onUpdateStep={handleUpdateStep}
          onRemoveStep={handleRemoveStep}
          onClearAll={handleClearAll}
          onHotkeysChange={handleHotkeysChange}
          onCapturingKeyChange={handleCapturingKeyChange}
          onDraggingChange={handleDraggingChange}
          onClosePanel={() =>
            updateLayout((prev) => ({ ...prev, panelOpen: false }))
          }
        />
      )}
    </div>
  );
}
