import type { Point2D, SnipRect } from '../../types/macro';

interface SpotlightMaskProps {
  snapshotUrl: string | null;
  selection: SnipRect | null;
  cursor: Point2D | null;
  hotkeyLabel: string;
  tooSmallHint: boolean;
  showHint?: boolean;
}

export function SpotlightMask({
  snapshotUrl,
  selection,
  cursor,
  hotkeyLabel,
  tooSmallHint,
  showHint = true,
}: SpotlightMaskProps) {
  const hideTopHint =
    !showHint || (selection !== null && selection.y < 64);

  return (
    <>
      {/* Freeze-frame backing layer captured in RAM when snip started */}
      {snapshotUrl && (
        <img
          src={snapshotUrl}
          alt=""
          draggable={false}
          className="fixed inset-0 w-full h-full object-fill pointer-events-none select-none z-[100049]"
        />
      )}

      {/* SVG Spotlight mask leaving the active selection hole 100% crisp & bright */}
      <svg
        className="fixed inset-0 w-full h-full pointer-events-none z-[100050]"
        aria-hidden="true"
      >
        <defs>
          <mask id="jms-spotlight-mask">
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {selection && (
              <rect
                x={selection.x}
                y={selection.y}
                width={selection.width}
                height={selection.height}
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="rgba(7, 10, 18, 0.52)"
          mask="url(#jms-spotlight-mask)"
        />
      </svg>

      {/* Live crosshair guides while selecting */}
      {!selection && cursor && (
        <>
          <div
            className="fixed top-0 bottom-0 w-px bg-sky-400/30 pointer-events-none z-[100051]"
            style={{ left: `${cursor.x}px` }}
          />
          <div
            className="fixed left-0 right-0 h-px bg-sky-400/30 pointer-events-none z-[100051]"
            style={{ top: `${cursor.y}px` }}
          />
          <div
            className="fixed pointer-events-none z-[100056] px-1.5 py-0.5 rounded bg-[#0c0e18]/90 border border-sky-400/40 text-[10px] font-mono text-sky-200 shadow-lg"
            style={{
              left: `${Math.min(window.innerWidth - 96, cursor.x + 12)}px`,
              top: `${Math.min(window.innerHeight - 28, cursor.y + 12)}px`,
            }}
          >
            {Math.round(cursor.x)}, {Math.round(cursor.y)}
          </div>
        </>
      )}

      {/* Top instruction pill */}
      {!hideTopHint && (
        <div className="fixed top-3.5 left-1/2 -translate-x-1/2 z-[100058] pointer-events-none px-4 py-2 rounded-full bg-[#0c0e18]/95 border border-sky-400/50 shadow-2xl flex items-center gap-2 text-xs text-slate-100 whitespace-nowrap">
          <span className="text-sky-300 font-bold">✂ Spotlight OCR</span>
          <span className="text-slate-300">
            {tooSmallHint
              ? 'Vùng chọn hơi nhỏ — kéo khung tối thiểu 8×8 px'
              : selection
                ? 'Kéo 8 tay nắm để tinh chỉnh · Enter: OCR · ✏ Chú thích · 📌 Ghim'
                : 'Kéo chọn vùng màn hình cần quét chữ hoặc ghim'}
          </span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300 border border-slate-600/50 font-mono">
            Esc / Chuột phải: Hủy
          </span>
          {hotkeyLabel && (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-200 border border-sky-400/40 font-mono">
              {hotkeyLabel}
            </span>
          )}
        </div>
      )}
    </>
  );
}
