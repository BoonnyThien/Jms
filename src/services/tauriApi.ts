import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { writeText as writeClipboardText } from '@tauri-apps/plugin-clipboard-manager';
import {
  register as registerShortcut,
  unregister as unregisterShortcut,
} from '@tauri-apps/plugin-global-shortcut';
import type {
  AppSettings,
  CodeQueueState,
  CodeQueueUpdate,
  MacroStepPayload,
  PlaybackInfo,
  PlaybackStatus,
  RunMode,
  ViewportPoint,
} from '../types/macro';

export const DEFAULT_SETTINGS: AppSettings = {
  runMode: 'click',
  fabCompact: false,
  fabPos: { x: 16, y: 16 },
  panelOpen: true,
  codeListPos: { x: 452, y: 76 },
  repeatAfterCycle: false,
  hotkeys: {
    playPause: 'F8',
    emergencyStop: 'F9',
    toggleRecord: 'F7',
    toggleMode: 'F6',
    pasteNext: 'F10',
  },
};

const WEB_SETTINGS_KEY = 'jms-web-preview-settings';
const WEB_QUEUE_KEY = 'jms-web-preview-queue';
const WEB_MACRO_KEY = 'jms-web-preview-macro';

interface PlaybackHandlers {
  onStep: (info: PlaybackInfo) => void;
  onState: (status: PlaybackStatus) => void;
  onQueueUpdate: (update: CodeQueueUpdate) => void;
  onDone: () => void;
  onError: (message: string) => void;
}

const webListeners = new Set<PlaybackHandlers>();
let webRecording = false;
let webPlaying = false;
let webPaused = false;
let webStopRequested = false;
let webQueue: CodeQueueState = { list1: [], list2: [] };

export function isDesktopRuntime(): boolean {
  return isTauri();
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function waitWebPauseOrStop(): Promise<boolean> {
  while (webPaused) {
    if (webStopRequested) return false;
    await sleepMs(40);
  }
  return !webStopRequested;
}

async function sleepWebInterruptible(ms: number): Promise<boolean> {
  let remaining = Math.max(0, ms);
  while (remaining > 0) {
    if (webStopRequested) return false;
    if (!(await waitWebPauseOrStop())) return false;
    const slice = Math.min(20, remaining);
    await sleepMs(slice);
    remaining -= slice;
  }
  return !webStopRequested;
}

function cycleWebQueueIfNeeded(queue: CodeQueueState): boolean {
  if (queue.list1.length === 0 && queue.list2.length > 0) {
    queue.list1 = [...queue.list2];
    queue.list2 = [];
    return true;
  }
  return false;
}

function saveWebQueueToStorage(queue: CodeQueueState): void {
  try {
    window.localStorage.setItem(WEB_QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // Ignore storage errors
  }
}

export async function subscribePlaybackEvents(
  handlers: PlaybackHandlers,
): Promise<() => void> {
  if (!isTauri()) {
    webListeners.add(handlers);
    return () => {
      webListeners.delete(handlers);
    };
  }

  const unlistenStep: UnlistenFn = await listen<PlaybackInfo>(
    'playback-step',
    (event) => handlers.onStep(event.payload),
  );
  const unlistenState: UnlistenFn = await listen<PlaybackStatus>(
    'playback-state',
    (event) => handlers.onState(event.payload),
  );
  const unlistenQueue: UnlistenFn = await listen<CodeQueueUpdate>(
    'code-queue-updated',
    (event) => handlers.onQueueUpdate(event.payload),
  );
  const unlistenDone: UnlistenFn = await listen('playback-done', () =>
    handlers.onDone(),
  );
  const unlistenError: UnlistenFn = await listen<string>(
    'playback-error',
    (event) => handlers.onError(event.payload),
  );

  return () => {
    unlistenStep();
    unlistenState();
    unlistenQueue();
    unlistenDone();
    unlistenError();
  };
}

export async function setClickThrough(ignore: boolean): Promise<void> {
  if (!isTauri()) return;
  await invoke('set_click_through', { ignore });
}

export async function getCursorViewportPos(): Promise<ViewportPoint> {
  if (!isTauri()) return { x: 0, y: 0 };
  return invoke<ViewportPoint>('get_cursor_viewport_pos');
}

export async function loadAppSettings(): Promise<AppSettings> {
  if (!isTauri()) {
    try {
      const raw = window.localStorage.getItem(WEB_SETTINGS_KEY);
      if (!raw) return DEFAULT_SETTINGS;
      const parsed = JSON.parse(raw) as Partial<AppSettings>;
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        hotkeys: {
          ...DEFAULT_SETTINGS.hotkeys,
          ...(parsed.hotkeys ?? {}),
        },
      };
    } catch {
      return DEFAULT_SETTINGS;
    }
  }
  return invoke<AppSettings>('load_app_settings');
}

export async function saveAppSettings(settings: AppSettings): Promise<void> {
  if (!isTauri()) {
    try {
      window.localStorage.setItem(WEB_SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage errors
    }
    return;
  }
  await invoke('save_app_settings', { settings });
}

export async function loadCodeQueueState(): Promise<CodeQueueState> {
  if (!isTauri()) {
    try {
      const raw = window.localStorage.getItem(WEB_QUEUE_KEY);
      if (!raw) return { list1: [], list2: [] };
      const parsed = JSON.parse(raw) as Partial<CodeQueueState>;
      webQueue = {
        list1: Array.isArray(parsed.list1) ? parsed.list1 : [],
        list2: Array.isArray(parsed.list2) ? parsed.list2 : [],
      };
      return webQueue;
    } catch {
      return { list1: [], list2: [] };
    }
  }
  return invoke<CodeQueueState>('load_code_queue_state');
}

export async function saveCodeQueueState(queue: CodeQueueState): Promise<void> {
  if (!isTauri()) {
    webQueue = { list1: [...queue.list1], list2: [...queue.list2] };
    saveWebQueueToStorage(webQueue);
    return;
  }
  await invoke('save_code_queue_state', { queue });
}

export async function startRecording(): Promise<boolean> {
  if (!isTauri()) {
    if (webPlaying) return false;
    webRecording = true;
    return true;
  }
  return invoke<boolean>('start_recording');
}

export async function stopRecording(): Promise<boolean> {
  if (!isTauri()) {
    webRecording = false;
    return true;
  }
  return invoke<boolean>('stop_recording');
}

export async function recordClick(
  fallbackX: number,
  fallbackY: number,
): Promise<MacroStepPayload | null> {
  if (!isTauri()) {
    if (!webRecording) return null;
    return {
      step: 0,
      name: '',
      action: 'single_click',
      x: fallbackX,
      y: fallbackY,
      delay: 500,
      press_duration: 60,
    };
  }
  return invoke<MacroStepPayload | null>('record_click', {
    fallbackX,
    fallbackY,
  });
}

export async function pasteNextFromQueue(
  sendCtrlV: boolean,
  currentQueue?: CodeQueueState,
): Promise<CodeQueueUpdate> {
  if (!isTauri()) {
    const queue: CodeQueueState = currentQueue
      ? { list1: [...currentQueue.list1], list2: [...currentQueue.list2] }
      : { list1: [...webQueue.list1], list2: [...webQueue.list2] };

    if (queue.list1.length === 0) {
      cycleWebQueueIfNeeded(queue);
    }

    const code = queue.list1.shift() ?? null;
    if (code) {
      queue.list2.push(code);
      if (queue.list1.length === 0) {
        cycleWebQueueIfNeeded(queue);
      }
      try {
        await navigator.clipboard?.writeText(code);
      } catch {
        // Headless/unfocused clipboard fallback
      }
      try {
        window.localStorage.setItem('jms-web-last-clipboard', code);
      } catch {
        // Ignore storage error
      }
    }

    webQueue = queue;
    saveWebQueueToStorage(queue);
    return { list1: queue.list1, list2: queue.list2, activeCode: code };
  }

  return invoke<CodeQueueUpdate>('paste_next_from_queue', { sendCtrlV });
}

export async function copyTextToClipboard(text: string): Promise<void> {
  if (!isTauri()) {
    try {
      await navigator.clipboard?.writeText(text);
    } catch {
      // Ignore in headless browser
    }
    return;
  }
  await writeClipboardText(text);
}

export async function executeSequence(
  sequence: MacroStepPayload[],
  runMode: RunMode,
  codeQueue: CodeQueueState,
  repeatAfterCycle: boolean,
): Promise<boolean> {
  if (!isTauri()) {
    if (sequence.length === 0 || webRecording || webPlaying) return false;
    webPlaying = true;
    webPaused = false;
    webStopRequested = false;
    webQueue = { list1: [...codeQueue.list1], list2: [...codeQueue.list2] };

    webListeners.forEach((l) => l.onState('running'));

    void (async () => {
      const isCodeMode = runMode === 'code_paste';

      while (!webStopRequested) {
        let consumedInPass = false;

        for (let i = 0; i < sequence.length; i += 1) {
          if (webStopRequested) break;
          if (!(await waitWebPauseOrStop())) break;

          const step = sequence[i];
          const progress = { current: i + 1, total: sequence.length };
          webListeners.forEach((l) => l.onStep(progress));

          if (i > 0 && !(await sleepWebInterruptible(Math.max(10, step.delay)))) {
            break;
          }
          if (webStopRequested) break;

          if (step.action === 'pause_macro') {
            webPaused = true;
            webListeners.forEach((l) => l.onState('paused'));
            if (!(await waitWebPauseOrStop())) break;
            webListeners.forEach((l) => l.onState('running'));
          } else if (step.action === 'paste_next_code') {
            if (!isCodeMode) continue;
            const nextCode = webQueue.list1.shift();
            if (!nextCode) break;

            try {
              window.localStorage.setItem('jms-web-last-clipboard', nextCode);
            } catch {
              // Ignore
            }
            webQueue.list2.push(nextCode);
            consumedInPass = true;
            saveWebQueueToStorage(webQueue);
            const snapshot: CodeQueueUpdate = {
              list1: [...webQueue.list1],
              list2: [...webQueue.list2],
              activeCode: nextCode,
            };
            webListeners.forEach((l) => l.onQueueUpdate(snapshot));
          }
        }

        if (webStopRequested || !isCodeMode) break;

        let shouldContinue = false;
        if (webQueue.list1.length > 0 && consumedInPass) {
          shouldContinue = true;
        } else if (cycleWebQueueIfNeeded(webQueue)) {
          saveWebQueueToStorage(webQueue);
          const snapshot: CodeQueueUpdate = {
            list1: [...webQueue.list1],
            list2: [...webQueue.list2],
            activeCode: null,
          };
          webListeners.forEach((l) => l.onQueueUpdate(snapshot));
          shouldContinue = repeatAfterCycle && consumedInPass;
        }

        if (!shouldContinue || !(await sleepWebInterruptible(120))) {
          break;
        }
      }

      webPlaying = false;
      webPaused = false;
      webStopRequested = false;
      webListeners.forEach((l) => {
        l.onState('idle');
        l.onDone();
      });
    })();

    return true;
  }

  return invoke<boolean>('execute_sequence', {
    sequence,
    runMode,
    codeQueue,
    repeatAfterCycle,
  });
}

export async function pausePlayback(): Promise<boolean> {
  if (!isTauri()) {
    if (!webPlaying) return false;
    webPaused = true;
    webListeners.forEach((l) => l.onState('paused'));
    return true;
  }
  return invoke<boolean>('pause_playback');
}

export async function resumePlayback(): Promise<boolean> {
  if (!isTauri()) {
    if (!webPlaying) return false;
    webPaused = false;
    webListeners.forEach((l) => l.onState('running'));
    return true;
  }
  return invoke<boolean>('resume_playback');
}

export async function stopPlayback(): Promise<boolean> {
  if (!isTauri()) {
    webPaused = false;
    webStopRequested = true;
    return true;
  }
  return invoke<boolean>('stop_playback');
}

export async function saveMacro(
  steps: MacroStepPayload[],
): Promise<string | null> {
  if (!isTauri()) {
    const json = JSON.stringify(steps, null, 2);
    try {
      window.localStorage.setItem(WEB_MACRO_KEY, json);
    } catch {
      // Ignore storage errors
    }
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'macro.json';
    link.click();
    URL.revokeObjectURL(url);
    return 'macro.json';
  }
  return invoke<string | null>('save_macro', { steps });
}

export async function loadMacro(): Promise<MacroStepPayload[] | null> {
  if (!isTauri()) {
    return new Promise((resolve, reject) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,application/json';
      input.onchange = async () => {
        const file = input.files?.[0];
        if (!file) {
          resolve(null);
          return;
        }
        try {
          const text = await file.text();
          const parsed: unknown = JSON.parse(text);
          if (!Array.isArray(parsed)) {
            reject(new Error('Tệp JSON không đúng định dạng mảng bước macro'));
            return;
          }
          resolve(parsed as MacroStepPayload[]);
        } catch (err) {
          reject(err);
        }
      };
      input.click();
    });
  }
  return invoke<MacroStepPayload[] | null>('load_macro');
}

/**
 * Register a global shortcut on desktop; returns an unlisten function.
 */
export async function bindGlobalShortcut(
  accelerator: string,
  onTrigger: () => void,
): Promise<() => Promise<void>> {
  const trimmed = accelerator.trim();
  if (!trimmed || !isTauri()) {
    return async () => {};
  }

  await registerShortcut(trimmed, (event) => {
    if (event.state === 'Pressed') {
      onTrigger();
    }
  });

  return async () => {
    await unregisterShortcut(trimmed).catch(() => {});
  };
}
