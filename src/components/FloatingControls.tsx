import { forwardRef } from 'react';
import { useDraggable } from '../hooks/useDraggable';
import type { PlaybackStatus, Point2D, RunMode } from '../types/macro';

interface FloatingControlsProps {
  pos: Point2D;
  compact: boolean;
  runMode: RunMode;
  isRecording: boolean;
  playbackStatus: PlaybackStatus;
  hasSteps: boolean;
  panelOpen: boolean;
  listOpen: boolean;
  list1Count: number;
  hotkeysSummary: { playPause: string; toggleMode: string };
  onPositionChange: (pos: Point2D) => void;
  onDraggingChange: (dragging: boolean) => void;
  onToggleCompact: () => void;
  onToggleMode: () => void;
  onTogglePanel: () => void;
  onToggleList: () => void;
  onToggleRecord: () => void;
  onPlayOrPause: () => void;
  onStopPlayback: () => void;
}

export const FloatingControls = forwardRef<HTMLDivElement, FloatingControlsProps>(
  function FloatingControls(
    {
      pos: initialPos,
      compact,
      runMode,
      isRecording,
      playbackStatus,
      hasSteps,
      panelOpen,
      listOpen,
      list1Count,
      hotkeysSummary,
      onPositionChange,
      onDraggingChange,
      onToggleCompact,
      onToggleMode,
      onTogglePanel,
      onToggleList,
      onToggleRecord,
      onPlayOrPause,
      onStopPlayback,
    },
    ref,
  ) {
    const { pos, startDrag, wasClick } = useDraggable({
      initialPos,
      onDraggingChange,
      onPositionChange,
    });

    const isPlaying = playbackStatus === 'running';
    const isPaused = playbackStatus === 'paused';
    const isBusy = isPlaying || isPaused;

    const ringClass = isRecording || isPlaying
      ? 'ring-2 ring-rose-500/80 shadow-[0_0_20px_rgba(244,63,94,0.35)]'
      : isPaused
        ? 'ring-2 ring-amber-400/80 shadow-[0_0_20px_rgba(245,158,11,0.3)]'
        : runMode === 'code_paste'
          ? 'ring-1 ring-indigo-400/50'
          : 'ring-1 ring-emerald-400/40';

    if (compact) {
      return (
        <div
          ref={ref}
          id="floating-fab"
          className={`glass-card fixed z-[100001] flex items-center justify-center rounded-full select-none cursor-grab active:cursor-grabbing transition-all ${ringClass}`}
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

    return (
      <div
        ref={ref}
        id="floating-fab"
        className={`glass-card fixed z-[100001] flex items-center gap-1 px-2 py-1.5 rounded-full select-none transition-all ${ringClass}`}
        style={{
          left: `${pos.x}px`,
          top: `${pos.y}px`,
        }}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <div
          onMouseDown={startDrag}
          className="px-1.5 py-1 text-white/40 hover:text-white/80 cursor-grab active:cursor-grabbing text-xs"
          title="Kéo để di chuyển thanh nút nổi"
        >
          ⠿
        </div>

        {/* Mode Toggle: Click vị trí vs Dán mã 12 số */}
        <button
          type="button"
          onClick={onToggleMode}
          disabled={isRecording || isBusy}
          className={[
            'ctrl-btn flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all',
            isRecording || isBusy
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

        {/* Play / Pause */}
        <button
          type="button"
          onClick={onPlayOrPause}
          disabled={(!hasSteps && !isBusy) || isRecording}
          className={[
            'ctrl-btn flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all',
            isPlaying
              ? 'bg-amber-500/25 text-amber-200 hover:bg-amber-500/35'
              : isPaused
                ? 'bg-emerald-500/25 text-emerald-200 hover:bg-emerald-500/35'
                : !hasSteps || isRecording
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
            className="ctrl-btn flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-rose-500/25 text-rose-200 hover:bg-rose-500/35"
            title="Dừng ngay"
            aria-label="Dừng phát"
          >
            <span>⏹</span>
            <span>Dừng</span>
          </button>
        )}

        {/* Record */}
        <button
          type="button"
          onClick={onToggleRecord}
          disabled={isBusy}
          className={[
            'ctrl-btn flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all',
            isRecording
              ? 'bg-rose-500/30 text-rose-200 animate-pulse-rec'
              : isBusy
                ? 'bg-white/5 text-white/20 cursor-not-allowed'
                : 'bg-rose-500/15 text-rose-300 hover:bg-rose-500/25',
          ].join(' ')}
          title="Ghi / Dừng ghi tọa độ"
          aria-label={isRecording ? 'Dừng ghi' : 'Bắt đầu ghi'}
        >
          <span>{isRecording ? '⏹' : '🔴'}</span>
          <span>{isRecording ? 'Dừng ghi' : 'Ghi'}</span>
        </button>

        {/* Code List Toggle (only visible in code_paste mode) */}
        {runMode === 'code_paste' && (
          <button
            type="button"
            onClick={onToggleList}
            className={[
              'ctrl-btn flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-all',
              listOpen
                ? 'bg-sky-500/25 text-sky-200 border border-sky-400/30'
                : 'bg-white/5 text-white/60 hover:bg-white/10',
            ].join(' ')}
            title="Hiện / Ẩn List nổi 12 số"
            aria-label="Hiện hoặc ẩn List mã"
          >
            <span>📑</span>
            <span>List ({list1Count})</span>
          </button>
        )}

        {/* Toggle Main MacroPanel */}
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

        {/* Collapse to 46x46 circle FAB */}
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
    );
  },
);
