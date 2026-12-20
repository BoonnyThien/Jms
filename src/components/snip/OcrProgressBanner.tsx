import type { OcrProgressEvent, SnipRect } from '../../types/macro';

interface OcrProgressBannerProps {
  progress: OcrProgressEvent | null;
  capturingRect: SnipRect | null;
  onCancel: () => void;
}

export function OcrProgressBanner({
  progress,
  capturingRect,
  onCancel,
}: OcrProgressBannerProps) {
  const placeAtBottom =
    capturingRect !== null &&
    capturingRect.y < Math.max(120, window.innerHeight * 0.45);
  const percent = Math.max(0, Math.min(100, progress?.percent ?? 10));
  const label = progress?.message || 'Đang cắt & nhận diện chữ (OCR)...';
  const stripBadge =
    progress && progress.totalStrips > 0
      ? `Dải ${progress.currentStrip}/${progress.totalStrips}`
      : null;

  return (
    <div
      className="fixed inset-0 z-[100060] pointer-events-none"
      aria-live="polite"
      data-testid="ocr-progress-banner"
    >
      <div
        className={[
          'fixed left-1/2 -translate-x-1/2 pointer-events-auto min-w-[300px] max-w-[90vw] px-3.5 py-2.5 rounded-2xl bg-[#0c0e18]/96 border border-sky-400/55 text-sky-100 text-xs shadow-2xl flex flex-col gap-1.5',
          placeAtBottom ? 'bottom-5' : 'top-4',
        ].join(' ')}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-block w-2.5 h-2.5 rounded-full bg-sky-400 animate-ping flex-shrink-0" />
            <span className="font-semibold truncate">{label}</span>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            {stripBadge && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-sky-500/20 text-sky-200 border border-sky-400/35">
                {stripBadge}
              </span>
            )}
            <span className="text-[10px] font-mono text-sky-300 w-8 text-right">
              {percent}%
            </span>
            <button
              type="button"
              data-testid="ocr-btn-cancel"
              onClick={onCancel}
              className="ctrl-btn px-2 py-0.5 rounded-lg text-[10px] font-semibold bg-rose-500/30 text-rose-100 border border-rose-400/50 hover:bg-rose-500/50"
              title="Hủy nhận diện ngay lập tức (Esc)"
            >
              ✕ Hủy
            </button>
          </div>
        </div>
        <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-sky-400 via-cyan-300 to-indigo-400 transition-all duration-150"
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>
    </div>
  );
}
