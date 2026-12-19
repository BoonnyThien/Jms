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
  UiSizeMode,
} from '../types/macro';
import { isNoneKeyCombo, normalizeAccelerator } from '../utils/hotkeys';
import { HistorySettings } from './HistorySettings';
import { HotkeySettings } from './HotkeySettings';
import { KeyComboChip } from './KeyComboChip';
import { NumberWheelInput } from './NumberWheelInput';

interface MacroPanelProps {
  pos: Point2D;
  collapsed: boolean;
  snapEnabled: boolean;
  uiSize: UiSizeMode;
  ghostMode: boolean;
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
  historyFilePath: string | null;
  elevationStatus: ElevationStatus | null;
  errorMessage: string | null;
  onDismissError: () => void;
  onRelaunchAsAdmin: () => void;
  onCreateHistory: (name: string) => void;
  onSelectHistory: (id: string) => void;
  onRenameHistory: (id: string, nextName: string) => void;
  onReorderHistory: (fromIndex: number, toIndex: number) => void;
  onExportHistoryAll: () => void;
  onExportHistoryOne: (id: string) => void;
  onImportHistoryJson: () => void;
  onImportHistoryItems: (items: MacroHistoryItem[]) => void;
  onDeleteHistory: (id: string) => void;
  onPositionChange: (pos: Point2D) => void;
  onToggleCollapsed: () => void;
  onToggleSnap: (enabled: boolean) => void;
  onToggleUiSize: () => void;
  onToggleGhostMode: () => void;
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
      uiSize,
      ghostMode,
      peerRefs = [],
      steps,
      runMode,
      isRecording,
      playbackStatus,
      isWebPreview = false,
      playbackInfo,
      hotkeys,
      conflicts,
      history,
      activeHistoryId,
      historyFilePath,
      elevationStatus,
      errorMessage,
      onDismissError,
      onRelaunchAsAdmin,
      onCreateHistory,
      onSelectHistory,
      onRenameHistory,
      onReorderHistory,
      onExportHistoryAll,
      onExportHistoryOne,
      onImportHistoryJson,
      onImportHistoryItems,
      onDeleteHistory,
      onPositionChange,
      onToggleCollapsed,
      onToggleSnap,
      onToggleUiSize,
      onToggleGhostMode,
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
    },
    forwardedRef,
  ) {
    const localRef = useRef<HTMLDivElement>(null);
    useImperativeHandle(forwardedRef, () => localRef.current as HTMLDivElement);

    const { pos, isDragging, startDrag } = useFloatingSnap({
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
    const isMinimal = uiSize === 'minimal';

    const progressPercent =
      playbackInfo && playbackInfo.total > 0
        ? (playbackInfo.current / playbackInfo.total) * 100
        : 0;

    const statusText = isRecording
      ? 'Đang ghi'
      : isPlaying
        ? 'Đang phát'
        : isPaused
          ? isMinimal
            ? 'Tạm dừng'
            : 'Tạm dừng (Có thể sửa)'
          : 'Sẵn sàng';

    const statusDotClass = isRecording
      ? 'bg-rose-500 animate-pulse-rec'
      : isPlaying
        ? 'bg-amber-400 animate-pulse'
        : isPaused
          ? 'bg-amber-500'
          : 'bg-emerald-500';

    const statusBadgeClass = isRecording
      ? 'bg-rose-500/20 text-rose-200 border border-rose-400/35'
      : isBusy
        ? 'bg-amber-500/20 text-amber-200 border border-amber-400/35'
        : 'bg-slate-800/90 text-slate-300 border border-slate-600/40';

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
      if (ghostMode) return;
      if ((event.target as HTMLElement).closest('button')) return;
      startDrag(event);
    };

    const showAdminBanner =
      elevationStatus?.supported &&
      !elevationStatus.isElevated &&
      !adminWarningDismissed;

    const playAccNorm = normalizeAccelerator(hotkeys.playPause);
    const gridColsClass = isMinimal
      ? 'grid-cols-[30px_72px_1fr_50px_54px]'
      : 'grid-cols-[38px_86px_1fr_58px_62px]';

    return (
      <>
        <div
          ref={localRef}
          id="macro-panel"
          className={[
            'glass-card fixed rounded-2xl select-none z-[99999] flex flex-col',
            isMinimal ? 'ui-minimal' : '',
            isDragging ? 'glass-card--dragging' : '',
            ghostMode ? 'glass-card--ghost' : '',
            isRecording
              ? 'ring-2 ring-rose-500/60 shadow-[0_0_30px_rgba(244,63,94,0.2)]'
              : '',
            isBusy
              ? 'ring-2 ring-amber-500/45 shadow-[0_0_30px_rgba(245,158,11,0.15)]'
              : '',
          ]
            .filter(Boolean)
            .join(' ')}
          style={{
            left: `${pos.x}px`,
            top: `${pos.y}px`,
            width: isMinimal ? '396px' : '520px',
            maxHeight: isMinimal ? '420px' : '610px',
          }}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          {/* ═══════ HEADER (Drag Handle) ═══════ */}
          <div
            className={[
              'flex items-center justify-between border-b border-slate-700/45 flex-shrink-0',
              isMinimal ? 'px-2.5 py-1.5' : 'px-4 py-2.5',
              ghostMode ? 'cursor-default' : 'cursor-grab active:cursor-grabbing',
            ].join(' ')}
            onMouseDown={handleHeaderMouseDown}
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <div className={`w-2 h-2 rounded-full flex-shrink-0 ${statusDotClass}`} />
              <span
                className={[
                  'text-slate-100 font-bold tracking-wide flex-shrink-0',
                  isMinimal ? 'text-xs' : 'text-sm',
                ].join(' ')}
              >
                Macro
              </span>
              <span
                className={`text-[10px] px-2 py-0.5 rounded-full font-mono truncate ${statusBadgeClass}`}
              >
                {statusText}
              </span>
              {ghostMode && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-sky-500/25 text-sky-200 border border-sky-400/45 flex-shrink-0">
                  👻 Xuyên chuột
                </span>
              )}
              {isWebPreview && !isMinimal && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full font-mono bg-indigo-500/25 text-indigo-200 border border-indigo-400/35">
                  Web Preview
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 flex-shrink-0">
              <button
                type="button"
                onClick={onToggleGhostMode}
                className={[
                  'ctrl-btn px-1.5 h-6 flex items-center justify-center rounded text-[10px]',
                  ghostMode
                    ? 'bg-sky-500/30 text-sky-100 border border-sky-400/50'
                    : 'bg-slate-800/80 text-slate-300 hover:text-white border border-slate-600/40',
                ].join(' ')}
                title="Bật chế độ hiển thị xuyên chuột (tắt bằng thanh nút nổi hoặc phím tắt)"
                aria-label="Xuyên chuột bảng Macro"
              >
                👻
              </button>
              <button
                type="button"
                onClick={onToggleUiSize}
                className={[
                  'ctrl-btn px-1.5 h-6 flex items-center justify-center rounded text-[10px]',
                  isMinimal
                    ? 'bg-violet-500/25 text-violet-100 border border-violet-400/45'
                    : 'bg-slate-800/80 text-slate-300 hover:text-white border border-slate-600/40',
                ].join(' ')}
                title={isMinimal ? 'Chuyển sang size chuẩn' : 'Chuyển sang size tối giản'}
                aria-label="Đổi kích cỡ tối giản"
              >
                {isMinimal ? '◧ Mini' : '◨ Size'}
              </button>
              <button
                type="button"
                onClick={() => onToggleSnap(!snapEnabled)}
                className={[
                  'ctrl-btn px-1.5 h-6 flex items-center justify-center rounded text-[10px]',
                  snapEnabled
                    ? 'bg-sky-500/25 text-sky-100 border border-sky-400/40'
                    : 'bg-slate-800/80 text-slate-400 hover:text-slate-100 border border-slate-600/35',
                ].join(' ')}
                title="Bật / Tắt tự hít dính cạnh khi kéo panel"
              >
                🧲
              </button>
              <button
                type="button"
                onClick={onToggleCollapsed}
                className="ctrl-btn w-6 h-6 flex items-center justify-center rounded hover:bg-slate-700/70 text-slate-300 hover:text-white text-xs"
                aria-label={isCollapsed ? 'Mở rộng bảng' : 'Thu gọn bảng'}
              >
                {isCollapsed ? '▼' : '─'}
              </button>
              <button
                type="button"
                onClick={onClosePanel}
                className="ctrl-btn w-6 h-6 flex items-center justify-center rounded hover:bg-slate-700/70 text-slate-300 hover:text-white text-xs"
                title="Ẩn bảng chính (mở lại qua nút ⚙ trên thanh nổi)"
                aria-label="Đóng bảng chính"
              >
                ✕
              </button>
            </div>
          </div>

          {!isCollapsed && (
            <div className="flex flex-col overflow-hidden flex-1 min-h-0">
              {/* ═══════ TABS ═══════ */}
              <div
                className={[
                  'flex items-center justify-between gap-1 border-b border-slate-700/45 flex-shrink-0',
                  isMinimal ? 'px-2 pt-1.5 pb-1' : 'px-3 pt-2 pb-1.5',
                ].join(' ')}
              >
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setActiveTab('steps')}
                    className={[
                      'ctrl-btn rounded-lg font-semibold',
                      isMinimal ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]',
                      activeTab === 'steps'
                        ? 'bg-slate-700/80 text-white border border-slate-500/40'
                        : 'text-slate-400 hover:text-slate-100',
                    ].join(' ')}
                  >
                    {isMinimal ? `Bước (${steps.length})` : `Bước Macro (${steps.length})`}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('hotkeys')}
                    className={[
                      'ctrl-btn rounded-lg font-semibold flex items-center gap-1',
                      isMinimal ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]',
                      activeTab === 'hotkeys'
                        ? 'bg-indigo-500/30 text-indigo-100 border border-indigo-400/40'
                        : 'text-slate-400 hover:text-slate-100',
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
                      'ctrl-btn rounded-lg font-semibold flex items-center gap-1',
                      isMinimal ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]',
                      activeTab === 'history'
                        ? 'bg-sky-500/30 text-sky-100 border border-sky-400/40'
                        : 'text-slate-400 hover:text-slate-100',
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
                          ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35'
                          : 'bg-amber-500/20 text-amber-200 border border-amber-400/35',
                      ].join(' ')}
                    >
                      {elevationStatus.isElevated ? '🛡 Admin' : '⚠ User'}
                    </span>
                  )}
                  <span
                    className={[
                      'text-[10px] px-2 py-0.5 rounded-full font-medium',
                      runMode === 'code_paste'
                        ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/35'
                        : 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/35',
                    ].join(' ')}
                  >
                    {runMode === 'code_paste'
                      ? isMinimal
                        ? '📋 Mã'
                        : '📋 Dán mã 12 số'
                      : isMinimal
                        ? '🎯 Click'
                        : '🎯 Click vị trí'}
                  </span>
                </div>
              </div>

              {activeTab === 'hotkeys' ? (
                <HotkeySettings
                  hotkeys={hotkeys}
                  activeHistoryName={
                    activeHistoryId
                      ? (history.find((h) => h.id === activeHistoryId)?.name ??
                        null)
                      : null
                  }
                  uiSize={uiSize}
                  disabled={isEditLocked}
                  conflicts={conflicts}
                  onChange={onHotkeysChange}
                  onCapturingChange={onCapturingKeyChange}
                />
              ) : activeTab === 'history' ? (
                <HistorySettings
                  items={history}
                  activeId={activeHistoryId}
                  historyFilePath={historyFilePath}
                  uiSize={uiSize}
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
                  onReorder={onReorderHistory}
                  onExportAll={onExportHistoryAll}
                  onExportOne={onExportHistoryOne}
                  onImportJson={onImportHistoryJson}
                  onImportDroppedItems={onImportHistoryItems}
                  onDraggingChange={onDraggingChange}
                  onDelete={onDeleteHistory}
                />
              ) : (
                <>
                  {/* ═══════ CONTROLS BAR ═══════ */}
                  <div
                    className={[
                      'flex items-center gap-1.5 border-b border-slate-700/45 flex-shrink-0',
                      isMinimal ? 'px-2 py-1.5' : 'px-3 py-2',
                    ].join(' ')}
                  >
                    <button
                      type="button"
                      onClick={isRecording ? onStopRecording : onStartRecording}
                      disabled={isBusy}
                      className={[
                        'ctrl-btn flex items-center gap-1 rounded-lg font-semibold',
                        isMinimal ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs',
                        isRecording
                          ? 'bg-rose-500/30 text-rose-100 hover:bg-rose-500/40 animate-pulse-rec border border-rose-400/45'
                          : isBusy
                            ? 'bg-slate-900/60 text-slate-500 cursor-not-allowed'
                            : 'bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 border border-rose-400/30',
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
                        'ctrl-btn flex items-center gap-1 rounded-lg font-semibold',
                        isMinimal ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs',
                        isPlaying
                          ? 'bg-amber-500/30 text-amber-100 hover:bg-amber-500/40 border border-amber-400/45'
                          : isPaused
                            ? 'bg-emerald-500/30 text-emerald-100 hover:bg-emerald-500/40 border border-emerald-400/45'
                            : steps.length === 0 || isRecording
                              ? 'bg-slate-900/60 text-slate-500 cursor-not-allowed'
                              : 'bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30 border border-emerald-400/30',
                      ].join(' ')}
                    >
                      <span>{isPlaying ? '⏸' : '▶'}</span>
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
                        className={[
                          'ctrl-btn flex items-center gap-1 rounded-lg font-semibold bg-rose-500/30 text-rose-100 hover:bg-rose-500/45 border border-rose-400/45',
                          isMinimal ? 'px-2 py-1 text-[11px]' : 'px-2.5 py-1.5 text-xs',
                        ].join(' ')}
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
                        'ctrl-btn px-2 py-1 rounded-lg text-xs',
                        steps.length === 0
                          ? 'bg-slate-900/60 text-slate-500 cursor-not-allowed'
                          : 'bg-slate-800/85 text-slate-200 hover:bg-sky-500/25 hover:text-sky-100 border border-slate-600/35',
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
                        'ctrl-btn px-2 py-1 rounded-lg text-xs',
                        isEditLocked
                          ? 'bg-slate-900/60 text-slate-500 cursor-not-allowed'
                          : 'bg-slate-800/85 text-slate-200 hover:bg-violet-500/25 hover:text-violet-100 border border-slate-600/35',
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
                        'ctrl-btn px-2 py-1 rounded-lg text-xs',
                        steps.length === 0 || isEditLocked
                          ? 'bg-slate-900/60 text-slate-500 cursor-not-allowed'
                          : 'bg-slate-800/85 text-slate-200 hover:bg-rose-500/25 hover:text-rose-100 border border-slate-600/35',
                      ].join(' ')}
                      title="Xóa tất cả bước"
                    >
                      🗑️
                    </button>
                  </div>

                  {/* ═══════ DRAGGABLE COMMAND PALETTE ═══════ */}
                  <div
                    className={[
                      'border-b border-slate-700/45 flex items-center gap-1 flex-wrap bg-[#101322]/75 flex-shrink-0',
                      isMinimal ? 'px-2 py-1' : 'px-3 py-1.5',
                    ].join(' ')}
                  >
                    {!isMinimal && (
                      <span className="text-[10px] text-slate-300 mr-1">
                        Kéo/Bấm chèn:
                      </span>
                    )}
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
                            'palette-chip rounded-md font-medium border flex items-center gap-1',
                            isMinimal ? 'px-1.5 py-0.5 text-[9.5px]' : 'px-2 py-0.5 text-[10px]',
                            blockDisabled
                              ? 'bg-slate-900/60 text-slate-500 border-slate-700/35 cursor-not-allowed'
                              : 'bg-[#19203a] text-indigo-100 border-indigo-400/40 hover:bg-[#242e54] cursor-grab active:cursor-grabbing',
                          ].join(' ')}
                          title={
                            pasteDisabled
                              ? 'Chuyển sang chế độ Dán mã để dùng khối này'
                              : 'Bấm để thêm cuối bảng hoặc kéo thả vào vị trí bất kỳ'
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
                    <div className="mx-3 mt-2 px-2.5 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/45 text-amber-100 text-[11px] flex items-center justify-between gap-2 flex-shrink-0">
                      <span className="leading-snug">
                        ⚠ Chưa chạy quyền Administrator — app .exe quyền Admin (vd J&amp;T JMS PC) có thể chặn dán/click.
                      </span>
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button
                          type="button"
                          onClick={onRelaunchAsAdmin}
                          className="ctrl-btn px-2 py-0.5 rounded bg-amber-400/30 hover:bg-amber-400/45 text-amber-50 font-semibold text-[10px] border border-amber-300/50"
                        >
                          Chạy Admin
                        </button>
                        <button
                          type="button"
                          onClick={() => setAdminWarningDismissed(true)}
                          className="text-amber-200 hover:text-white text-xs px-1"
                          aria-label="Ẩn cảnh báo Admin"
                        >
                          ✕
                        </button>
                      </div>
                    </div>
                  )}

                  {conflicts.length > 0 && (
                    <div className="mx-3 mt-2 px-2.5 py-1.5 rounded-lg bg-amber-500/20 border border-amber-400/45 text-amber-100 text-[10px] flex-shrink-0">
                      ⚠ {conflicts[0].reason}. Khi đang chạy, app tự tạm tắt lắng nghe hotkey Phát ({hotkeys.playPause}) để chống lặp vô hạn.
                    </div>
                  )}

                  {errorMessage && (
                    <div className="mx-3 mt-2 px-2.5 py-1.5 rounded-lg bg-rose-500/20 border border-rose-400/45 text-rose-100 text-[11px] flex items-center justify-between gap-2 flex-shrink-0">
                      <span className="truncate" title={errorMessage}>
                        {errorMessage}
                      </span>
                      <button
                        type="button"
                        onClick={onDismissError}
                        className="text-rose-200 hover:text-white text-xs flex-shrink-0"
                        aria-label="Đóng thông báo lỗi"
                      >
                        ✕
                      </button>
                    </div>
                  )}

                  {/* ═══════ TABLE HEADER ═══════ */}
                  <div
                    className={[
                      `grid ${gridColsClass} gap-1 text-[10px] text-slate-400 font-semibold uppercase tracking-wider border-b border-slate-700/45 flex-shrink-0`,
                      isMinimal ? 'px-2 py-1' : 'px-3 py-1.5',
                    ].join(' ')}
                  >
                    <span className="text-center">#</span>
                    <span className="text-center">Loại</span>
                    <span className="text-center">Tọa độ / Phím</span>
                    <span className="text-center">Delay</span>
                    <span className="text-center">Thao tác</span>
                  </div>

                  {/* ═══════ STEP ROWS ═══════ */}
                  <div
                    ref={stepListRef}
                    className="step-list flex-1 overflow-y-auto min-h-[100px] relative"
                  >
                    {steps.length === 0 ? (
                      <div
                        className={[
                          'flex flex-col items-center justify-center py-8 text-slate-300 transition-colors',
                          dropIndex !== null ? 'bg-indigo-500/15 text-indigo-100' : '',
                        ].join(' ')}
                      >
                        <span className="text-2xl mb-1.5">🎯</span>
                        <span className="text-xs">Chưa có bước nào</span>
                        <span className="text-[10px] mt-1 text-slate-400">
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
                                  `step-row grid ${gridColsClass} gap-1 items-center border-b border-slate-800/60 group`,
                                  isMinimal ? 'px-2 py-0.5' : 'px-3 py-1',
                                  isActiveStep
                                    ? 'bg-emerald-500/15 border-l-2 border-l-emerald-400'
                                    : '',
                                  dragRowIndex === index ? 'step-row--dragging' : '',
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
                                      'drag-handle text-[11px] leading-none px-0.5 text-slate-400',
                                      isEditLocked
                                        ? 'cursor-not-allowed opacity-35'
                                        : 'cursor-grab active:cursor-grabbing',
                                    ].join(' ')}
                                    title="Kéo để đổi thứ tự bước"
                                  >
                                    ⋮⋮
                                  </button>
                                  <span className="text-[11px] text-slate-300 font-mono">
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
                                  className="step-input text-[10px] px-1 cursor-pointer"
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

                                {/* Coordinates (Wheel-enabled!) / Paste / Key Config */}
                                {isClickAction ? (
                                  <div className="grid grid-cols-2 gap-1">
                                    <NumberWheelInput
                                      value={step.x}
                                      disabled={isEditLocked}
                                      wheelStep={1}
                                      shiftStep={10}
                                      altStep={5}
                                      ariaLabel="X"
                                      onChange={(x) => onUpdateStep(step.id, { x })}
                                    />
                                    <NumberWheelInput
                                      value={step.y}
                                      disabled={isEditLocked}
                                      wheelStep={1}
                                      shiftStep={10}
                                      altStep={5}
                                      ariaLabel="Y"
                                      onChange={(y) => onUpdateStep(step.id, { y })}
                                    />
                                  </div>
                                ) : step.action === 'key_press' ? (
                                  <div className="flex items-center justify-center">
                                    <KeyComboChip
                                      value={step.keyCombo || 'Enter'}
                                      disabled={isEditLocked}
                                      compact={isMinimal}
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
                                      className="step-input text-[10px] px-1 cursor-pointer flex-1 min-w-0"
                                      title="Chế độ dán mã"
                                    >
                                      <option value="ctrl_v_safe">
                                        {isMinimal ? 'Ctrl+V' : 'Ctrl+V an toàn'}
                                      </option>
                                      <option value="type_text">
                                        {isMinimal ? 'Gõ text' : 'Gõ trực tiếp'}
                                      </option>
                                    </select>
                                    {!isMinimal && (
                                      <span className="text-[9px] text-slate-300 flex-shrink-0">
                                        Sau:
                                      </span>
                                    )}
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
                                  <span className="text-center text-[10px] text-amber-200 font-mono">
                                    Chờ tiếp tục
                                  </span>
                                )}

                                {/* Delay (Wheel-enabled!) */}
                                <NumberWheelInput
                                  value={step.delay}
                                  disabled={isEditLocked}
                                  min={10}
                                  wheelStep={50}
                                  shiftStep={250}
                                  altStep={10}
                                  ariaLabel="Delay"
                                  onChange={(delay) =>
                                    onUpdateStep(step.id, { delay })
                                  }
                                />

                                {/* Row Actions: Duplicate, Quick Insert, Delete */}
                                <div className="flex items-center justify-end gap-0.5">
                                  <button
                                    type="button"
                                    onClick={() => onDuplicateStep(step.id)}
                                    disabled={isEditLocked}
                                    className="ctrl-btn w-5 h-5 flex items-center justify-center rounded text-[10px] text-slate-300 hover:bg-indigo-500/25 hover:text-indigo-100 disabled:opacity-30 disabled:cursor-not-allowed"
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
                                    className="ctrl-btn w-5 h-5 flex items-center justify-center rounded text-[10px] text-slate-300 hover:bg-emerald-500/25 hover:text-emerald-100 disabled:opacity-30 disabled:cursor-not-allowed"
                                    title="Chèn nhanh bước mới ngay dưới"
                                  >
                                    +
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onRemoveStep(step.id)}
                                    disabled={isEditLocked}
                                    className="ctrl-btn w-5 h-5 flex items-center justify-center rounded text-[10px] text-slate-300 hover:bg-rose-500/25 hover:text-rose-200 disabled:opacity-30 disabled:cursor-not-allowed"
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
                    <div className="px-3 py-2 border-t border-slate-700/45 flex-shrink-0">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-amber-200 text-[10px] font-medium">
                          {isPaused
                            ? 'Đang tạm dừng (có thể chỉnh sửa bước/delay/mã rồi Tiếp tục)...'
                            : 'Đang phát...'}
                        </span>
                        <span className="text-amber-200 text-[10px] font-mono">
                          {playbackInfo.current} / {playbackInfo.total}
                        </span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-gradient-to-r from-amber-400 to-orange-400 rounded-full transition-all duration-200"
                          style={{ width: `${progressPercent}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* ═══════ FOOTER ═══════ */}
                  <div
                    className={[
                      'border-t border-slate-700/45 flex items-center justify-between gap-2 flex-shrink-0',
                      isMinimal ? 'px-2 py-1' : 'px-3 py-2',
                    ].join(' ')}
                  >
                    <span className="text-[10px] text-slate-300 font-mono truncate">
                      {activeHistoryId
                        ? `🕘 ${history.find((h) => h.id === activeHistoryId)?.name ?? 'Lịch sử'} · ${steps.length} bước`
                        : `${steps.length} bước`}
                    </span>
                    <span className="text-[10px] text-slate-400 flex-shrink-0">
                      Phát: {hotkeys.playPause || '—'} · Ngắt: {hotkeys.emergencyStop || '—'}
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
            className="fixed z-[100050] pointer-events-none px-2.5 py-1 rounded-lg bg-indigo-600 text-white text-[11px] font-semibold shadow-2xl border border-indigo-300/70 -rotate-1 scale-105"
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
