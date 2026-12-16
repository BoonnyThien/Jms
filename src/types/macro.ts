export type StepAction =
  | 'single_click'
  | 'double_click'
  | 'right_click'
  | 'pause_macro'
  | 'paste_next_code';

export type RunMode = 'click' | 'code_paste';

export type PlaybackStatus = 'idle' | 'running' | 'paused';

export interface MacroStepPayload {
  step: number;
  name: string;
  action: StepAction;
  x: number;
  y: number;
  delay: number;
  press_duration: number;
}

export interface EditableStep {
  id: number;
  name: string;
  action: StepAction;
  x: number;
  y: number;
  delay: number;
  press_duration: number;
}

export interface PlaybackInfo {
  current: number;
  total: number;
}

export interface ViewportPoint {
  x: number;
  y: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface HotkeyBindings {
  playPause: string;
  emergencyStop: string;
  toggleRecord: string;
  toggleMode: string;
  pasteNext: string;
}

export interface AppSettings {
  runMode: RunMode;
  fabCompact: boolean;
  fabPos: Point2D;
  panelOpen: boolean;
  codeListPos: Point2D;
  repeatAfterCycle: boolean;
  hotkeys: HotkeyBindings;
}

export interface CodeQueueState {
  list1: string[];
  list2: string[];
}

export interface CodeQueueUpdate extends CodeQueueState {
  activeCode: string | null;
}
