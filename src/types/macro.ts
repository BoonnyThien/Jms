export type StepAction =
  | 'single_click'
  | 'double_click'
  | 'right_click'
  | 'pause_macro'
  | 'paste_next_code'
  | 'key_press';

export type PasteMode = 'ctrl_v_safe' | 'type_text';

export type RunMode = 'click' | 'code_paste';

export type PlaybackStatus = 'idle' | 'running' | 'paused';

export type FabOrientation = 'horizontal' | 'vertical';

export type UiSizeMode = 'standard' | 'minimal';

export type ToolbarButtonId = 'mode' | 'play' | 'record' | 'list' | 'snip' | 'reset';

export interface MacroStepPayload {
  step: number;
  name: string;
  action: StepAction;
  x: number;
  y: number;
  delay: number;
  press_duration: number;
  keyCombo: string;
  pasteMode: PasteMode;
  afterPasteKey: string;
}

export interface EditableStep {
  id: number;
  name: string;
  action: StepAction;
  x: number;
  y: number;
  delay: number;
  press_duration: number;
  keyCombo: string;
  pasteMode: PasteMode;
  afterPasteKey: string;
}

export interface PlaybackInfo {
  current: number;
  total: number;
  runId?: number;
}

export interface PlaybackStateEvent {
  status: PlaybackStatus;
  runId: number;
}

export interface PlaybackDoneEvent {
  runId: number;
}

export interface PlaybackErrorEvent {
  message: string;
  runId: number;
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
  toggleGhost: string;
  snipText: string;
}

export interface SnipRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SnipPhase =
  | 'idle'
  | 'selecting'
  | 'adjusting'
  | 'annotating'
  | 'capturing';

export type OcrEngineStatus =
  | 'ok'
  | 'partial_packs'
  | 'no_packs'
  | 'unavailable';

export interface OcrWordBox {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  lineIndex: number;
}

export interface OcrLineBox {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  words: OcrWordBox[];
}

export interface OcrCaptureResult {
  text: string;
  lines: string[];
  language: string;
  availableLanguages: string[];
  lineBoxes?: OcrLineBox[];
  words?: OcrWordBox[];
  engineStatus?: OcrEngineStatus;
  missingRecommendedPacks?: string[];
  warnings?: string[];
  stripCount?: number;
  elapsedMs?: number;
  runId?: string;
}

export type OcrProgressPhase =
  | 'capturing'
  | 'splitting'
  | 'recognizing'
  | 'merging'
  | 'done'
  | 'cancelled'
  | 'error';

export interface OcrProgressEvent {
  runId: string;
  phase: OcrProgressPhase;
  currentStrip: number;
  totalStrips: number;
  percent: number;
  message: string;
  partialLines?: string[];
  language?: string | null;
}

export interface OcrSnapshotMeta {
  snapshotId: string;
  width: number;
  height: number;
  originX: number;
  originY: number;
  scaleFactor: number;
  logicalWidth: number;
  logicalHeight: number;
  wasMinimized?: boolean;
}

export interface OcrSnapshotData {
  meta: OcrSnapshotMeta;
  imageUrl: string;
  revoke: () => void;
}

export type AnnotationTool =
  | 'pen'
  | 'arrow'
  | 'rect'
  | 'highlighter'
  | 'mosaic'
  | 'text';

export interface AnnotationItem {
  id: string;
  tool: AnnotationTool;
  color: string;
  strokeWidth: number;
  points: Point2D[];
  text?: string;
}

export interface PinItem {
  id: string;
  hasImage?: boolean;
  imageDataUrl?: string | null;
  text: string;
  width: number;
  height: number;
  x: number;
  y: number;
  alwaysOnTop: boolean;
  initialView: 'image' | 'text';
  nativeWindow?: boolean;
  createdAt: number;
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

export interface LayoutConfig {
  fabPos: Point2D;
  fabCompact: boolean;
  fabOrientation: FabOrientation;
  toolbarOrder: ToolbarButtonId[];
  hiddenButtons: ToolbarButtonId[];
  panelPos: Point2D;
  panelOpen: boolean;
  panelCollapsed: boolean;
  codeListPos: Point2D;
  codeListOpen: boolean;
  snapEnabled: boolean;
  uiSize: UiSizeMode;
  ghostMode: boolean;
}

export interface CodeQueueState {
  list1: string[];
  list2: string[];
  initialBatch: string[];
}

export interface CodeQueueUpdate extends CodeQueueState {
  activeCode: string | null;
}

export interface ElevationStatus {
  supported: boolean;
  isElevated: boolean;
  os: string;
}

export interface HotkeyConflict {
  hotkeyField: keyof HotkeyBindings;
  hotkey: string;
  stepIndex: number;
  stepLabel: string;
  reason: string;
}

export interface SnapGuideLines {
  verticalX: number | null;
  horizontalY: number | null;
}

export interface MacroHistoryItem {
  id: string;
  name: string;
  steps: MacroStepPayload[];
  hotkeys: HotkeyBindings;
  updatedAt: number;
}
