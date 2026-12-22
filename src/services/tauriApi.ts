import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { appDataDir, join, resolve } from '@tauri-apps/api/path';
import { writeText as writeClipboardText } from '@tauri-apps/plugin-clipboard-manager';
import {
  register as registerShortcut,
  unregister as unregisterShortcut,
} from '@tauri-apps/plugin-global-shortcut';
import { platform as getOsPlatform } from '@tauri-apps/plugin-os';
import type {
  AppSettings,
  CodeQueueState,
  CodeQueueUpdate,
  ElevationStatus,
  LayoutConfig,
  MacroHistoryItem,
  MacroStepPayload,
  OcrCaptureResult,
  OcrProgressEvent,
  OcrSnapshotData,
  OcrSnapshotMeta,
  PasteMode,
  PinItem,
  PlaybackDoneEvent,
  PlaybackErrorEvent,
  PlaybackInfo,
  PlaybackStateEvent,
  PlaybackStatus,
  RunMode,
  ToolbarButtonId,
  ViewportPoint,
} from '../types/macro';
import {
  cancelMockOcrRun,
  captureMockOcrSnapshot,
  closeMockPin,
  createMockPin,
  emitMockPinAppendCodes,
  getMockPin,
  runMockOcr,
  subscribeMockOcrProgress,
  subscribeMockPinAppendCodes,
  updateMockPinAlwaysOnTop,
} from './ocrMock';
import { isNoneKeyCombo } from '../utils/hotkeys';

export const DEFAULT_TOOLBAR_ORDER: ToolbarButtonId[] = [
  'mode',
  'play',
  'record',
  'list',
  'snip',
  'reset',
];

export const DEFAULT_SETTINGS: AppSettings = {
  runMode: 'click',
  fabCompact: false,
  fabPos: { x: 16, y: 16 },
  panelOpen: true,
  codeListPos: { x: 552, y: 76 },
  repeatAfterCycle: false,
  hotkeys: {
    playPause: 'F8',
    emergencyStop: 'F9',
    toggleRecord: 'F7',
    toggleMode: 'F6',
    pasteNext: 'F10',
    toggleGhost: 'Ctrl+Shift+G',
    snipText: 'Ctrl+Shift+X',
  },
};

export const DEFAULT_LAYOUT: LayoutConfig = {
  fabPos: { x: 16, y: 16 },
  fabCompact: false,
  fabOrientation: 'horizontal',
  toolbarOrder: [...DEFAULT_TOOLBAR_ORDER],
  hiddenButtons: [],
  panelPos: { x: 16, y: 76 },
  panelOpen: true,
  panelCollapsed: false,
  codeListPos: { x: 552, y: 76 },
  codeListOpen: false,
  snapEnabled: true,
  uiSize: 'standard',
  ghostMode: false,
};

const WEB_SETTINGS_KEY = 'jms-web-preview-settings';
const WEB_LAYOUT_KEY = 'jms-web-preview-layout';
const WEB_QUEUE_KEY = 'jms-web-preview-queue';
const WEB_MACRO_KEY = 'jms-web-preview-macro';
const WEB_HISTORY_KEY = 'jms-web-preview-history';

interface PlaybackHandlers {
  onStep: (info: PlaybackInfo) => void;
  onState: (event: PlaybackStateEvent) => void;
  onQueueUpdate: (update: CodeQueueUpdate) => void;
  onDone: (event: PlaybackDoneEvent) => void;
  onError: (event: PlaybackErrorEvent) => void;
}

const webListeners = new Set<PlaybackHandlers>();
let webRecording = false;
let webStatus: PlaybackStatus = 'idle';
let webActiveRunId = 0;
let webAbortController: AbortController | null = null;
let webPauseWaiters: Array<() => void> = [];
let webSequence: MacroStepPayload[] = [];
let webRepeatAfterCycle = false;
let webQueue: CodeQueueState = { list1: [], list2: [], initialBatch: [] };

export function isDesktopRuntime(): boolean {
  return isTauri();
}

export async function getRuntimePlatform(): Promise<string> {
  if (!isTauri()) return 'web';
  try {
    return getOsPlatform();
  } catch {
    return 'unknown';
  }
}

export async function getLayoutStoragePath(): Promise<string> {
  if (!isTauri()) return `localStorage://${WEB_LAYOUT_KEY}`;
  const baseDir = await appDataDir();
  const joined = await join(baseDir, 'layout.json');
  return resolve(joined);
}

function wakeWebPauseWaiters(): void {
  const waiters = webPauseWaiters;
  webPauseWaiters = [];
  waiters.forEach((resolve) => resolve());
}

function sleepWebAbortable(ms: number, signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  if (ms <= 0) return Promise.resolve(true);

  return new Promise((resolve) => {
    const onAbort = () => {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      resolve(false);
    };
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(!signal.aborted);
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function waitWebIfPaused(
  signal: AbortSignal,
  runId: number,
): Promise<boolean> {
  while (webStatus === 'paused') {
    if (signal.aborted || webActiveRunId !== runId) return false;
    await new Promise<void>((resolve) => {
      const onAbort = () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      };
      signal.addEventListener('abort', onAbort, { once: true });
      webPauseWaiters.push(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      });
    });
  }
  return !signal.aborted && webActiveRunId === runId;
}

async function sleepWebInterruptible(
  ms: number,
  signal: AbortSignal,
  runId: number,
): Promise<boolean> {
  let remaining = Math.max(0, ms);
  while (remaining > 0) {
    if (!(await waitWebIfPaused(signal, runId))) return false;
    const slice = Math.min(200, remaining);
    const started = performance.now();
    const ok = await sleepWebAbortable(slice, signal);
    if (!ok || webActiveRunId !== runId) return false;
    if (webStatus !== 'paused') {
      remaining -= performance.now() - started;
    }
  }
  return waitWebIfPaused(signal, runId);
}

function snapshotWebInitialBatch(
  queue: CodeQueueState,
  forceWhenList2Empty: boolean,
): CodeQueueState {
  const next: CodeQueueState = {
    list1: [...queue.list1],
    list2: [...queue.list2],
    initialBatch: [...queue.initialBatch],
  };
  if (forceWhenList2Empty && next.list2.length === 0 && next.list1.length > 0) {
    next.initialBatch = [...next.list1];
  } else if (
    next.initialBatch.length === 0 &&
    (next.list1.length > 0 || next.list2.length > 0)
  ) {
    next.initialBatch = [...next.list2, ...next.list1];
  }
  return next;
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

function normalizeLayoutConfig(raw?: Partial<LayoutConfig>): LayoutConfig {
  const validButtons = DEFAULT_TOOLBAR_ORDER;
  const order = Array.isArray(raw?.toolbarOrder)
    ? raw.toolbarOrder.filter((id): id is ToolbarButtonId =>
        validButtons.includes(id),
      )
    : [];
  for (const id of validButtons) {
    if (!order.includes(id)) order.push(id);
  }

  const hidden = Array.isArray(raw?.hiddenButtons)
    ? raw.hiddenButtons.filter((id): id is ToolbarButtonId =>
        validButtons.includes(id),
      )
    : [];

  return {
    ...DEFAULT_LAYOUT,
    ...(raw ?? {}),
    fabPos: raw?.fabPos ?? DEFAULT_LAYOUT.fabPos,
    panelPos: raw?.panelPos ?? DEFAULT_LAYOUT.panelPos,
    codeListPos: raw?.codeListPos ?? DEFAULT_LAYOUT.codeListPos,
    fabOrientation:
      raw?.fabOrientation === 'vertical' ? 'vertical' : 'horizontal',
    toolbarOrder: order,
    hiddenButtons: hidden,
    snapEnabled: raw?.snapEnabled ?? true,
    uiSize: raw?.uiSize === 'minimal' ? 'minimal' : 'standard',
    ghostMode: Boolean(raw?.ghostMode),
  };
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
  const unlistenState: UnlistenFn = await listen<PlaybackStateEvent | PlaybackStatus>(
    'playback-state',
    (event) => {
      const payload = event.payload;
      if (typeof payload === 'string') {
        handlers.onState({ status: payload, runId: 0 });
      } else {
        handlers.onState(payload);
      }
    },
  );
  const unlistenQueue: UnlistenFn = await listen<CodeQueueUpdate>(
    'code-queue-updated',
    (event) => handlers.onQueueUpdate(event.payload),
  );
  const unlistenDone: UnlistenFn = await listen<PlaybackDoneEvent | undefined>(
    'playback-done',
    (event) => handlers.onDone(event.payload ?? { runId: 0 }),
  );
  const unlistenError: UnlistenFn = await listen<PlaybackErrorEvent | string>(
    'playback-error',
    (event) => {
      const payload = event.payload;
      if (typeof payload === 'string') {
        handlers.onError({ message: payload, runId: 0 });
      } else {
        handlers.onError(payload);
      }
    },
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

export async function beginTextSnip(): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke('begin_text_snip');
  } catch {
    await invoke('set_click_through', { ignore: false });
  }
}

export async function minimizeMainWindow(): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke('minimize_main_window');
  } catch {
    // Ignore transient window minimize errors
  }
}

export async function installWindowsOcrPack(
  languageTag: string,
): Promise<string[]> {
  if (!isTauri()) {
    throw new Error('Chỉ hỗ trợ cài gói ngôn ngữ OCR trên ứng dụng Windows desktop.');
  }
  return invoke<string[]>('install_windows_ocr_pack', { languageTag });
}

export async function getCursorViewportPos(): Promise<ViewportPoint> {
  if (!isTauri()) return { x: 0, y: 0 };
  return invoke<ViewportPoint>('get_cursor_viewport_pos');
}

export async function getElevationStatus(): Promise<ElevationStatus> {
  if (!isTauri()) {
    return { supported: false, isElevated: false, os: 'web' };
  }
  return invoke<ElevationStatus>('get_elevation_status');
}

export async function relaunchAsAdmin(): Promise<void> {
  if (!isTauri()) return;
  await invoke('relaunch_as_admin');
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
  const loaded = await invoke<Partial<AppSettings>>('load_app_settings');
  return {
    ...DEFAULT_SETTINGS,
    ...loaded,
    hotkeys: {
      ...DEFAULT_SETTINGS.hotkeys,
      ...(loaded.hotkeys ?? {}),
    },
  };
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

export async function loadLayoutConfig(): Promise<LayoutConfig> {
  if (!isTauri()) {
    try {
      const raw = window.localStorage.getItem(WEB_LAYOUT_KEY);
      if (!raw) return DEFAULT_LAYOUT;
      const parsed = JSON.parse(raw) as Partial<LayoutConfig>;
      return normalizeLayoutConfig(parsed);
    } catch {
      return DEFAULT_LAYOUT;
    }
  }
  const loaded = await invoke<Partial<LayoutConfig>>('load_layout_config');
  return normalizeLayoutConfig(loaded);
}

export async function saveLayoutConfig(layout: LayoutConfig): Promise<void> {
  const normalized = normalizeLayoutConfig(layout);
  if (!isTauri()) {
    try {
      window.localStorage.setItem(WEB_LAYOUT_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage errors
    }
    return;
  }
  await invoke('save_layout_config', { layout: normalized });
}

function normalizeHistoryItem(raw: Partial<MacroHistoryItem>): MacroHistoryItem {
  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id
        : `hist_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name:
      typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim()
        : 'Lịch sử',
    steps: Array.isArray(raw.steps) ? raw.steps : [],
    hotkeys: {
      ...DEFAULT_SETTINGS.hotkeys,
      ...(raw.hotkeys ?? {}),
    },
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
  };
}

export async function getMacroHistoryPath(): Promise<string> {
  if (!isTauri()) {
    return `localStorage (${WEB_HISTORY_KEY})`;
  }
  return invoke<string>('get_macro_history_path');
}

export async function loadMacroHistory(): Promise<MacroHistoryItem[]> {
  if (!isTauri()) {
    try {
      const raw = window.localStorage.getItem(WEB_HISTORY_KEY);
      if (!raw) return [];
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed)
        ? (parsed as Partial<MacroHistoryItem>[]).map(normalizeHistoryItem)
        : [];
    } catch {
      return [];
    }
  }
  const loaded = await invoke<Partial<MacroHistoryItem>[]>('load_macro_history');
  return Array.isArray(loaded) ? loaded.map(normalizeHistoryItem) : [];
}

export async function saveMacroHistory(items: MacroHistoryItem[]): Promise<void> {
  if (!isTauri()) {
    try {
      window.localStorage.setItem(WEB_HISTORY_KEY, JSON.stringify(items));
    } catch {
      // Ignore storage errors
    }
    return;
  }
  await invoke('save_macro_history', { items });
}

export async function exportMacroHistory(
  items: MacroHistoryItem[],
  defaultFileName?: string,
): Promise<string | null> {
  const fileName =
    defaultFileName && defaultFileName.trim()
      ? defaultFileName.trim()
      : 'macro_history.json';

  if (!isTauri()) {
    const json = JSON.stringify(items, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    link.click();
    URL.revokeObjectURL(url);
    return fileName;
  }

  return invoke<string | null>('export_macro_history', {
    items,
    defaultFileName: fileName,
  });
}

export async function importMacroHistory(): Promise<MacroHistoryItem[] | null> {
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
          if (Array.isArray(parsed)) {
            if (parsed.length === 0) {
              resolve([]);
              return;
            }
            const first = parsed[0] as Record<string, unknown>;
            if (first && typeof first === 'object' && 'steps' in first) {
              resolve(
                (parsed as Partial<MacroHistoryItem>[]).map(normalizeHistoryItem),
              );
              return;
            }
            const stem = file.name.replace(/\.json$/i, '') || 'Macro đã nhập';
            resolve([
              normalizeHistoryItem({
                name: stem,
                steps: parsed as MacroStepPayload[],
              }),
            ]);
            return;
          }
          if (parsed && typeof parsed === 'object' && 'steps' in parsed) {
            resolve([normalizeHistoryItem(parsed as Partial<MacroHistoryItem>)]);
            return;
          }
          reject(
            new Error(
              'Tệp JSON không đúng định dạng lịch sử hoặc danh sách bước macro.',
            ),
          );
        } catch (err) {
          reject(err);
        }
      };
      input.click();
    });
  }

  const imported = await invoke<Partial<MacroHistoryItem>[] | null>(
    'import_macro_history',
  );
  return imported ? imported.map(normalizeHistoryItem) : null;
}

export async function loadCodeQueueState(): Promise<CodeQueueState> {
  if (!isTauri()) {
    try {
      const raw = window.localStorage.getItem(WEB_QUEUE_KEY);
      if (!raw) return { list1: [], list2: [], initialBatch: [] };
      const parsed = JSON.parse(raw) as Partial<CodeQueueState>;
      webQueue = {
        list1: Array.isArray(parsed.list1) ? parsed.list1 : [],
        list2: Array.isArray(parsed.list2) ? parsed.list2 : [],
        initialBatch: Array.isArray(parsed.initialBatch)
          ? parsed.initialBatch
          : [],
      };
      return webQueue;
    } catch {
      return { list1: [], list2: [], initialBatch: [] };
    }
  }
  const loaded = await invoke<Partial<CodeQueueState>>('load_code_queue_state');
  return {
    list1: Array.isArray(loaded.list1) ? loaded.list1 : [],
    list2: Array.isArray(loaded.list2) ? loaded.list2 : [],
    initialBatch: Array.isArray(loaded.initialBatch) ? loaded.initialBatch : [],
  };
}

export async function saveCodeQueueState(queue: CodeQueueState): Promise<void> {
  if (!isTauri()) {
    webQueue = {
      list1: [...queue.list1],
      list2: [...queue.list2],
      initialBatch: [...queue.initialBatch],
    };
    saveWebQueueToStorage(webQueue);
    return;
  }
  await invoke('save_code_queue_state', { queue });
}

export async function queueStepBackOne(
  currentQueue?: CodeQueueState,
): Promise<CodeQueueState> {
  if (!isTauri()) {
    const next: CodeQueueState = currentQueue
      ? {
          list1: [...currentQueue.list1],
          list2: [...currentQueue.list2],
          initialBatch: [...currentQueue.initialBatch],
        }
      : {
          list1: [...webQueue.list1],
          list2: [...webQueue.list2],
          initialBatch: [...webQueue.initialBatch],
        };
    const last = next.list2.pop();
    if (last !== undefined) {
      next.list1.unshift(last);
    }
    webQueue = next;
    saveWebQueueToStorage(next);
    return next;
  }
  return invoke<CodeQueueState>('queue_step_back_one');
}

export async function queueResetFromIndex(
  selectedIndex: number,
  currentQueue?: CodeQueueState,
): Promise<CodeQueueState> {
  if (!isTauri()) {
    const next: CodeQueueState = currentQueue
      ? {
          list1: [...currentQueue.list1],
          list2: [...currentQueue.list2],
          initialBatch: [...currentQueue.initialBatch],
        }
      : {
          list1: [...webQueue.list1],
          list2: [...webQueue.list2],
          initialBatch: [...webQueue.initialBatch],
        };
    if (selectedIndex < 0 || selectedIndex >= next.list2.length) {
      throw new Error(`Vị trí mã #${selectedIndex + 1} không hợp lệ.`);
    }
    const restored = next.list2.splice(selectedIndex);
    next.list1 = [...restored, ...next.list1];
    webQueue = next;
    saveWebQueueToStorage(next);
    return next;
  }
  return invoke<CodeQueueState>('queue_reset_from_index', { selectedIndex });
}

export async function queueResetBatch(
  currentQueue?: CodeQueueState,
): Promise<CodeQueueState> {
  if (!isTauri()) {
    const base: CodeQueueState = currentQueue
      ? {
          list1: [...currentQueue.list1],
          list2: [...currentQueue.list2],
          initialBatch: [...currentQueue.initialBatch],
        }
      : {
          list1: [...webQueue.list1],
          list2: [...webQueue.list2],
          initialBatch: [...webQueue.initialBatch],
        };
    const restored =
      base.initialBatch.length > 0
        ? [...base.initialBatch]
        : [...base.list2, ...base.list1];
    webQueue = {
      list1: restored,
      list2: [],
      initialBatch: restored,
    };
    saveWebQueueToStorage(webQueue);
    return webQueue;
  }
  return invoke<CodeQueueState>('queue_reset_batch');
}

export async function startRecording(): Promise<boolean> {
  if (!isTauri()) {
    if (webStatus !== 'idle') return false;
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
      keyCombo: 'Enter',
      pasteMode: 'ctrl_v_safe',
      afterPasteKey: 'Enter',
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
  pasteMode: PasteMode = 'ctrl_v_safe',
  afterPasteKey = 'None',
): Promise<CodeQueueUpdate> {
  if (!isTauri()) {
    const queue = snapshotWebInitialBatch(
      currentQueue ?? webQueue,
      true,
    );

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
        window.localStorage.setItem(
          'jms-web-last-paste-meta',
          JSON.stringify({ sendCtrlV, pasteMode, afterPasteKey, code }),
        );
      } catch {
        // Ignore storage error
      }
    }

    webQueue = queue;
    saveWebQueueToStorage(queue);
    return {
      list1: queue.list1,
      list2: queue.list2,
      initialBatch: queue.initialBatch,
      activeCode: code,
    };
  }

  return invoke<CodeQueueUpdate>('paste_next_from_queue', {
    sendCtrlV,
    pasteMode,
    afterPasteKey,
  });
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

export async function beginOcrSnapshot(): Promise<OcrSnapshotData> {
  if (!isTauri()) {
    return captureMockOcrSnapshot();
  }
  const meta = await invoke<OcrSnapshotMeta>('begin_ocr_snapshot');
  const raw = await invoke<ArrayBuffer | Uint8Array>('get_ocr_snapshot_bytes', {
    snapshotId: meta.snapshotId,
  });
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  const canReuseBuffer =
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength;
  const blobPart: ArrayBuffer | Uint8Array<ArrayBuffer> = canReuseBuffer
    ? (bytes.buffer as ArrayBuffer)
    : (() => {
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        return copy;
      })();
  const blob = new Blob([blobPart], {
    type: 'image/bmp',
  });
  const imageUrl = URL.createObjectURL(blob);
  return {
    meta,
    imageUrl,
    revoke: () => {
      URL.revokeObjectURL(imageUrl);
    },
  };
}

export async function clearOcrSnapshot(): Promise<void> {
  if (!isTauri()) return;
  try {
    await invoke('clear_ocr_snapshot');
  } catch {
    // Ignore cleanup errors
  }
}

export async function cancelOcrRun(runId: string): Promise<boolean> {
  if (!runId) return false;
  if (!isTauri()) {
    return cancelMockOcrRun(runId);
  }
  try {
    return await invoke<boolean>('cancel_ocr_run', { runId });
  } catch {
    return false;
  }
}

export async function subscribeOcrProgress(
  handler: (event: OcrProgressEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauri()) {
    return subscribeMockOcrProgress(handler);
  }
  return listen<OcrProgressEvent>('ocr-progress', (event) => {
    handler(event.payload);
  });
}

export async function copyImageBytes(
  width: number,
  height: number,
  rgba: Uint8Array,
): Promise<void> {
  if (!isTauri()) {
    try {
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const imgData = ctx.createImageData(width, height);
          imgData.data.set(rgba);
          ctx.putImageData(imgData, 0, 0);
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/png'),
          );
          if (blob) {
            await navigator.clipboard.write([
              new ClipboardItem({ 'image/png': blob }),
            ]);
          }
        }
      }
    } catch {
      // Ignore in headless browser without clipboard-write permission
    }
    return;
  }
  // Pack raw binary `[width u32 LE][height u32 LE][rgba bytes...]` (zero JSON array / zero Base64).
  const packet = new Uint8Array(8 + rgba.byteLength);
  const view = new DataView(packet.buffer);
  view.setUint32(0, width, true);
  view.setUint32(4, height, true);
  packet.set(rgba, 8);
  await invoke('copy_image_bytes', packet);
}

export async function captureScreenText(
  x: number,
  y: number,
  width: number,
  height: number,
  language?: string,
  runId?: string,
  useSnapshot?: boolean,
): Promise<OcrCaptureResult> {
  const effectiveRunId =
    runId || `ocr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  if (!isTauri()) {
    return runMockOcr(x, y, width, height, language, effectiveRunId);
  }
  try {
    return await invoke<OcrCaptureResult>('capture_screen_text', {
      x,
      y,
      width,
      height,
      language: language ?? null,
      runId: effectiveRunId,
      useSnapshot: useSnapshot ?? true,
    });
  } catch (err) {
    const raw = String(err);
    if (raw.includes('capture_screen_text not found')) {
      throw new Error(
        'Backend ứng dụng đang chạy bản build cũ chưa có lệnh cắt text. Hãy tắt hẳn app rồi chạy lại `npm run tauri dev` (hoặc build bản mới).',
      );
    }
    throw err;
  }
}

export interface CreatePinRequest {
  imageDataUrl?: string | null;
  pngBytes?: Uint8Array | null;
  text: string;
  width: number;
  height: number;
  x: number;
  y: number;
  alwaysOnTop: boolean;
  initialView: 'image' | 'text';
}

export async function createPinItem(payload: CreatePinRequest): Promise<PinItem> {
  if (!isTauri()) {
    return createMockPin({
      imageDataUrl: payload.imageDataUrl ?? null,
      hasImage: Boolean(payload.imageDataUrl || payload.pngBytes?.byteLength),
      text: payload.text,
      width: payload.width,
      height: payload.height,
      x: payload.x,
      y: payload.y,
      alwaysOnTop: payload.alwaysOnTop,
      initialView: payload.initialView,
    });
  }
  const headerJson = new TextEncoder().encode(
    JSON.stringify({
      text: payload.text,
      width: payload.width,
      height: payload.height,
      x: payload.x,
      y: payload.y,
      alwaysOnTop: payload.alwaysOnTop,
      initialView: payload.initialView,
    }),
  );
  const pngLen = payload.pngBytes?.byteLength ?? 0;
  const packet = new Uint8Array(4 + headerJson.byteLength + pngLen);
  const view = new DataView(packet.buffer);
  view.setUint32(0, headerJson.byteLength, true);
  packet.set(headerJson, 4);
  if (payload.pngBytes && pngLen > 0) {
    packet.set(payload.pngBytes, 4 + headerJson.byteLength);
  }
  const created = await invoke<PinItem>('create_pin', packet);
  if (!created.nativeWindow && payload.imageDataUrl) {
    return { ...created, imageDataUrl: payload.imageDataUrl };
  }
  return created;
}

export async function getPinImageUrl(
  id: string,
): Promise<{ url: string; revoke: () => void } | null> {
  if (!isTauri()) {
    const item = getMockPin(id);
    if (!item?.imageDataUrl) return null;
    return { url: item.imageDataUrl, revoke: () => {} };
  }
  const raw = await invoke<ArrayBuffer | Uint8Array>('get_pin_image_bytes', {
    id,
  });
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw);
  const canReuse =
    bytes.buffer instanceof ArrayBuffer &&
    bytes.byteOffset === 0 &&
    bytes.byteLength === bytes.buffer.byteLength;
  const blobPart: ArrayBuffer | Uint8Array<ArrayBuffer> = canReuse
    ? (bytes.buffer as ArrayBuffer)
    : (() => {
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        return copy;
      })();
  const url = URL.createObjectURL(new Blob([blobPart], { type: 'image/png' }));
  return { url, revoke: () => URL.revokeObjectURL(url) };
}

export async function getPinItem(id: string): Promise<PinItem | null> {
  if (!isTauri()) {
    return getMockPin(id);
  }
  return invoke<PinItem | null>('get_pin_item', { id });
}

export async function updatePinAlwaysOnTop(
  id: string,
  alwaysOnTop: boolean,
): Promise<void> {
  if (!isTauri()) {
    updateMockPinAlwaysOnTop(id, alwaysOnTop);
    return;
  }
  await invoke('update_pin_always_on_top', { id, alwaysOnTop });
}

export async function closePinItem(id: string): Promise<void> {
  if (!isTauri()) {
    closeMockPin(id);
    return;
  }
  await invoke('close_pin', { id });
}

export async function pinAppendCodesToList1(codes: string[]): Promise<void> {
  if (codes.length === 0) return;
  if (!isTauri()) {
    emitMockPinAppendCodes(codes);
    return;
  }
  await invoke('pin_append_codes_to_list1', { codes });
}

export async function subscribePinAppendCodes(
  handler: (codes: string[]) => void,
): Promise<UnlistenFn> {
  if (!isTauri()) {
    return subscribeMockPinAppendCodes(handler);
  }
  return listen<string[]>('pin-append-codes', (event) => {
    if (Array.isArray(event.payload)) {
      handler(event.payload);
    }
  });
}

export async function executeSequence(
  sequence: MacroStepPayload[],
  runMode: RunMode,
  codeQueue: CodeQueueState,
  repeatAfterCycle: boolean,
): Promise<boolean> {
  if (!isTauri()) {
    if (sequence.length === 0 || webRecording || webStatus !== 'idle') {
      return false;
    }

    webActiveRunId += 1;
    const myRunId = webActiveRunId;
    const controller = new AbortController();
    webAbortController = controller;
    webStatus = 'running';
    webSequence = sequence.map((s) => ({ ...s }));
    webRepeatAfterCycle = repeatAfterCycle;

    const isCodeMode = runMode === 'code_paste';
    webQueue = isCodeMode
      ? snapshotWebInitialBatch(codeQueue, true)
      : {
          list1: [...codeQueue.list1],
          list2: [...codeQueue.list2],
          initialBatch: [...codeQueue.initialBatch],
        };

    if (isCodeMode) {
      saveWebQueueToStorage(webQueue);
      const snapshot: CodeQueueUpdate = {
        list1: [...webQueue.list1],
        list2: [...webQueue.list2],
        initialBatch: [...webQueue.initialBatch],
        activeCode: null,
      };
      webListeners.forEach((l) => l.onQueueUpdate(snapshot));
    }

    webListeners.forEach((l) =>
      l.onState({ status: 'running', runId: myRunId }),
    );

    void (async () => {
      try {
        while (!controller.signal.aborted && webActiveRunId === myRunId) {
          let consumedInPass = false;

          for (let i = 0; i < webSequence.length; i += 1) {
            if (!(await waitWebIfPaused(controller.signal, myRunId))) break;

            const step = webSequence[i];
            const progress: PlaybackInfo = {
              current: i + 1,
              total: webSequence.length,
              runId: myRunId,
            };
            webListeners.forEach((l) => l.onStep(progress));

            if (
              i > 0 &&
              !(await sleepWebInterruptible(
                Math.max(10, step.delay),
                controller.signal,
                myRunId,
              ))
            ) {
              break;
            }
            if (controller.signal.aborted || webActiveRunId !== myRunId) break;

            if (step.action === 'pause_macro') {
              webStatus = 'paused';
              webListeners.forEach((l) =>
                l.onState({ status: 'paused', runId: myRunId }),
              );
              if (!(await waitWebIfPaused(controller.signal, myRunId))) break;
            } else if (step.action === 'key_press') {
              try {
                window.localStorage.setItem(
                  'jms-web-last-key',
                  step.keyCombo || 'Enter',
                );
              } catch {
                // Ignore
              }
            } else if (step.action === 'paste_next_code') {
              if (!isCodeMode) continue;
              const nextCode = webQueue.list1.shift();
              if (!nextCode) break;

              if (step.pasteMode !== 'type_text') {
                if (!(await sleepWebInterruptible(100, controller.signal, myRunId))) {
                  webQueue.list1.unshift(nextCode);
                  break;
                }
              }

              try {
                window.localStorage.setItem('jms-web-last-clipboard', nextCode);
                if (!isNoneKeyCombo(step.afterPasteKey)) {
                  window.localStorage.setItem(
                    'jms-web-last-key',
                    step.afterPasteKey,
                  );
                }
              } catch {
                // Ignore
              }

              webQueue.list2.push(nextCode);
              consumedInPass = true;
              saveWebQueueToStorage(webQueue);
              const snapshot: CodeQueueUpdate = {
                list1: [...webQueue.list1],
                list2: [...webQueue.list2],
                initialBatch: [...webQueue.initialBatch],
                activeCode: nextCode,
              };
              webListeners.forEach((l) => l.onQueueUpdate(snapshot));
            }
          }

          if (
            controller.signal.aborted ||
            webActiveRunId !== myRunId ||
            !isCodeMode
          ) {
            break;
          }

          let shouldContinue = false;
          if (webQueue.list1.length > 0 && consumedInPass) {
            shouldContinue = true;
          } else if (cycleWebQueueIfNeeded(webQueue)) {
            saveWebQueueToStorage(webQueue);
            const snapshot: CodeQueueUpdate = {
              list1: [...webQueue.list1],
              list2: [...webQueue.list2],
              initialBatch: [...webQueue.initialBatch],
              activeCode: null,
            };
            webListeners.forEach((l) => l.onQueueUpdate(snapshot));
            shouldContinue = webRepeatAfterCycle && consumedInPass;
          }

          if (
            !shouldContinue ||
            !(await sleepWebInterruptible(120, controller.signal, myRunId))
          ) {
            break;
          }
        }
      } finally {
        // Equivalent to modifier & state cleanup guard
        if (webActiveRunId === myRunId) {
          webStatus = 'idle';
          webAbortController = null;
          wakeWebPauseWaiters();
          webListeners.forEach((l) => {
            l.onState({ status: 'idle', runId: myRunId });
            l.onDone({ runId: myRunId });
          });
        }
      }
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
    if (webStatus !== 'running') return false;
    webStatus = 'paused';
    const runId = webActiveRunId;
    webListeners.forEach((l) => l.onState({ status: 'paused', runId }));
    return true;
  }
  return invoke<boolean>('pause_playback');
}

export async function resumePlayback(
  updatedSequence?: MacroStepPayload[],
  updatedQueue?: CodeQueueState,
  updatedRepeat?: boolean,
): Promise<boolean> {
  if (!isTauri()) {
    if (webStatus !== 'paused') return false;
    if (updatedSequence && updatedSequence.length > 0) {
      webSequence = updatedSequence.map((s) => ({ ...s }));
    }
    if (updatedQueue) {
      webQueue = {
        list1: [...updatedQueue.list1],
        list2: [...updatedQueue.list2],
        initialBatch: [...updatedQueue.initialBatch],
      };
      saveWebQueueToStorage(webQueue);
    }
    if (typeof updatedRepeat === 'boolean') {
      webRepeatAfterCycle = updatedRepeat;
    }
    webStatus = 'running';
    wakeWebPauseWaiters();
    const runId = webActiveRunId;
    webListeners.forEach((l) => l.onState({ status: 'running', runId }));
    return true;
  }

  return invoke<boolean>('resume_playback', {
    updatedSequence: updatedSequence ?? null,
    updatedQueue: updatedQueue ?? null,
    updatedRepeat: updatedRepeat ?? null,
  });
}

export async function stopPlayback(): Promise<boolean> {
  if (!isTauri()) {
    const oldRunId = webActiveRunId;
    const wasActive = webStatus !== 'idle';
    webActiveRunId += 1;
    webStatus = 'idle';
    webAbortController?.abort();
    webAbortController = null;
    wakeWebPauseWaiters();
    if (wasActive) {
      webListeners.forEach((l) => {
        l.onState({ status: 'idle', runId: oldRunId });
        l.onDone({ runId: oldRunId });
      });
    }
    return wasActive;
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
