import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  MacroStepPayload,
  PlaybackInfo,
  ViewportPoint,
} from '../types/macro';

interface PlaybackHandlers {
  onStep: (info: PlaybackInfo) => void;
  onDone: () => void;
  onError: (message: string) => void;
}

const webListeners = new Set<PlaybackHandlers>();
let webRecording = false;
let webPlaying = false;
let webStopRequested = false;

export function isDesktopRuntime(): boolean {
  return isTauri();
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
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
  const unlistenDone: UnlistenFn = await listen('playback-done', () =>
    handlers.onDone(),
  );
  const unlistenError: UnlistenFn = await listen<string>(
    'playback-error',
    (event) => handlers.onError(event.payload),
  );

  return () => {
    unlistenStep();
    unlistenDone();
    unlistenError();
  };
}

export async function setClickThrough(ignore: boolean): Promise<void> {
  if (!isTauri()) return;
  await invoke('set_click_through', { ignore });
}

export async function getCursorViewportPos(): Promise<ViewportPoint> {
  if (!isTauri()) {
    return { x: 0, y: 0 };
  }
  return invoke<ViewportPoint>('get_cursor_viewport_pos');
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
    return { step: 0, x: fallbackX, y: fallbackY, delay: 500 };
  }
  return invoke<MacroStepPayload | null>('record_click', {
    fallbackX,
    fallbackY,
  });
}

export async function executeSequence(
  sequence: MacroStepPayload[],
): Promise<boolean> {
  if (!isTauri()) {
    if (sequence.length === 0 || webRecording || webPlaying) return false;
    webPlaying = true;
    webStopRequested = false;

    void (async () => {
      for (let i = 0; i < sequence.length; i += 1) {
        if (webStopRequested) break;
        const progress = { current: i + 1, total: sequence.length };
        webListeners.forEach((listener) => listener.onStep(progress));

        if (i > 0) {
          await sleepMs(Math.max(10, sequence[i].delay));
        }
        if (webStopRequested) break;
      }

      webPlaying = false;
      webStopRequested = false;
      webListeners.forEach((listener) => listener.onDone());
    })();

    return true;
  }

  return invoke<boolean>('execute_sequence', { sequence });
}

export async function stopPlayback(): Promise<boolean> {
  if (!isTauri()) {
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
      window.localStorage.setItem('jms-web-preview-macro', json);
    } catch {
      // Ignore storage errors in restricted contexts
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
