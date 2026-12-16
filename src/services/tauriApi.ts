import { invoke } from '@tauri-apps/api/core';
import type { MacroStepPayload, ViewportPoint } from '../types/macro';

export async function setClickThrough(ignore: boolean): Promise<void> {
  await invoke('set_click_through', { ignore });
}

export async function getCursorViewportPos(): Promise<ViewportPoint> {
  return invoke<ViewportPoint>('get_cursor_viewport_pos');
}

export async function startRecording(): Promise<boolean> {
  return invoke<boolean>('start_recording');
}

export async function stopRecording(): Promise<boolean> {
  return invoke<boolean>('stop_recording');
}

export async function recordClick(
  fallbackX: number,
  fallbackY: number,
): Promise<MacroStepPayload | null> {
  return invoke<MacroStepPayload | null>('record_click', {
    fallbackX,
    fallbackY,
  });
}

export async function executeSequence(
  sequence: MacroStepPayload[],
): Promise<boolean> {
  return invoke<boolean>('execute_sequence', { sequence });
}

export async function stopPlayback(): Promise<boolean> {
  return invoke<boolean>('stop_playback');
}

export async function saveMacro(
  steps: MacroStepPayload[],
): Promise<string | null> {
  return invoke<string | null>('save_macro', { steps });
}

export async function loadMacro(): Promise<MacroStepPayload[] | null> {
  return invoke<MacroStepPayload[] | null>('load_macro');
}
