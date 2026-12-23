import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { AnnotationItem, AnnotationTool, Point2D, SnipRect } from '../../types/macro';
import { renderAnnotationsToContext } from '../../utils/snipComposite';

const COLORS = ['#ef4444', '#f59e0b', '#22c55e', '#38bdf8', '#a855f7', '#ffffff'];
const STROKE_WIDTHS = [2, 4, 7];

const TOOL_BUTTONS: { id: AnnotationTool; icon: string; label: string }[] = [
  { id: 'pen', icon: '✎', label: 'Bút' },
  { id: 'arrow', icon: '↗', label: 'Mũi tên' },
  { id: 'rect', icon: '▭', label: 'Khung' },
  { id: 'highlighter', icon: '🖍', label: 'Highlight' },
  { id: 'mosaic', icon: '▦', label: 'Làm mờ' },
  { id: 'text', icon: 'T', label: 'Chữ' },
];

interface AnnotationCanvasProps {
  rect: SnipRect;
  snapshotUrl: string | null;
  items: AnnotationItem[];
  onChangeItems: (next: AnnotationItem[]) => void;
  onUndo: () => void;
  onRedo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  onDone: () => void;
}

export default function AnnotationCanvas({
  rect,
  snapshotUrl,
  items,
  onChangeItems,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onDone,
}: AnnotationCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgImageRef = useRef<HTMLImageElement | null>(null);
  const [tool, setTool] = useState<AnnotationTool>('arrow');
  const [color, setColor] = useState<string>('#ef4444');
  const [strokeWidth, setStrokeWidth] = useState<number>(4);
  const [textPrompt, setTextPrompt] = useState<{ pt: Point2D; value: string } | null>(null);
  const drawingRef = useRef<AnnotationItem | null>(null);
  const drawRafIdRef = useRef<number | null>(null);

  const redraw = useCallback(
    (activeDraft: AnnotationItem | null) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.max(1, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(rect.width));
      const h = Math.max(1, Math.round(rect.height));
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Draw clean backing pixels inside canvas so Mosaic tool can sample real image data
      const img = bgImageRef.current;
      if (img && img.complete && img.naturalWidth > 0) {
        const scaleX = img.naturalWidth / Math.max(1, window.innerWidth);
        const scaleY = img.naturalHeight / Math.max(1, window.innerHeight);
        ctx.drawImage(
          img,
          rect.x * scaleX,
          rect.y * scaleY,
          rect.width * scaleX,
          rect.height * scaleY,
          0,
          0,
          w,
          h,
        );
      }

      const toRender = activeDraft ? [...items, activeDraft] : items;
      renderAnnotationsToContext(ctx, toRender, w, h);
      ctx.restore();
    },
    [items, rect.x, rect.y, rect.width, rect.height],
  );

  useEffect(() => {
    if (!snapshotUrl) {
      bgImageRef.current = null;
      redraw(drawingRef.current);
      return;
    }
    const img = new Image();
    img.onload = () => {
      bgImageRef.current = img;
      redraw(drawingRef.current);
    };
    img.src = snapshotUrl;
  }, [snapshotUrl]);

  useEffect(() => {
    redraw(drawingRef.current);
  }, [redraw]);

  useEffect(() => {
    return () => {
      if (drawRafIdRef.current !== null) {
        window.cancelAnimationFrame(drawRafIdRef.current);
        drawRafIdRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.tagName === 'INPUT') return;
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) onRedo();
        else onUndo();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        onRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onUndo, onRedo]);

  const toLocalPoint = (event: React.PointerEvent<HTMLCanvasElement>): Point2D => {
    const bounds = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(bounds.width, event.clientX - bounds.left)),
      y: Math.max(0, Math.min(bounds.height, event.clientY - bounds.top)),
    };
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const pt = toLocalPoint(event);

    if (tool === 'text') {
      setTextPrompt({ pt, value: '' });
      return;
    }

    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic events
    }
    const nextItem: AnnotationItem = {
      id: `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      tool,
      color,
      strokeWidth,
      points: [pt],
    };
    drawingRef.current = nextItem;
    redraw(nextItem);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const active = drawingRef.current;
    if (!active) return;
    event.preventDefault();
    event.stopPropagation();
    const pt = toLocalPoint(event);
    const updated: AnnotationItem =
      active.tool === 'pen' || active.tool === 'highlighter'
        ? { ...active, points: [...active.points, pt] }
        : { ...active, points: [active.points[0], pt] };
    drawingRef.current = updated;
    if (drawRafIdRef.current === null) {
      drawRafIdRef.current = window.requestAnimationFrame(() => {
        drawRafIdRef.current = null;
        redraw(drawingRef.current);
      });
    }
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const active = drawingRef.current;
    if (!active) return;
    event.preventDefault();
    event.stopPropagation();
    if (drawRafIdRef.current !== null) {
      window.cancelAnimationFrame(drawRafIdRef.current);
      drawRafIdRef.current = null;
    }
    drawingRef.current = null;
    onChangeItems([...items, active]);
  };

  const commitTextPrompt = () => {
    if (!textPrompt) return;
    const trimmed = textPrompt.value.trim();
    if (trimmed) {
      onChangeItems([
        ...items,
        {
          id: `ann_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          tool: 'text',
          color,
          strokeWidth,
          points: [textPrompt.pt],
          text: trimmed,
        },
      ]);
    }
    setTextPrompt(null);
  };

  const barTop = rect.y > 54 ? rect.y - 46 : Math.min(window.innerHeight - 48, rect.y + 8);
  const barLeft = Math.max(8, Math.min(window.innerWidth - 520, rect.x));

  return (
    <>
      <canvas
        ref={canvasRef}
        data-testid="annotation-canvas"
        className="w-full h-full block cursor-crosshair pointer-events-auto"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      />

      {textPrompt && (
        <input
          type="text"
          autoFocus
          value={textPrompt.value}
          onChange={(e) => setTextPrompt({ ...textPrompt, value: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitTextPrompt();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              setTextPrompt(null);
            }
          }}
          onBlur={commitTextPrompt}
          placeholder="Nhập chữ..."
          className="fixed z-[100062] px-2 py-0.5 rounded bg-[#0c0e18]/92 border border-sky-400/80 text-xs outline-none pointer-events-auto"
          style={{
            left: `${rect.x + textPrompt.pt.x}px`,
            top: `${rect.y + textPrompt.pt.y}px`,
            color,
          }}
        />
      )}

      {/* Annotation tool palette */}
      <div
        data-testid="annotation-toolbar"
        className="glass-card glass-card--popover fixed z-[100061] flex items-center gap-1 px-2 py-1 rounded-xl border border-amber-400/45 shadow-2xl pointer-events-auto select-none flex-wrap"
        style={{
          left: `${barLeft}px`,
          top: `${barTop}px`,
        }}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        {TOOL_BUTTONS.map((btn) => (
          <button
            key={btn.id}
            type="button"
            data-testid={`ann-tool-${btn.id}`}
            onClick={() => setTool(btn.id)}
            className={[
              'ctrl-btn px-1.5 py-0.5 rounded text-[11px] font-semibold border',
              tool === btn.id
                ? 'bg-amber-500/35 text-amber-100 border-amber-400/70'
                : 'bg-slate-800/90 text-slate-200 border-slate-600/40 hover:bg-slate-700',
            ].join(' ')}
            title={btn.label}
          >
            {btn.icon}
          </button>
        ))}

        <div className="w-px h-4 bg-slate-600/60 mx-0.5" />

        {COLORS.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => setColor(c)}
            className={[
              'w-4 h-4 rounded-full border transition-transform',
              color === c ? 'border-white scale-115' : 'border-slate-500/60',
            ].join(' ')}
            style={{ backgroundColor: c }}
            aria-label={`Chọn màu ${c}`}
          />
        ))}

        <div className="w-px h-4 bg-slate-600/60 mx-0.5" />

        {STROKE_WIDTHS.map((sw) => (
          <button
            key={sw}
            type="button"
            onClick={() => setStrokeWidth(sw)}
            className={[
              'ctrl-btn w-5 h-5 rounded text-[9px] font-mono border flex items-center justify-center',
              strokeWidth === sw
                ? 'bg-sky-500/30 text-sky-100 border-sky-400/60'
                : 'bg-slate-800/80 text-slate-300 border-slate-600/40',
            ].join(' ')}
            title={`Độ nét ${sw}px`}
          >
            {sw}
          </button>
        ))}

        <div className="w-px h-4 bg-slate-600/60 mx-0.5" />

        <button
          type="button"
          data-testid="ann-undo"
          disabled={!canUndo}
          onClick={onUndo}
          className="ctrl-btn px-1.5 py-0.5 rounded text-[11px] bg-slate-800/90 text-slate-200 border border-slate-600/40 hover:bg-slate-700 disabled:opacity-35"
          title="Hoàn tác (Ctrl+Z)"
        >
          ↶
        </button>
        <button
          type="button"
          data-testid="ann-redo"
          disabled={!canRedo}
          onClick={onRedo}
          className="ctrl-btn px-1.5 py-0.5 rounded text-[11px] bg-slate-800/90 text-slate-200 border border-slate-600/40 hover:bg-slate-700 disabled:opacity-35"
          title="Làm lại (Ctrl+Y)"
        >
          ↷
        </button>
        <button
          type="button"
          onClick={onDone}
          className="ctrl-btn px-2 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/30 text-emerald-100 border border-emerald-400/50 hover:bg-emerald-500/45"
        >
          Xong
        </button>
      </div>
    </>
  );
}
