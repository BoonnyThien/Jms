import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useFloatingSnap } from '../hooks/useFloatingSnap';
import type {
  FabOrientation,
  PlaybackStatus,
  Point2D,
  RunMode,
  SnapGuideLines,
  ToolbarButtonId,
} from '../types/macro';

interface FloatingControlsProps {
  pos: Point2D;
  peerRefs?: React.RefObject<HTMLDivElement | null>[];
  snapEnabled: boolean;
  compact: boolean;
  orientation: FabOrientation;
  toolbarOrder: ToolbarButtonId[];
  hiddenButtons: ToolbarButtonId[];
  runMode: RunMode;
  isRecording: boolean;
  playbackStatus: PlaybackStatus;
  hasSteps: boolean;
  panelOpen: boolean;
  listOpen: boolean;
  list1Count: number;
  hasBatchCodes: boolean;
  hotkeysSummary: { playPause: string; toggleMode: string; emergencyStop: string };
  onPositionChange: (pos: Point2D) => void;
  onDraggingChange: (dragging: boolean) => void;
  onSnapGuidesChange?: (guides: SnapGuideLines | null) => void;
  onToggleCompact: () => void;
  onToggleOrientation: () => void;
  onToggleSnap: (enabled: boolean) => void;
  onToolbarOrderChange: (order: ToolbarButtonId[]) => void;
  onToggleButtonVisibility: (id: ToolbarButtonId) => void;
  onToggleMode: () => void;
  onTogglePanel: () => void;
  onToggleList: () => void;
  onToggleRecord: () => void;
  onPlayOrPause: () => void;
  onStopPlayback: () => void;
  onQuickReset: () => void;
}

const BUTTON_LABELS: Record<ToolbarButtonId, string> = {
  mode: 'Dán mã / Mode',
  play: 'Phát / Tạm dừng',
  record: 'Ghi tọa độ',
  list: 'List 12 số',
  reset: 'Reset lô mã',
};

export const FloatingControls = forwardRef<HTMLDivElement, FloatingControlsProps>(
  function FloatingControls(
    {
      pos: initialPos,
      peerRefs = [],
      snapEnabled,
      compact,
      orientation,
      toolbarOrder,
      hiddenButtons,
      runMode,
      isRecording,
      playbackStatus,
      hasSteps,
      panelOpen,
      listOpen,
      list1Count,
      hasBatchCodes,
      hotkeysSummary,
      onPositionChange,
      onDraggingChange,
      onSnapGuidesChange,
      onToggleCompact,
      onToggleOrientation,
      onToggleSnap,
      onToolbarOrderChange,
      onToggleButtonVisibility,
      onToggleMode,
      onTogglePanel,
      onToggleList,
      onToggleRecord,
      onPlayOrPause,
      onStopPlayback,
      onQuickReset,
    },
    forwardedRef,
  ) {
    const localRef = useRef<HTMLDivElement>(null);
    useImperativeHandle(forwardedRef, () => localRef.current as HTMLDivElement);

    const { pos, startDrag, wasClick } = useFloatingSnap({
      initialPos,
      selfRef: localRef,
      peerRefs,
      snapEnabled,
      onDraggingChange,
      onPositionChange,
      onSnapGuidesChange,
    });

    const [customizeOpen, setCustomizeOpen] = useState(false);
    const [draggedBtnId, setDraggedBtnId] = useState<ToolbarButtonId | null>(null);
    const draggedBtnIdRef = useRef<ToolbarButtonId | null>(null);
    const btnRefs = useRef<Partial<Record<ToolbarButtonId, HTMLDivElement | null>>>({});
    const orderRef = useRef(toolbarOrder);
    orderRef.current = toolbarOrder;
    const isVerticalRef = useRef(orientation === 'vertical');
    isVerticalRef.current = orientation === 'vertical';
    const onToolbarOrderChangeRef = useRef(onToolbarOrderChange);
    onToolbarOrderChangeRef.current = onToolbarOrderChange;
    const onDraggingChangeRef = useRef(onDraggingChange);
    onDraggingChangeRef.current = onDraggingChange;

    const isPlaying = playbackStatus === 'running';
    const isPaused = playbackStatus === 'paused';
    const isBusy = isPlaying || isPaused;
    const isVertical = orientation === 'vertical';

    // Close customize panel automatically if playback starts running
    useEffect(() => {
      if (isPlaying && customizeOpen) {
        setCustomizeOpen(false);
      }
    }, [isPlaying, customizeOpen]);

    // Permanent pointer-based drag-and-drop reordering for toolbar buttons
    useEffect(() => {
      const handlePointerMove = (event: PointerEvent) => {
        const activeId = draggedBtnIdRef.current;
        if (!activeId) return;
        const currentOrder = [...orderRef.current];
        const fromIdx = currentOrder.indexOf(activeId);
        if (fromIdx === -1) return;

        let targetIdx = fromIdx;
        for (let i = 0; i < currentOrder.length; i += 1) {
          const id = currentOrder[i];
          if (id === activeId) continue;
          const el = btnRefs.current[id];
          if (!el) continue;
          const rect = el.getBoundingClientRect();
          const inside = isVerticalRef.current
            ? event.clientY >= rect.top && event.clientY <= rect.bottom
            : event.clientX >= rect.left && event.clientX <= rect.right;
          if (inside) {
            targetIdx = i;
            break;
          }
        }

        if (targetIdx !== fromIdx) {
          currentOrder.splice(fromIdx, 1);
          currentOrder.splice(targetIdx, 0, activeId);
          onToolbarOrderChangeRef.current(currentOrder);
        }
      };

      const handlePointerUp = () => {
        if (!draggedBtnIdRef.current) return;
        draggedBtnIdRef.current = null;
        setDraggedBtnId(null);
        onDraggingChangeRef.current(false);
      };

      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUp);
      window.addEventListener('pointercancel', handlePointerUp);

      return () => {
        window.removeEventListener('pointermove', handlePointerMove);
        window.removeEventListener('pointerup', handlePointerUp);
        window.removeEventListener('pointercancel', handlePointerUp);
      };
    }, []);

    const ringClass =
      isRecording || isPlaying
        ? 'ring-2 ring-rose-500/80 shadow-[0_0_20px_rgba(244,63,94,0.35)]'
        : isPaused
          ? 'ring-2 ring-amber-400/80 shadow-[0_0_20px_rgba(245,158,11,0.3)]'
          : runMode === 'code_paste'
            ? 'ring-1 ring-indigo-400/50'
            : 'ring-1 ring-emerald-400/40';

    if (compact) {
      return (
        <div
          ref={localRef}
          id="floating-fab"
          className={`glass-card fixed z-[100001] flex items-center justify-center rounded-full select-none cursor-grab active:cursor-grabbing transition-shadow ${ringClass}`}
          style={{
            left: `${pos.x}px`,
            top: `${pos.y}px`,
            width: '46px',
            height: '46px',
          }}
          title="Kéo để di chuyển • Click để Phát/Tạm dừng • Chuột phải để mở rộng"
          onMouseDown={(event) => {
            event.stopPropagation();
            if (event.button === 0) startDrag(event);
          }}
          onMouseUp={(event) => {
            event.stopPropagation();
            if (event.button === 0 && wasClick()) {
              if (hasSteps && !isRecording) {
                onPlayOrPause();
              } else {
                onToggleCompact();
              }
            }
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onToggleCompact();
          }}
          onClick={(event) => event.stopPropagation()}
        >
          <span className="text-sm font-bold text-white">
            {isRecording ? '●' : isPlaying ? '⏸' : '▶'}
          </span>
          <button
            type="button"
            onMouseDown={(event) => event.stopPropagation()}
            onMouseUp={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onToggleCompact();
            }}
            className="absolute -bottom-1 -right-1 w-4 h-4 rounded-full bg-indigo-500 text-[9px] text-white flex items-center justify-center shadow"
            title="Mở rộng thanh nút nổi"
            aria-label="Mở rộng thanh nút nổi"
          >
            +
          </button>
        </div>
      );
    }

    const renderToolbarButton = (id: ToolbarButtonId) => {
      const isHidden = hiddenButtons.includes(id);
      if (isHidden && !customizeOpen) return null;

      const wrapClass = [
        'relative flex items-center',
        isVertical ? 'w-full' : '',
        customizeOpen
          ? 'ring-1 ring-dashed ring-indigo-400/50 rounded-full p-0.5 cursor-grab active:cursor-grabbing'
          : '',
        draggedBtnId === id ? 'opacity-50 scale-95' : '',
        isHidden && customizeOpen ? 'opacity-40' : '',
      ]
        .filter(Boolean)
        .join(' ');

      const handleBtnPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (!customizeOpen && !event.shiftKey) return;
        if (isPlaying || event.button !== 0) return;
        if ((event.target as HTMLElement).closest('[data-hide-toggle="true"]')) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        onDraggingChange(true);
        draggedBtnIdRef.current = id;
        setDraggedBtnId(id);
      };

      const btnWidthClass = isVertical ? 'w-full justify-start' : '';

      let buttonNode: React.ReactNode = null;
      if (id === 'mode') {
        const disabled = isRecording || isBusy;
        buttonNode = (
          <button
            type="button"
            onClick={() => {
              if (!customizeOpen) onToggleMode();
            }}
            disabled={!customizeOpen && disabled}
            className={[
              `ctrl-btn flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all ${btnWidthClass}`,
              disabled
                ? 'bg-white/5 text-white/25 cursor-not-allowed'
                : runMode === 'code_paste'
                  ? 'bg-indigo-500/25 text-indigo-200 hover:bg-indigo-500/35 border border-indigo-400/30'
                  : 'bg-white/5 text-white/70 hover:bg-white/10',
            ].join(' ')}
            title={`Chuyển chế độ (${hotkeysSummary.toggleMode})`}
            aria-label="Chuyển chế độ hoạt động"
          >
            <span>{runMode === 'code_paste' ? '📋' : '🎯'}</span>
            <span>{runMode === 'code_paste' ? 'Dán mã' : 'Click'}</span>
          </button>
        );
      } else if (id === 'play') {
        const disabled = (!hasSteps && !isBusy) || isRecording;
        buttonNode = (
          <div className={`flex items-center gap-1 ${isVertical ? 'w-full flex-col' : ''}`}>
            <button
              type="button"
              onClick={() => {
                if (!customizeOpen) onPlayOrPause();
              }}
              disabled={!customizeOpen && disabled}
              className={[
                `ctrl-btn flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all ${btnWidthClass}`,
                isPlaying
                  ? 'bg-amber-500/25 text-amber-200 hover:bg-amber-500/35'
                  : isPaused
                    ? 'bg-emerald-500/25 text-emerald-200 hover:bg-emerald-500/35'
                    : disabled
                      ? 'bg-white/5 text-white/20 cursor-not-allowed'
                      : 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30',
              ].join(' ')}
              title={`Phát / Tạm dừng (${hotkeysSummary.playPause})`}
              aria-label={isPlaying ? 'Tạm dừng' : isPaused ? 'Tiếp tục' : 'Phát'}
            >
              <span>{isPlaying ? '⏸' : '▶'}</span>
              <span>{isPlaying ? 'Tạm dừng' : isPaused ? 'Tiếp tục' : 'Phát'}</span>
            </button>
            {isBusy && (
              <button
                type="button"
                onClick={onStopPlayback}
                className={`ctrl-btn flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-rose-500/30 text-rose-100 hover:bg-rose-500/45 border border-rose-400/40 ${btnWidthClass}`}
                title={`Ngắt khẩn cấp ngay (${hotkeysSummary.emergencyStop})`}
                aria-label="Ngắt hẳn"
              >
                <span>⏹</span>
                <span>Dừng</span>
              </button>
            )}
          </div>
        );
      } else if (id === 'record') {
        const disabled = isBusy;
        buttonNode = (
          <button
            type="button"
            onClick={() => {
              if (!customizeOpen) onToggleRecord();
            }}
            disabled={!customizeOpen && disabled}
            className={[
              `ctrl-btn flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all ${btnWidthClass}`,
              isRecording
                ? 'bg-rose-500/30 text-rose-200 animate-pulse-rec'
                : disabled
                  ? 'bg-white/5 text-white/20 cursor-not-allowed'
                  : 'bg-rose-500/15 text-rose-300 hover:bg-rose-500/25',
            ].join(' ')}
            title="Ghi / Dừng ghi tọa độ"
            aria-label={isRecording ? 'Dừng ghi' : 'Bắt đầu ghi'}
          >
            <span>{isRecording ? '⏹' : '🔴'}</span>
            <span>{isRecording ? 'Dừng ghi' : 'Ghi'}</span>
          </button>
        );
      } else if (id === 'list') {
        buttonNode = (
          <button
            type="button"
            onClick={() => {
              if (!customizeOpen) onToggleList();
            }}
            className={[
              `ctrl-btn flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all ${btnWidthClass}`,
              listOpen
                ? 'bg-sky-500/25 text-sky-200 border border-sky-400/30'
                : 'bg-white/5 text-white/65 hover:bg-white/10',
            ].join(' ')}
            title="Hiện / Ẩn cửa sổ List Mã 12 Số"
            aria-label="Hiện hoặc ẩn List mã"
          >
            <span>📑</span>
            <span>List ({list1Count})</span>
          </button>
        );
      } else if (id === 'reset') {
        const disabled = isRecording || isPlaying || !hasBatchCodes;
        buttonNode = (
          <button
            type="button"
            onClick={() => {
              if (!customizeOpen) onQuickReset();
            }}
            disabled={!customizeOpen && disabled}
            className={[
              `ctrl-btn flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all ${btnWidthClass}`,
              disabled
                ? 'bg-white/5 text-white/20 cursor-not-allowed'
                : 'bg-amber-500/15 text-amber-200 hover:bg-amber-500/25',
            ].join(' ')}
            title="Reset toàn bộ lô mã về List 1"
            aria-label="Reset lô mã"
          >
            <span>↺</span>
            <span>Reset</span>
          </button>
        );
      }

      return (
        <div
          key={id}
          ref={(el) => {
            btnRefs.current[id] = el;
          }}
          onPointerDown={handleBtnPointerDown}
          className={wrapClass}
          title={
            customizeOpen
              ? `Kéo để đổi vị trí "${BUTTON_LABELS[id]}"`
              : undefined
          }
        >
          {buttonNode}
          {customizeOpen && (
            <button
              type="button"
              data-hide-toggle="true"
              onClick={(event) => {
                event.stopPropagation();
                onToggleButtonVisibility(id);
              }}
              className="ml-0.5 w-4 h-4 rounded-full bg-white/10 hover:bg-white/20 text-[9px] text-white/80 flex items-center justify-center flex-shrink-0"
              title={isHidden ? `Hiện nút ${BUTTON_LABELS[id]}` : `Ẩn nút ${BUTTON_LABELS[id]}`}
            >
              {isHidden ? '👁' : '−'}
            </button>
          )}
        </div>
      );
    };

    return (
      <div
        ref={localRef}
        id="floating-fab"
        className={[
          'glass-card fixed z-[100001] flex gap-1 select-none transition-shadow',
          isVertical
            ? 'flex-col items-stretch p-2 rounded-2xl min-w-[144px]'
            : 'flex-row items-center px-2 py-1.5 rounded-full',
          ringClass,
        ].join(' ')}
        style={{
          left: `${pos.x}px`,
          top: `${pos.y}px`,
        }}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <div className={`flex items-center justify-between gap-1 ${isVertical ? 'border-b border-white/10 pb-1 mb-0.5' : ''}`}>
          <div
            onMouseDown={startDrag}
            className="px-1.5 py-1 text-white/45 hover:text-white/85 cursor-grab active:cursor-grabbing text-xs"
            title="Kéo tự do thanh nút nổi (Shift+kéo nút để sắp xếp)"
          >
            ⠿
          </div>
          {isVertical && (
            <span className="text-[10px] text-white/40 font-semibold pr-1">
              Thanh nổi
            </span>
          )}
        </div>

        {/* Ordered customizable buttons */}
        {toolbarOrder.map((id) => renderToolbarButton(id))}

        {/* Utility buttons: Rotate, Customize, MacroPanel, Compact */}
        <div
          className={[
            'flex items-center gap-1',
            isVertical
              ? 'pt-1 mt-0.5 border-t border-white/10 justify-between'
              : 'pl-0.5 border-l border-white/10',
          ].join(' ')}
        >
          <button
            type="button"
            onClick={onToggleOrientation}
            disabled={isPlaying}
            className="ctrl-btn px-2 py-1 rounded-full text-[11px] bg-white/5 text-white/60 hover:bg-white/10 hover:text-white disabled:opacity-30"
            title={isVertical ? 'Xoay thanh nút ngang' : 'Xoay thanh nút dọc'}
            aria-label="Xoay ngang dọc thanh nổi"
          >
            {isVertical ? '⇄' : '⇅'}
          </button>

          <button
            type="button"
            onClick={() => setCustomizeOpen((prev) => !prev)}
            disabled={isPlaying}
            className={[
              'ctrl-btn px-2 py-1 rounded-full text-[11px] transition-all disabled:opacity-30',
              customizeOpen
                ? 'bg-indigo-500/30 text-indigo-200 border border-indigo-400/40'
                : 'bg-white/5 text-white/60 hover:bg-white/10 hover:text-white',
            ].join(' ')}
            title="Sắp xếp kéo-thả thứ tự, ẩn/hiện nút & bật snap dính cạnh"
            aria-label="Tùy biến thanh nút nổi"
          >
            🎛
          </button>

          <button
            type="button"
            onClick={onTogglePanel}
            className={[
              'ctrl-btn px-2 py-1 rounded-full text-[11px] transition-all',
              panelOpen
                ? 'bg-white/15 text-white'
                : 'bg-white/5 text-white/60 hover:bg-white/10 hover:text-white',
            ].join(' ')}
            title="Hiện / Ẩn bảng bước Macro & Phím tắt"
            aria-label="Hiện hoặc ẩn bảng chính"
          >
            ⚙
          </button>

          <button
            type="button"
            onClick={onToggleCompact}
            className="ctrl-btn px-2 py-1 rounded-full text-[11px] bg-white/5 text-white/50 hover:bg-white/10 hover:text-white"
            title="Thu gọn thành nút nổi tròn"
            aria-label="Thu gọn thành nút tròn"
          >
            ◉
          </button>
        </div>

        {/* Floating bar quick customization popover */}
        {customizeOpen && (
          <div
            className={[
              'glass-card absolute z-[100005] w-[225px] rounded-xl p-2.5 border border-indigo-400/30 shadow-2xl text-[11px] space-y-2',
              isVertical ? 'left-full ml-2 top-0' : 'top-full mt-2 right-0',
            ].join(' ')}
            onMouseDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-center justify-between text-white/80 font-semibold border-b border-white/10 pb-1">
              <span>Tùy biến thanh nổi</span>
              <button
                type="button"
                onClick={() => setCustomizeOpen(false)}
                className="text-white/40 hover:text-white text-xs"
              >
                ✕
              </button>
            </div>
            <div className="text-[10px] text-indigo-200/75">
              Kéo trực tiếp các nút trên thanh để đổi thứ tự, hoặc bấm ẩn/hiện:
            </div>
            <div className="space-y-1">
              {toolbarOrder.map((id) => {
                const visible = !hiddenButtons.includes(id);
                return (
                  <label
                    key={id}
                    className="flex items-center justify-between px-1.5 py-1 rounded bg-white/[0.03] hover:bg-white/[0.06] cursor-pointer"
                  >
                    <span className="text-white/80">{BUTTON_LABELS[id]}</span>
                    <input
                      type="checkbox"
                      checked={visible}
                      onChange={() => onToggleButtonVisibility(id)}
                      className="accent-indigo-500"
                    />
                  </label>
                );
              })}
            </div>
            <label className="flex items-center justify-between pt-1.5 border-t border-white/10 cursor-pointer text-white/75">
              <span>Snap dính cạnh panel</span>
              <input
                type="checkbox"
                checked={snapEnabled}
                onChange={(event) => onToggleSnap(event.target.checked)}
                className="accent-indigo-500"
              />
            </label>
          </div>
        )}
      </div>
    );
  },
);
