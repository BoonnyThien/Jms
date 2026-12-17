import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react';
import { useFloatingSnap } from '../hooks/useFloatingSnap';
import type {
  EditableStep,
  ElevationStatus,
  HotkeyBindings,
  HotkeyConflict,
  MacroHistoryItem,
  MacroStepPayload,
  PasteMode,
  PlaybackInfo,
  PlaybackStatus,
  Point2D,
  RunMode,
  SnapGuideLines,
  StepAction,
} from '../types/macro';
import { isNoneKeyCombo, normalizeAccelerator } from '../utils/hotkeys';
import { HistorySettings } from './HistorySettings';
import { HotkeySettings } from './HotkeySettings';
import { KeyComboChip } from './KeyComboChip';

interface MacroPanelProps {
  pos: Point2D;
  collapsed: boolean;
  snapEnabled: boolean;
  peerRefs?: React.RefObject<HTMLDivElement | null>[];
  steps: EditableStep[];
  runMode: RunMode;
  isRecording: boolean;
  playbackStatus: PlaybackStatus;
  isWebPreview?: boolean;
  playbackInfo: PlaybackInfo | null;
  hotkeys: HotkeyBindings;
  conflicts: HotkeyConflict[];
  history: MacroHistoryItem[];
  activeHistoryId: string | null;
  elevationStatus: ElevationStatus | null;
  errorMessage: string | null;
  onDismissError: () => void;
  onRelaunchAsAdmin: () => void;
  onCreateHistory: (name: string) => void;
  onSelectHistory: (id: string) => void;
  onRenameHistory: (id: string, nextName: string) => void;
  onDeleteHistory: (id: string) => void;
  onPositionChange: (pos: Point2D) => void;
  onToggleCollapsed: () => void;
  onToggleSnap: (enabled: boolean) => void;
  onSnapGuidesChange?: (guides: SnapGuideLines | null) => void;
  onStartRecording: () => void;
  onStopRecording: () => void;
  onExecute: (steps: MacroStepPayload[]) => void;
  onPauseOrResume: () => void;
  onStopPlayback: () => void;
  onSave: (steps: MacroStepPayload[]) => void;
  onLoad: () => void;
  onInsertStep: (action: StepAction, atIndex?: number) => void;
  onDuplicateStep: (id: number) => void;
  onReorderStep: (fromIndex: number, toIndex: number) => void;
  onUpdateStep: (
    id: number,
    patch: Partial<
      Pick<
        EditableStep,
        'action' | 'x' | 'y' | 'delay' | 'keyCombo' | 'pasteMode' | 'afterPasteKey'
      >
    >,
  ) => void;
  onRemoveStep: (id: number) => void;
  onClearAll: () => void;
  onHotkeysChange: (nextHotkeys: HotkeyBindings) => void;
  onCapturingKeyChange?: (capturing: boolean) => void;
  onDraggingChange: (dragging: boolean) => void;
  onClosePanel: () => void;
}

const ACTION_OPTIONS: { value: StepAction; label: string }[] = [
  { value: 'single_click', label: 'Click' },
  { value: 'double_click', label: '2× Click' },
  { value: 'right_click', label: 'Chuột phải' },
  { value: 'key_press', label: 'Phím ấn' },
  { value: 'paste_next_code', label: 'Dán mã' },
  { value: 'pause_macro', label: 'Tạm dừng' },
];

const PALETTE_BLOCKS: { action: StepAction; label: string; badge: string }[] = [
  { action: 'single_click', label: 'Click', badge: '🎯' },
  { action: 'double_click', label: '2× Click', badge: '2×' },
  { action: 'right_click', label: 'Chuột phải', badge: '🖱' },
  { action: 'paste_next_code', label: 'Dán mã', badge: '📋' },
  { action: 'key_press', label: 'Phím ấn', badge: '⌨' },
  { action: 'pause_macro', label: 'Tạm dừng', badge: '⏸' },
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
    keyCombo: step.keyCombo || 'Enter',
    pasteMode: step.pasteMode || 'ctrl_v_safe',
    afterPasteKey: step.afterPasteKey ?? 'Enter',
  }));
}

export const MacroPanel = forwardRef<HTMLDivElement, MacroPanelProps>(
  function MacroPanel(
    {
      pos: initialPos,
      collapsed: isCollapsed,
      snapEnabled,
      peerRefs = [],
      steps,
      runMode,
      isRecording,
      playbackStatus,
      isWebPreview = false,
      playbackInfo,
      hotkeys,
      conflicts,
      elevationStatus,
      errorMessage,
      onDismissError,
      onRelaunchAsAdmin,
      onPositionChange,
      onToggleCollapsed,
      onToggleSnap,
      onSnapGuidesChange,
      onStartRecording,
      onStopRecording,
      onExecute,
      onPauseOrResume,
      onStopPlayback,
      onSave,
      onLoad,
      onInsertStep,
      onDuplicateStep,
      onReorderStep,
      onUpdateStep,
      onRemoveStep,
      onClearAll,
      onHotkeysChange,
      onCapturingKeyChange,
      onDraggingChange,
      onClosePanel,
      history,
      activeHistoryId,
      onCreateHistory,
      onSelectHistory,
      onRenameHistory,
      onDeleteHistory,
    },
    forwardedRef,
  ) {
    const localRef = useRef<HTMLDivElement>(null);
    useImperativeHandle(forwardedRef, () => localRef.current as HTMLDivElement);

    const { pos, startDrag } = useFloatingSnap({
      initialPos,
      selfRef: localRef,
      peerRefs,
      snapEnabled,
      onDraggingChange,
      onPositionChange,
      onSnapGuidesChange,
    });

    const [activeTab, setActiveTab] = useState<'steps' | 'hotkeys' | 'history'>('steps');
    const [adminWarningDismissed, setAdminWarningDismissed] = useState(false);

    // Drag state for row reordering & palette block drop-insert
    const stepListRef = useRef<HTMLDivElement>(null);
    const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
    const [dragRowIndex, setDragRowIndex] = useState<number | null>(null);
    const dragRowIndexRef = useRef<number | null>(null);
    const [dragPaletteBlock, setDragPaletteBlock] = useState<{
      action: StepAction;
      label: string;
      startX: number;
      startY: number;
    } | null>(null);
    const dragPaletteBlockRef = useRef<{
      action: StepAction;
      label: string;
      startX: number;
      startY: number;
    } | null>(null);
    const [dragCursor, setDragCursor] = useState<Point2D>({ x: 0, y: 0 });
    const [dropIndex, setDropIndex] = useState<number | null>(null);
    const dropIndexRef = useRef<number | null>(null);
    const dragMovedRef = useRef(false);

    const updateDropIndex = useCallback((next: number | null) => {
      dropIndexRef.current = next;
      setDropIndex(next);
    }, []);

    const updateDragRowIndex = useCallback((next: number | null) => {
      dragRowIndexRef.current = next;
      setDragRowIndex(next);
    }, []);

    const updateDragPaletteBlock = useCallback(
      (
        next: {
          action: StepAction;
          label: string;
          startX: number;
          startY: number;
        } | null,
      ) => {
        dragPaletteBlockRef.current = next;
        setDragPaletteBlock(next);
      },
      [],
    );

    const isPlaying = playbackStatus === 'running';
    const isPaused = playbackStatus === 'paused';
    const isBusy = isPlaying || isPaused;
    // IMPORTANT: PAUSED unlocks editing steps, delays, keys, and buttons!
    const isEditLocked = isRecording || isPlaying;

    const progressPercent =
      playbackInfo && playbackInfo.total > 0
        ? (playbackInfo.current / playbackInfo.total) * 100
        : 0;

    const statusText = isRecording
      ? 'Đang ghi'
      : isPlaying
        ? 'Đang phát'
        : isPaused
          ? 'Tạm dừng (Có thể sửa)'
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
        ? 'bg-amber-500/15 text-amber-300'
        : 'bg-white/5 text-white/35';

    const computeDropIndex = useCallback(
      (clientX: number, clientY: number, allowOutside = false): number | null => {
        const container = stepListRef.current;
        if (!container) return null;
        const box = container.getBoundingClientRect();
        const insideX = clientX >= box.left - 24 && clientX <= box.right + 24;
        const insideY = clientY >= box.top - 24 && clientY <= box.bottom + 24;
        if (!allowOutside && (!insideX || !insideY)) {
          return null;
        }

        for (let i = 0; i < steps.length; i += 1) {
          const rowEl = rowRefs.current[i];
          if (!rowEl) continue;
          const rect = rowEl.getBoundingClientRect();
          const midY = rect.top + rect.height / 2;
          if (clientY < midY) {
            return i;
          }
        }
        return steps.length;
      },
      [steps.length],
    );

    const computeDropIndexRef = useRef(computeDropIndex);
    computeDropIndexRef.current = computeDropIndex;
    const onReorderStepRef = useRef(onReorderStep);
    onReorderStepRef.current = onReorderStep;
    const onInsertStepRef = useRef(onInsertStep);
    onInsertStepRef.current = onInsertStep;
    const onDraggingChangeRef = useRef(onDraggingChange);
    onDraggingChangeRef.current = onDraggingChange;

    // Permanent window pointer listeners so fast clicks (< 1 frame) never miss pointerup
    useEffect(() => {
      const handleMove = (event: PointerEvent) => {
        if (dragRowIndexRef.current !== null) {
          setDragCursor({ x: event.clientX, y: event.clientY });
          updateDropIndex(
            computeDropIndexRef.current(event.clientX, event.clientY, true),
          );
          return;
        }

        const palette = dragPaletteBlockRef.current;
        if (palette) {
          const dist = Math.hypot(
            event.clientX - palette.startX,
            event.clientY - palette.startY,
          );
          if (dist > 5) {
            dragMovedRef.current = true;
          }
          setDragCursor({ x: event.clientX, y: event.clientY });
          if (dragMovedRef.current) {
            updateDropIndex(
              computeDropIndexRef.current(event.clientX, event.clientY, false),
            );
          }
        }
      };

      const handleUp = (event: PointerEvent) => {
        const fromRow = dragRowIndexRef.current;
        if (fromRow !== null) {
          const currentDrop = dropIndexRef.current;
          if (currentDrop !== null && currentDrop !== fromRow) {
            const target = currentDrop > fromRow ? currentDrop - 1 : currentDrop;
            if (target !== fromRow) {
              onReorderStepRef.current(fromRow, target);
            }
          }
          updateDragRowIndex(null);
          updateDropIndex(null);
          onDraggingChangeRef.current(false);
          return;
        }

        const palette = dragPaletteBlockRef.current;
        if (palette) {
          if (!dragMovedRef.current) {
            onInsertStepRef.current(palette.action);
          } else {
            const finalIdx = computeDropIndexRef.current(
              event.clientX,
              event.clientY,
              false,
            );
            if (finalIdx !== null) {
              onInsertStepRef.current(palette.action, finalIdx);
            }
          }
          updateDragPaletteBlock(null);
          updateDropIndex(null);
          dragMovedRef.current = false;
          onDraggingChangeRef.current(false);
        }
      };

      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
      window.addEventListener('pointercancel', handleUp);

      return () => {
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
        window.removeEventListener('pointercancel', handleUp);
      };
    }, [updateDropIndex, updateDragPaletteBlock, updateDragRowIndex]);

    const handleHeaderMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
      if ((event.target as HTMLElement).closest('button')) return;
      startDrag(event);
    };

    const showAdminBanner =
      elevationStatus?.supported &&
      !elevationStatus.isElevated &&
      !adminWarningDismissed;

    const playAccNorm = normalizeAccelerator(hotkeys.playPause);

    return (
      <>
        <div
          ref={localRef}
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
            width: '520px',
            maxHeight: '610px',
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {/* ═══════ HEADER (Drag Handle) ═══════ */}
          <div
            className="flex items-center justify-between px-4 py-2.5 cursor-grab active:cursor-grabbing border-b border-white/5 flex-shrink-0"
            onMouseDown={handleHeaderMouseDown}
          >
            <div className="flex items-center gap-2 min-w-0">
              <div className={`w-2 h-2 rounded-full flex-shrink-0 ${statusDotClass}`} />
              <span className="text-white/90 font-bold text-sm tracking-wide">
                Macro Panel
              </span>
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-mono truncate ${statusBadgeClass}`}
              >
                {statusText}
              </span>
              {isWebPreview && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full font-mono bg-indigo-500/20 text-indigo-300">
                  Web Preview
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 flex-shrink-0">
              <button
                type="button"
                onClick={() => onToggleSnap(!snapEnabled)}
                className={[
                  'px-1.5 h-6 flex items-center justify-center rounded text-[10px] transition-colors',
                  snapEnabled
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-400/30'
                    : 'bg-white/5 text-white/35 hover:text-white/70',
                ].join(' ')}
                title="Bật / Tắt tự hít dính cạnh khi kéo panel"
              >
                🧲 Snap
              </button>
              <button
                type="button"
                onClick={onToggleCollapsed}
                className="w-6 h-6 flex items-center justify-center rounded hover:bg-white/10 text-white/40 hover:text-white/70 transition-colors text-xs"
                aria-label={isCollapsed ? 'Mở rộng bảng' : 'Thu gọn bảng'}
              >
                {isCollapsed ? '▼' : '─'}
              </button>
              <button
                type="button"
                onClick={onClosePanel}
                className="w-6 h-6 flex items-center justify-center rounded hover:bg-white/10 text-white/40 hover:text-white/80 transition-colors text-xs"
                title="Ẩn bảng chính (mở lại qua nút ⚙ trên thanh nổi)"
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
                      'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all flex items-center gap-1',
                      activeTab === 'hotkeys'
                        ? 'bg-indigo-500/25 text-indigo-200'
                        : 'text-white/45 hover:text-white/80',
                    ].join(' ')}
                  >
                    <span>⌨ Phím tắt</span>
                    {conflicts.length > 0 && (
                      <span className="w-2 h-2 rounded-full bg-amber-400" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('history')}
                    className={[
                      'px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all flex items-center gap-1',
                      activeTab === 'history'
                        ? 'bg-sky-500/25 text-sky-200'
                        : 'text-white/45 hover:text-white/80',
                    ].join(' ')}
                  >
                    <span>🕘 Lịch sử ({history.length})</span>
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  {elevationStatus?.supported && (
                    <span
                      className={[
                        'text-[10px] px-2 py-0.5 rounded-full font-mono',
                        elevationStatus.isElevated
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-amber-500/15 text-amber-300',
                      ].join(' ')}
                    >
                      {elevationStatus.isElevated ? '🛡 Admin' : '⚠ User'}
                    </span>
                  )}
                  <span
                    className={[
                      'text-[10px] px-2 py-0.5 rounded-full font-medium',
                      runMode === 'code_paste'
                        ? 'bg-indigo-500/20 text-indigo-300'
                        : 'bg-emerald-500/15 text-emerald-300',
                    ].join(' ')}
                  >
                    {runMode === 'code_paste'
                      ? '📋 Dán mã 12 số'
                      : '🎯 Click vị trí'}
                  </span>
                </div>
              </div>

              {activeTab === 'hotkeys' ? (
                <HotkeySettings
                  hotkeys={hotkeys}
                  disabled={isEditLocked}
                  conflicts={conflicts}
                  onChange={onHotkeysChange}
                  onCapturingChange={onCapturingKeyChange}
                />
              ) : activeTab === 'history' ? (
                <HistorySettings
                  items={history}
                  activeId={activeHistoryId}
                  disabled={isEditLocked}
                  onCreateNew={(name) => {
                    onCreateHistory(name);
                    setActiveTab('steps');
                  }}
                  onSelect={(id) => {
                    onSelectHistory(id);
                    setActiveTab('steps');
                  }}
                  onRename={onRenameHistory}
                  onDelete={onDeleteHistory}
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
                        className="ctrl-btn flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-rose-500/25 text-rose-200 hover:bg-rose-500/40 border border-rose-400/30"
                        title="Ngắt khẩn cấp ngay lập tức"
                      >
                        <span>⏹</span>
                        <span>Ngắt hẳn</span>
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
                      disabled={isEditLocked}
                      className={[
                        'ctrl-btn px-2 py-1.5 rounded-lg text-xs transition-all',
                        isEditLocked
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
                      disabled={steps.length === 0 || isEditLocked}
                      className={[
                        'ctrl-btn px-2 py-1.5 rounded-lg text-xs transition-all',
                        steps.length === 0 || isEditLocked
                          ? 'bg-white/5 text-white/15 cursor-not-allowed'
                          : 'bg-white/5 text-white/50 hover:bg-rose-500/15 hover:text-rose-300',
                      ].join(' ')}
                      title="Xóa tất cả bước"
                    >
                      🗑️
                    </button>
                  </div>

                  {/* ═══════ DRAGGABLE COMMAND PALETTE ═══════ */}
                  <div className="px-3 py-1.5 border-b border-white/5 flex items-center gap-1 flex-wrap bg-white/[0.015] flex-shrink-0">
                    <span className="text-[10px] text-white/35 mr-1">
                      Kéo/Bấm chèn:
                    </span>
                    {PALETTE_BLOCKS.map((block) => {
                      const pasteDisabled =
                        block.action === 'paste_next_code' &&
                        runMode !== 'code_paste';
                      const blockDisabled = isEditLocked || pasteDisabled;
                      return (
                        <button
                          key={block.action}
                          type="button"
                          disabled={blockDisabled}
                          onPointerDown={(event) => {
                            if (blockDisabled || event.button !== 0) return;
                            event.preventDefault();
                            dragMovedRef.current = false;
                            onDraggingChange(true);
                            setDragCursor({ x: event.clientX, y: event.clientY });
                            updateDragPaletteBlock({
                              action: block.action,
                              label: block.label,
                              startX: event.clientX,
                              startY: event.clientY,
                            });
                          }}
                          className={[
                            'px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors flex items-center gap-1',
                            blockDisabled
                              ? 'bg-white/[0.02] text-white/20 border-white/5 cursor-not-allowed'
                              : 'bg-indigo-500/10 text-indigo-200 border-indigo-400/25 hover:bg-indigo-500/25 cursor-grab active:cursor-grabbing',
                          ].join(' ')}
                          title={
                            pasteDisabled
                              ? 'Chuyển sang chế độ Dán mã để dùng khối này'
                              : `Bấm để thêm cuối bảng hoặc kéo thả vào vị trí bất kỳ`
                          }
                        >
                          <span>{block.badge}</span>
                          <span>{block.label}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* ═══════ WARNINGS / ERRORS ═══════ */}
                  {showAdminBanner && (
                    <div className="mx-3 mt-2 px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-400/35 text-amber-100 text-[11px] flex items-center justify-between gap-2 flex-shrink-0">
                      <span className="leading-snug">
                        ⚠ Chưa chạy quyền Administrator — app .exe quyền Admin (vd J&amp;T JMS PC) có thể chặn dán/click.
                      </span>
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button
                          type="button"
                          onClick={onRelaunchAsAdmin}
                          className="px-2 py-0.5 rounded bg-amber-400/25 hover:bg-amber-400/40 text-amber-100 font-semibold text-[10px] border border-amber-300/40"
                        >
                          Chạy Admin
                        </button>
                        <button
                          type="button"
                          onClick={() => setAdminWarningDismissed(true)}
                          className="text-amber-200/60 hover:text-white text-xs px-1"
                          aria-label="Ẩn cảnh báo Admin"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  )}

                  {conflicts.length > 0 && (
                    <div className="mx-3 mt-2 px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[10px] flex-shrink-0">
                      ⚠ {conflicts[0].reason}. Khi đang chạy, app tự tạm tắt lắng nghe hotkey Phát ({hotkeys.playPause}) để chống lặp vô hạn.
                    </div>
                  )}

                  {errorMessage && (
                    <div className="mx-3 mt-2 px-2.5 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-200 text-[11px] flex items-center justify-between gap-2 flex-shrink-0">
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
                  <div className="grid grid-cols-[38px_86px_1fr_58px_62px] gap-1 px-3 py-1.5 text-[10px] text-white/30 font-semibold uppercase tracking-wider border-b border-white/5 flex-shrink-0">
                    <span className="text-center">#</span>
                    <span className="text-center">Loại</span>
                    <span className="text-center">Tọa độ / Phím</span>
                    <span className="text-center">Delay</span>
                    <span className="text-center">Thao tác</span>
                  </div>

                  {/* ═══════ STEP ROWS ═══════ */}
                  <div
                    ref={stepListRef}
                    className="step-list flex-1 overflow-y-auto min-h-[120px] relative"
                  >
                    {steps.length === 0 ? (
                      <div
                        className={[
                          'flex flex-col items-center justify-center py-10 text-white/25 transition-colors',
                          dropIndex !== null ? 'bg-indigo-500/10 text-indigo-200' : '',
                        ].join(' ')}
                      >
                        <span className="text-3xl mb-2">🎯</span>
                        <span className="text-xs">Chưa có bước nào</span>
                        <span className="text-[10px] mt-1 text-white/20">
                          Nhấn 🔴 Ghi hoặc kéo khối lệnh phía trên thả vào đây
                        </span>
                      </div>
                    ) : (
                      <div className="py-0.5">
                        {steps.map((step, index) => {
                          const isActiveStep =
                            isBusy &&
                            playbackInfo !== null &&
                            playbackInfo.current === index + 1;
                          const isClickAction =
                            step.action === 'single_click' ||
                            step.action === 'double_click' ||
                            step.action === 'right_click';
                          const keyConflict =
                            step.action === 'key_press' &&
                            playAccNorm !== '' &&
                            normalizeAccelerator(step.keyCombo || 'Enter') ===
                              playAccNorm;
                          const afterPasteConflict =
                            step.action === 'paste_next_code' &&
                            playAccNorm !== '' &&
                            !isNoneKeyCombo(step.afterPasteKey) &&
                            normalizeAccelerator(step.afterPasteKey) ===
                              playAccNorm;

                          return (
                            <React.Fragment key={step.id}>
                              {dropIndex === index && (
                                <div className="h-0.5 mx-2 bg-indigo-400 shadow-[0_0_8px_rgba(129,140,248,0.9)] rounded-full my-0.5" />
                              )}
                              <div
                                ref={(el) => {
                                  rowRefs.current[index] = el;
                                }}
                                className={[
                                  'grid grid-cols-[38px_86px_1fr_58px_62px] gap-1 items-center px-3 py-1 border-b border-white/[0.03] group hover:bg-white/[0.03] transition-colors',
                                  isActiveStep
                                    ? 'bg-emerald-500/10 border-l-2 border-l-emerald-400/60'
                                    : '',
                                  dragRowIndex === index ? 'opacity-40 bg-indigo-500/10' : '',
                                ]
                                  .filter(Boolean)
                                  .join(' ')}
                              >
                                {/* Drag handle + # */}
                                <div className="flex items-center justify-center gap-0.5">
                                  <button
                                    type="button"
                                    disabled={isEditLocked}
                                    onPointerDown={(event) => {
                                      if (isEditLocked || event.button !== 0) return;
                                      event.preventDefault();
                                      event.stopPropagation();
                                      onDraggingChange(true);
                                      updateDragRowIndex(index);
                                      updateDropIndex(index);
                                      setDragCursor({
                                        x: event.clientX,
                                        y: event.clientY,
                                      });
                                    }}
                                    className={[
                                      'text-[11px] leading-none px-0.5 text-white/30 hover:text-white/80',
                                      isEditLocked
                                        ? 'cursor-not-allowed opacity-30'
                                        : 'cursor-grab active:cursor-grabbing',
                                    ].join(' ')}
                                    title="Kéo để đổi thứ tự bước"
                                  >
                                    ⋮⋮
                                  </button>
                                  <span className="text-[11px] text-white/45 font-mono">
                                    {index + 1}
                                  </span>
                                </div>

                                {/* Step Action */}
                                <select
                                  value={step.action}
                                  disabled={isEditLocked}
                                  onChange={(event) => {
                                    const nextAction = event.target
                                      .value as StepAction;
                                    onUpdateStep(step.id, {
                                      action: nextAction,
                                      keyCombo:
                                        nextAction === 'key_press'
                                          ? step.keyCombo || 'Enter'
                                          : step.keyCombo,
                                      afterPasteKey:
                                        nextAction === 'paste_next_code'
                                          ? step.afterPasteKey ?? 'Enter'
                                          : step.afterPasteKey,
                                    });
                                  }}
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

                                {/* Coordinates / Paste / Key Config */}
                                {isClickAction ? (
                                  <div className="grid grid-cols-2 gap-1">
                                    <input
                                      type="number"
                                      value={Number.isFinite(step.x) ? step.x : 0}
                                      disabled={isEditLocked}
                                      onChange={(event) =>
                                        onUpdateStep(step.id, {
                                          x: Number(event.target.value),
                                        })
                                      }
                                      className="step-input"
                                      aria-label="X"
                                    />
                                    <input
                                      type="number"
                                      value={Number.isFinite(step.y) ? step.y : 0}
                                      disabled={isEditLocked}
                                      onChange={(event) =>
                                        onUpdateStep(step.id, {
                                          y: Number(event.target.value),
                                        })
                                      }
                                      className="step-input"
                                      aria-label="Y"
                                    />
                                  </div>
                                ) : step.action === 'key_press' ? (
                                  <div className="flex items-center justify-center">
                                    <KeyComboChip
                                      value={step.keyCombo || 'Enter'}
                                      disabled={isEditLocked}
                                      warning={keyConflict}
                                      onCapturingChange={onCapturingKeyChange}
                                      onChange={(keyCombo) =>
                                        onUpdateStep(step.id, { keyCombo })
                                      }
                                    />
                                  </div>
                                ) : step.action === 'paste_next_code' ? (
                                  <div className="flex items-center gap-1 min-w-0">
                                    <select
                                      value={step.pasteMode || 'ctrl_v_safe'}
                                      disabled={isEditLocked}
                                      onChange={(event) =>
                                        onUpdateStep(step.id, {
                                          pasteMode: event.target
                                            .value as PasteMode,
                                        })
                                      }
                                      className="step-input text-[10px] px-1 cursor-pointer bg-[#141422] flex-1 min-w-0"
                                      title="Chế độ dán mã"
                                    >
                                      <option value="ctrl_v_safe">
                                        Ctrl+V an toàn
                                      </option>
                                      <option value="type_text">
                                        Gõ trực tiếp
                                      </option>
                                    </select>
                                    <span className="text-[9px] text-white/40 flex-shrink-0">
                                      Sau:
                                    </span>
                                    <KeyComboChip
                                      value={step.afterPasteKey ?? 'Enter'}
                                      disabled={isEditLocked}
                                      allowNone
                                      compact
                                      warning={afterPasteConflict}
                                      title="Phím nhấn tự động ngay sau khi dán xong mã"
                                      onCapturingChange={onCapturingKeyChange}
                                      onChange={(afterPasteKey) =>
                                        onUpdateStep(step.id, { afterPasteKey })
                                      }
                                    />
                                  </div>
                                ) : (
                                  <span className="text-center text-[10px] text-amber-300/75 font-mono">
                                    Chờ tiếp tục
                                  </span>
                                )}

                                {/* Delay */}
                                <input
                                  type="number"
                                  value={
                                    Number.isFinite(step.delay) ? step.delay : 10
                                  }
                                  disabled={isEditLocked}
                                  min={10}
                                  step={100}
                                  onChange={(event) =>
                                    onUpdateStep(step.id, {
                                      delay: Number(event.target.value),
                                    })
                                  }
                                  className="step-input"
                                  aria-label="Delay"
                                />

                                {/* Row Actions: Duplicate, Quick Insert, Delete */}
                                <div className="flex items-center justify-end gap-0.5">
                                  <button
                                    type="button"
                                    onClick={() => onDuplicateStep(step.id)}
                                    disabled={isEditLocked}
                                    className="w-5 h-5 flex items-center justify-center rounded text-[10px] text-white/35 hover:bg-indigo-500/20 hover:text-indigo-200 disabled:opacity-25 disabled:cursor-not-allowed"
                                    title="Nhân bản dòng này"
                                  >
                                    ⧉
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onInsertStep(step.action, index + 1)
                                    }
                                    disabled={isEditLocked}
                                    className="w-5 h-5 flex items-center justify-center rounded text-[10px] text-white/35 hover:bg-emerald-500/20 hover:text-emerald-200 disabled:opacity-25 disabled:cursor-not-allowed"
                                    title="Chèn nhanh bước mới ngay dưới"
                                  >
                                    +
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onRemoveStep(step.id)}
                                    disabled={isEditLocked}
                                    className="w-5 h-5 flex items-center justify-center rounded text-[10px] text-white/35 hover:bg-rose-500/20 hover:text-rose-400 disabled:opacity-25 disabled:cursor-not-allowed"
                                    title="Xóa bước"
                                  >
                                    ✕
                                  </button>
                                </div>
                              </div>
                            </React.Fragment>
                          );
                        })}
                        {dropIndex === steps.length && (
                          <div className="h-0.5 mx-2 bg-indigo-400 shadow-[0_0_8px_rgba(129,140,248,0.9)] rounded-full my-0.5" />
                        )}
                      </div>
                    )}
                  </div>

                  {/* ═══════ PLAYBACK PROGRESS ═══════ */}
                  {isBusy && playbackInfo && (
                    <div className="px-3 py-2 border-t border-white/5 flex-shrink-0">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-amber-300 text-[10px] font-medium">
                          {isPaused
                            ? 'Đang tạm dừng (có thể chỉnh sửa bước/delay/mã rồi Tiếp tục)...'
                            : 'Đang phát...'}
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
                  <div className="px-3 py-2 border-t border-white/5 flex items-center justify-between gap-2 flex-shrink-0">
                    <span className="text-[10px] text-white/35 font-mono truncate">
                      {activeHistoryId
                        ? `🕘 ${history.find((h) => h.id === activeHistoryId)?.name ?? 'Lịch sử'} · ${steps.length} bước`
                        : `${steps.length} bước`}
                    </span>
                    <span className="text-[10px] text-white/25 flex-shrink-0">
                      Phát: {hotkeys.playPause || '—'} · Ngắt khẩn cấp:{' '}
                      {hotkeys.emergencyStop || '—'}
                    </span>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Floating drag ghost for palette or row drag */}
        {(dragPaletteBlock && dragMovedRef.current) || dragRowIndex !== null ? (
          <div
            className="fixed z-[100050] pointer-events-none px-2.5 py-1 rounded-lg bg-indigo-600/90 text-white text-[11px] font-semibold shadow-xl border border-indigo-300/50"
            style={{
              left: `${dragCursor.x + 12}px`,
              top: `${dragCursor.y + 12}px`,
            }}
          >
            {dragPaletteBlock
              ? `+ Chèn ${dragPaletteBlock.label}`
              : `Di chuyển bước #${(dragRowIndex ?? 0) + 1}`}
          </div>
        ) : null}
      </>
    );
  },
);
