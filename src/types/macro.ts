export interface MacroStepPayload {
  step: number;
  x: number;
  y: number;
  delay: number;
}

export interface EditableStep {
  id: number;
  x: number;
  y: number;
  delay: number;
}

export interface PlaybackInfo {
  current: number;
  total: number;
}

export interface ViewportPoint {
  x: number;
  y: number;
}
