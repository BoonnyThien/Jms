import React, { forwardRef, useState } from 'react';
import { useDraggable } from '../hooks/useDraggable';
import type {
  EditableStep,
  HotkeyBindings,
  MacroStepPayload,
  PlaybackInfo,
  PlaybackStatus,
  RunMode,
  StepAction,
} from '../types/macro';
import { HotkeySettings } from './HotkeySettings';

interface MacroPanelProps {
  steps: EditableStep[];
  runMode: RunMode;
  isRecording: boolean;
  playbackStatus: PlaybackStatus;
  isWebPreview?: boolean;
  playbackInfo: PlaybackInfo | null;
  hotkeys: HotkeyBindings;
  errorMessage: string | null;
  onDismissError: () => void;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onExecute: (steps: MacroStepPayload[]) => void;
  onPauseOrResume: () => void;
  onStopPlayback: () => void;
  onSave: (steps: MacroStepPayload[]) => void;
  onLoad: () => void;
  onAddPasteStep: () => void;
  onUpdateStep: (
    id: number,
    field: 'action' | 'x' | 'y' | 'delay',
    value: string | number,
  ) => void;
  onRemoveStep: (id: number) => void;
  onClearAll: () => void;
  onHotkeysChange: (nextHotkeys: HotkeyBindings) => void;
  onDraggingChange: (dragging: boolean) => void;
  onClosePanel: () => void;
}

const ACTION_OPTIONS: { value: StepAction; label: string }[] = [
  { value: 'single_click', label: 'Click' },
  { value: 'double_click', label: '2× Click' },
  { value: 'right_click', label: 'Chuột phải' },
  { value: 'pause_macro', label: 'Tạm dừng' },
  { value: 'paste_next_code', label: 'Dán mã' },
];

export function toExportSteps(steps: EditableStep[]): MacroStepPayload[] {
  return steps.map((step, index) => ({
    step: index + 1,
    name: step.name || `Step ${index + 1}`,
    action: step.action,
    x: Number.isFinite(step.x) ? Math.round(step.x) : 0,
    y: Number.isFinite(step.y) ? Math.round(step.y) : 0,
    delay: Number.isFinite(step.delay) ? Math.max(10, Math.round(step.delay)) : 10,
    press_duration: Number.isFinite(step.press_duration)
      ? Math.max(10, Math.round(step.press_duration))
      : 60,
  }));
}

export const MacroPanel = forwardRef<HTMLDivElement, MacroPanelProps>(
  function MacroPanel(
    {
      steps,
      runMode,
      isRecording,
      playbackStatus,
      isWebPreview = false,
      playbackInfo,
      hotkeys,
      errorMessage,
      onDismissError,
      onStartRecording,
      onStopRecording,
      onExecute,
      onPauseOrResume,
      onStopPlayback,
      onSave,
      onLoad,
      onAddPasteStep,
      onUpdateStep,
      onRemoveStep,
      onClearAll,
      onHotkeysChange,
      onDraggingChange,
      onClosePanel,
    },
    ref,
  ) {
    const [isCollapsed, setIsCollapsed] = useState(false);
    const [activeTab, setActiveTab] = useState<'steps' | 'hotkeys'>('steps');
    const { pos, startDrag } = useDraggable({
      initialPos: { x: 16, y: 76 },
      onDraggingChange,
    });

    const isPlaying = playbackStatus === 'running';
    const isPaused = playbackStatus === 'paused';
    const isBusy = isPlaying || isPaused;
    const isLocked = isRecording || isBusy;

    const progressPercent =
      playbackInfo && playbackInfo.total > 0
        ? (playbackInfo.current / playbackInfo.total) * 100
        : 0;

    const statusText = isRecording
      ? 'Đang ghi'
      : isPlaying
        ? 'Đang phát'
        : isPaused
          ? 'Tạm dừng'
          : 'Sẵn sàng';

    const statusDotClass = isRecording
      ? 'bg-rose-500 animate-pulse-rec'
      : isPlaying
        ? 'bg-amber-400 animate-pulse'
        : isPaused
          ? 'bg-amber-500'
          : 'bg-emerald-500';

    const statusBadgeClass = isRecording
      ? 'bg-rose-500/15 text-rose-400'
      : isBusy
        ? 'bg-amber-500/15 text-amber-400'
        : 'bg-white/5 text-white/30';

    const handleHeaderMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
      if ((event.target as HTMLElement).closest('button')) return;
      startDrag(event);
    };

    return (
      <div
        ref={ref}
        id="macro-panel"
        className={[
          'glass-card fixed rounded-2xl select-none z-[99999] transition-shadow duration-300 flex flex-col',
          isRecording
            ? 'ring-2 ring-rose-500/50 shadow-[0_0_30px_rgba(244,63,94,0.15)]'
            : '',
          isBusy
            ? 'ring-2 ring-amber-500/40 shadow-[0_0_30px_rgba(245,158,11,0.1)]'
            : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={{
          left: `${pos.x}px`,
          top: `${pos.y}px`,
          width: '440px',
          maxHeight: '540px',
        }}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        {/* ═══════ HEADER (Drag Handle) ═══════ */}
        <div
          className="flex items-center justify-between px-4 py-2.5 cursor-grab active:cursor-grabbing border-b border-white/5 flex-shrink-0"
          onMouseDown={handleHeaderMouseDown}
        >
          <div className="flex items-center gap-2">
            <div className={`w-2 h-2 rounded-full ${statusDotClass}`} />
            <span className="text-white/90 font-bold text-sm tracking-wide">
              Macro Panel
            </span>
            <span
              className={`text-[10px] px-2 py-0.5 rounded-full font-mono ${statusBadgeClass}`}
            >
              {statusText}
            </span>
            {isWebPreview && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full font-mono bg-indigo-500/20 text-indigo-300">
                Web Preview
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setIsCollapsed((prev) => !prev)}
              className="w-6 h-6 flex items-center justify-center rounded hover:bg-white/10 text-white/40 hover:text-white/70 transition-colors text-xs"
              aria-label={isCollapsed ? 'Mở rộng bảng' : 'Thu gọn bảng'}
            >
              {isCollapsed ? '▼' : '─'}
            </button>
            <button
              type="button"
              onClick={onClosePanel}
              className="w-6 h-6 flex items-center justify-center rounded hover:bg-white/10 text-white/40 hover:text-white/80 transition-colors text-xs"
              title="Ẩn bảng chính (dùng qua nút nổi)"
              aria-label="Đóng bảng chính"
            >
              ✕
            </button>
          </div>
        </div>

        {!isCollapsed && (
          <div className="flex flex-col overflow-hidden flex-1">
            {/* ═══════ TABS ═══════ */}
            <div className="flex items-center justify-between px-3 pt-2 pb-1.5 border-b border-white/5 flex-shrink-0">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setActiveTab('steps')}
                  className={[
                    'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all',
                    activeTab === 'steps'
                      ? 'bg-white/10 text-white'
                      : 'text-white/45 hover:text-white/80',
                  ].join(' ')}
                >
                  Bước Macro ({steps.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('hotkeys')}
                  className={[
                    'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all',
                    activeTab === 'hotkeys'
                      ? 'bg-indigo-500/25 text-indigo-200'
                      : 'text-white/45 hover:text-white/80',
                  ].join(' ')}
                >
                  ⌨ Phím tắt
                </button>
              </div>
              <span
                className={[
                  'text-[10px] px-2 py-0.5 rounded-full font-medium',
                  runMode === 'code_paste'
                    ? 'bg-indigo-500/20 text-indigo-300'
                    : 'bg-emerald-500/15 text-emerald-300',
                ].join(' ')}
              >
                {runMode === 'code_paste' ? '📋 Dán mã 12 số' : '🎯 Click vị trí'}
              </span>
            </div>

            {activeTab === 'hotkeys' ? (
              <HotkeySettings
                hotkeys={hotkeys}
                disabled={isLocked}
                onChange={onHotkeysChange}
              />
            ) : (
              <>
                {/* ═══════ CONTROLS BAR ═══════ */}
                <div className="flex items-center gap-1.5 px-3 py-2 border-b border-white/5 flex-shrink-0">
                  <button
                    type="button"
                    onClick={isRecording ? onStopRecording : onStartRecording}
                    disabled={isBusy}
                    className={[
                      'ctrl-btn flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all',
                      isRecording
                        ? 'bg-rose-500/25 text-rose-300 hover:bg-rose-500/35 animate-pulse-rec'
                        : isBusy
                          ? 'bg-white/5 text-white/20 cursor-not-allowed'
                          : 'bg-rose-500/10 text-rose-400/80 hover:bg-rose-500/20 hover:text-rose-300',
                    ].join(' ')}
                  >
                    <span>{isRecording ? '⏹' : '🔴'}</span>
                    <span>{isRecording ? 'Dừng' : 'Ghi'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      isBusy
                        ? onPauseOrResume()
                        : onExecute(toExportSteps(steps))
                    }
                    disabled={(!isBusy && steps.length === 0) || isRecording}
                    className={[
                      'ctrl-btn flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all',
                      isPlaying
                        ? 'bg-amber-500/25 text-amber-300 hover:bg-amber-500/35'
                        : isPaused
                          ? 'bg-emerald-500/25 text-emerald-300 hover:bg-emerald-500/35'
                          : steps.length === 0 || isRecording
                            ? 'bg-white/5 text-white/20 cursor-not-allowed'
                            : 'bg-emerald-500/10 text-emerald-400/80 hover:bg-emerald-500/20 hover:text-emerald-300',
                    ].join(' ')}
                  >
                    <span>{isPlaying ? '⏸' : '▶️'}</span>
                    <span>
                      {isPlaying
                        ? 'Tạm dừng'
                        : isPaused
                          ? 'Tiếp tục'
                          : 'Phát'}
                    </span>
                  </button>

                  {isBusy && (
                    <button
                      type="button"
                      onClick={onStopPlayback}
                      className="ctrl-btn flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-500/20 text-rose-300 hover:bg-rose-500/30"
                    >
                      <span>⏹</span>
                      <span>Dừng</span>
                    </button>
                  )}

                  {runMode === 'code_paste' && (
                    <button
                      type="button"
                      onClick={onAddPasteStep}
                      disabled={isLocked}
                      className="ctrl-btn px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/25 disabled:opacity-30 disabled:cursor-not-allowed"
                      title="Thêm bước lấy mã từ List 1 và dán Ctrl+V"
                    >
                      + Dán mã
                    </button>
                  )}

                  <div className="flex-1" />

                  <button
                    type="button"
                    onClick={() => onSave(toExportSteps(steps))}
                    disabled={steps.length === 0}
                    className={[
                      'ctrl-btn px-2 py-1.5 rounded-lg text-xs transition-all',
                      steps.length === 0
                        ? 'bg-white/5 text-white/15 cursor-not-allowed'
                        : 'bg-white/5 text-white/50 hover:bg-sky-500/15 hover:text-sky-300',
                    ].join(' ')}
                    title="Lưu macro"
                  >
                    💾
                  </button>

                  <button
                    type="button"
                    onClick={onLoad}
                    disabled={isLocked}
                    className={[
                      'ctrl-btn px-2 py-1.5 rounded-lg text-xs transition-all',
                      isLocked
                        ? 'bg-white/5 text-white/15 cursor-not-allowed'
                        : 'bg-white/5 text-white/50 hover:bg-violet-500/15 hover:text-violet-300',
                    ].join(' ')}
                    title="Tải macro"
                  >
                    📂
                  </button>

                  <button
                    type="button"
                    onClick={onClearAll}
                    disabled={steps.length === 0 || isLocked}
                    className={[
                      'ctrl-btn px-2 py-1.5 rounded-lg text-xs transition-all',
                      steps.length === 0 || isLocked
                        ? 'bg-white/5 text-white/15 cursor-not-allowed'
                        : 'bg-white/5 text-white/50 hover:bg-rose-500/15 hover:text-rose-300',
                    ].join(' ')}
                    title="Xóa tất cả bước"
                  >
                    🗑️
                  </button>
                </div>

                {errorMessage && (
                  <div className="mx-3 mt-2 px-2.5 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-200 text-[11px] flex items-center justify-between gap-2">
                    <span className="truncate" title={errorMessage}>
                      {errorMessage}
                    </span>
                    <button
                      type="button"
                      onClick={onDismissError}
                      className="text-rose-300 hover:text-white text-xs flex-shrink-0"
                      aria-label="Đóng thông báo lỗi"
                    >
                      ✕
                    </button>
                  </div>
                )}

                {/* ═══════ TABLE HEADER ═══════ */}
                <div className="grid grid-cols-[28px_88px_1fr_1fr_76px_28px] gap-1 px-3 py-1.5 text-[10px] text-white/30 font-semibold uppercase tracking-wider border-b border-white/5 flex-shrink-0">
                  <span className="text-center">#</span>
                  <span className="text-center">Loại</span>
                  <span className="text-center">X</span>
                  <span className="text-center">Y</span>
                  <span className="text-center">Delay</span>
                  <span />
                </div>

                {/* ═══════ STEP ROWS ═══════ */}
                <div className="step-list flex-1 overflow-y-auto min-h-0">
                  {steps.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-10 text-white/20">
                      <span className="text-3xl mb-2">🎯</span>
                      <span className="text-xs">Chưa có bước nào</span>
                      <span className="text-[10px] mt-1 text-white/15">
                        Nhấn 🔴 Ghi rồi click vào màn hình
                      </span>
                    </div>
                  ) : (
                    <div>
                      {steps.map((step, index) => {
                        const isActiveStep =
                          isBusy &&
                          playbackInfo !== null &&
                          playbackInfo.current === index + 1;
                        const needsCoords =
                          step.action !== 'pause_macro' &&
                          step.action !== 'paste_next_code';

                        return (
                          <div
                            key={step.id}
                            className={[
                              'grid grid-cols-[28px_88px_1fr_1fr_76px_28px] gap-1 items-center px-3 py-1 border-b border-white/[0.03] group hover:bg-white/[0.03] transition-colors',
                              isActiveStep
                                ? 'bg-emerald-500/5 border-l-2 border-l-emerald-400/40'
                                : '',
                            ]
                              .filter(Boolean)
                              .join(' ')}
                          >
                            <span className="text-center text-[11px] text-white/30 font-mono">
                              {index + 1}
                            </span>

                            <select
                              value={step.action}
                              disabled={isLocked}
                              onChange={(event) =>
                                onUpdateStep(
                                  step.id,
                                  'action',
                                  event.target.value,
                                )
                              }
                              className="step-input text-[10px] px-1 cursor-pointer bg-[#141422]"
                            >
                              {ACTION_OPTIONS.map((opt) => (
                                <option
                                  key={opt.value}
                                  value={opt.value}
                                  disabled={
                                    opt.value === 'paste_next_code' &&
                                    runMode !== 'code_paste'
                                  }
                                >
                                  {opt.label}
                                </option>
                              ))}
                            </select>

                            {needsCoords ? (
                              <>
                                <input
                                  type="number"
                                  value={Number.isFinite(step.x) ? step.x : 0}
                                  disabled={isLocked}
                                  onChange={(event) =>
                                    onUpdateStep(
                                      step.id,
                                      'x',
                                      Number(event.target.value),
                                    )
                                  }
                                  className="step-input"
                                />
                                <input
                                  type="number"
                                  value={Number.isFinite(step.y) ? step.y : 0}
                                  disabled={isLocked}
                                  onChange={(event) =>
                                    onUpdateStep(
                                      step.id,
                                      'y',
                                      Number(event.target.value),
                                    )
                                  }
                                  className="step-input"
                                />
                              </>
                            ) : (
                              <span className="col-span-2 text-center text-[10px] text-indigo-300/60 font-mono">
                                {step.action === 'paste_next_code'
                                  ? 'Clipboard List 1'
                                  : 'Chờ tiếp tục'}
                              </span>
                            )}

                            <input
                              type="number"
                              value={
                                Number.isFinite(step.delay) ? step.delay : 10
                              }
                              disabled={isLocked}
                              min={10}
                              step={100}
                              onChange={(event) =>
                                onUpdateStep(
                                  step.id,
                                  'delay',
                                  Number(event.target.value),
                                )
                              }
                              className="step-input"
                            />

                            <button
                              type="button"
                              onClick={() => onRemoveStep(step.id)}
                              disabled={isLocked}
                              className={[
                                'w-6 h-6 flex items-center justify-center rounded text-white/15 hover:bg-rose-500/20 hover:text-rose-400 transition-all opacity-0 group-hover:opacity-100',
                                isLocked ? 'cursor-not-allowed' : '',
                              ]
                                .filter(Boolean)
                                .join(' ')}
                              title="Xóa bước"
                            >
                              ✕
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* ═══════ PLAYBACK PROGRESS ═══════ */}
                {isBusy && playbackInfo && (
                  <div className="px-3 py-2 border-t border-white/5 flex-shrink-0">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-amber-300 text-[10px] font-medium">
                        {isPaused ? 'Đang tạm dừng...' : 'Đang phát...'}
                      </span>
                      <span className="text-amber-300/60 text-[10px] font-mono">
                        {playbackInfo.current} / {playbackInfo.total}
                      </span>
                    </div>
                    <div className="w-full h-1 bg-white/5 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-amber-400 to-orange-400 rounded-full transition-all duration-200"
                        style={{ width: `${progressPercent}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* ═══════ FOOTER ═══════ */}
                <div className="px-3 py-2 border-t border-white/5 flex items-center justify-between flex-shrink-0">
                  <span className="text-[10px] text-white/25 font-mono">
                    {steps.length} bước
                  </span>
                  <span className="text-[10px] text-white/20">
                    Phát: {hotkeys.playPause || '—'} · Dừng:{' '}
                    {hotkeys.emergencyStop || '—'}
                  </span>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    );
  },
);
