import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SnipRect } from '../../types/macro';

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const HANDLE_DEFS: {
  id: ResizeHandle;
  className: string;
  cursor: string;
}[] = [
  { id: 'nw', className: 'snip-handle--nw', cursor: 'nwse-resize' },
  { id: 'n', className: 'snip-handle--n', cursor: 'ns-resize' },
  { id: 'ne', className: 'snip-handle--ne', cursor: 'nesw-resize' },
  { id: 'e', className: 'snip-handle--e', cursor: 'ew-resize' },
  { id: 'se', className: 'snip-handle--se', cursor: 'nwse-resize' },
  { id: 's', className: 'snip-handle--s', cursor: 'ns-resize' },
  { id: 'sw', className: 'snip-handle--sw', cursor: 'nesw-resize' },
  { id: 'w', className: 'snip-handle--w', cursor: 'ew-resize' },
];

const MIN_RECT_SIZE = 8;

interface SelectionBoxProps {
  rect: SnipRect;
  interactive: boolean;
  isAnnotating: boolean;
  onLiveRectChange?: (next: SnipRect) => void;
  onChangeRect: (next: SnipRect) => void;
  onRunOcr: () => void;
  onToggleAnnotate: () => void;
  onPin: () => void;
  onCopyImage: () => void;
  onReselect: () => void;
  onCancel: () => void;
  children?: React.ReactNode;
}

interface DragState {
  mode: 'move' | ResizeHandle;
  pointerId: number;
  startX: number;
  startY: number;
  vw: number;
  vh: number;
  origin: SnipRect;
}

function clampRect(rect: SnipRect, vw: number, vh: number): SnipRect {
  const width = Math.max(MIN_RECT_SIZE, Math.min(vw, rect.width));
  const height = Math.max(MIN_RECT_SIZE, Math.min(vh, rect.height));
  const x = Math.max(0, Math.min(vw - width, rect.x));
  const y = Math.max(0, Math.min(vh - height, rect.y));
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  };
}

function computeNextRect(
  drag: DragState,
  clientX: number,
  clientY: number,
  shiftKey: boolean,
): SnipRect {
  const dx = clientX - drag.startX;
  const dy = clientY - drag.startY;
  const o = drag.origin;
  const vw = drag.vw;
  const vh = drag.vh;

  if (drag.mode === 'move') {
    return clampRect(
      {
        x: o.x + dx,
        y: o.y + dy,
        width: o.width,
        height: o.height,
      },
      vw,
      vh,
    );
  }

  let left = o.x;
  let top = o.y;
  let right = o.x + o.width;
  let bottom = o.y + o.height;

  if (drag.mode.includes('w')) {
    left = Math.max(0, Math.min(right - MIN_RECT_SIZE, o.x + dx));
  }
  if (drag.mode.includes('e')) {
    right = Math.min(vw, Math.max(left + MIN_RECT_SIZE, o.x + o.width + dx));
  }
  if (drag.mode.includes('n')) {
    top = Math.max(0, Math.min(bottom - MIN_RECT_SIZE, o.y + dy));
  }
  if (drag.mode.includes('s')) {
    bottom = Math.min(vh, Math.max(top + MIN_RECT_SIZE, o.y + o.height + dy));
  }

  const isCorner = drag.mode.length === 2;
  if (shiftKey && isCorner) {
    const w = right - left;
    const h = bottom - top;
    const side = Math.max(MIN_RECT_SIZE, Math.max(w, h));
    if (drag.mode.includes('w')) left = Math.max(0, right - side);
    else right = Math.min(vw, left + side);
    if (drag.mode.includes('n')) top = Math.max(0, bottom - side);
    else bottom = Math.min(vh, top + side);
  }

  return {
    x: Math.round(left),
    y: Math.round(top),
    width: Math.round(Math.max(MIN_RECT_SIZE, right - left)),
    height: Math.round(Math.max(MIN_RECT_SIZE, bottom - top)),
  };
}

export function SelectionBox({
  rect,
  interactive,
  isAnnotating,
  onLiveRectChange,
  onChangeRect,
  onRunOcr,
  onToggleAnnotate,
  onPin,
  onCopyImage,
  onReselect,
  onCancel,
  children,
}: SelectionBoxProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const badgeRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const latestEventRef = useRef<{ clientX: number; clientY: number; shiftKey: boolean } | null>(null);
  const lastBadgeTextRef = useRef<string>('');
  const [isDragging, setIsDragging] = useState(false);

  const applyRectDom = useCallback(
    (next: SnipRect, vw: number, vh: number) => {
      const box = boxRef.current;
      if (box) {
        box.style.transform = `translate3d(${next.x}px, ${next.y}px, 0)`;
        box.style.width = `${next.width}px`;
        box.style.height = `${next.height}px`;
      }
      const badge = badgeRef.current;
      if (badge) {
        const badgeLeft = Math.max(8, Math.min(vw - 120, next.x));
        const badgeTop =
          next.y > 30 ? next.y - 26 : Math.min(vh - 28, next.y + next.height + 6);
        badge.style.transform = `translate3d(${badgeLeft}px, ${badgeTop}px, 0)`;
        const label = `${Math.round(next.width)} × ${Math.round(next.height)} px`;
        if (lastBadgeTextRef.current !== label) {
          lastBadgeTextRef.current = label;
          badge.textContent = label;
        }
      }
      onLiveRectChange?.(next);
    },
    [onLiveRectChange],
  );

  // Sync imperative DOM styles whenever rect is updated externally (e.g. Arrow keys nudge)
  useLayoutEffect(() => {
    if (!dragRef.current) {
      applyRectDom(rect, window.innerWidth, window.innerHeight);
    }
  }, [rect, applyRectDom]);

  const handlePointerMove = useCallback(
    (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      latestEventRef.current = {
        clientX: event.clientX,
        clientY: event.clientY,
        shiftKey: event.shiftKey,
      };
      if (rafIdRef.current === null) {
        rafIdRef.current = window.requestAnimationFrame(() => {
          rafIdRef.current = null;
          const active = dragRef.current;
          const latest = latestEventRef.current;
          if (active && latest) {
            const next = computeNextRect(
              active,
              latest.clientX,
              latest.clientY,
              latest.shiftKey,
            );
            applyRectDom(next, active.vw, active.vh);
          }
        });
      }
    },
    [applyRectDom],
  );

  const finishDrag = useCallback(
    (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || event.pointerId !== drag.pointerId) return;
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      const finalRect = computeNextRect(drag, event.clientX, event.clientY, event.shiftKey);
      applyRectDom(finalRect, drag.vw, drag.vh);
      latestEventRef.current = null;
      dragRef.current = null;
      setIsDragging(false);
      onChangeRect(finalRect);
    },
    [applyRectDom, onChangeRect],
  );

  useEffect(() => {
    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
    };
  }, [handlePointerMove, finishDrag]);

  const startDrag = (
    mode: 'move' | ResizeHandle,
    event: React.PointerEvent<HTMLElement>,
  ) => {
    if (!interactive || isAnnotating || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic events without active pointer capture
    }
    dragRef.current = {
      mode,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      vw: window.innerWidth,
      vh: window.innerHeight,
      origin: { ...rect },
    };
    setIsDragging(true);
  };

  const badgeLeft = Math.max(8, Math.min(window.innerWidth - 120, rect.x));
  const badgeTop =
    rect.y > 30 ? rect.y - 26 : Math.min(window.innerHeight - 28, rect.y + rect.height + 6);

  // Smart toolbar placement: prefer below selection; flip above or tuck inside when near edge
  const toolbarWidth = 420;
  const toolbarHeight = 40;
  const spaceBelow = window.innerHeight - (rect.y + rect.height);
  let toolbarTop = rect.y + rect.height + 8;
  if (spaceBelow < toolbarHeight + 14) {
    toolbarTop =
      rect.y > toolbarHeight + 14
        ? rect.y - toolbarHeight - 8
        : Math.max(8, rect.y + rect.height - toolbarHeight - 8);
  }
  const toolbarLeft = Math.max(
    8,
    Math.min(
      window.innerWidth - Math.min(toolbarWidth, window.innerWidth - 16) - 8,
      rect.x + rect.width - toolbarWidth,
    ),
  );

  return (
    <>
      {/* Main Spotlight border box (GPU-positioned via translate3d) */}
      <div
        ref={boxRef}
        data-testid="snip-selection-box"
        className={[
          'snip-selection-box',
          interactive && !isAnnotating ? 'pointer-events-auto cursor-move' : 'pointer-events-none',
        ].join(' ')}
        style={{
          transform: `translate3d(${rect.x}px, ${rect.y}px, 0)`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
        }}
        onPointerDown={(event) => startDrag('move', event)}
        onDoubleClick={(event) => {
          if (interactive && !isAnnotating) {
            event.stopPropagation();
            onRunOcr();
          }
        }}
      >
        {/* Optional overlay children (e.g. lazy AnnotationCanvas / WordSelectionLayer) */}
        {children}

        {/* 8 Pointer-Event resize handles */}
        {interactive && !isAnnotating && HANDLE_DEFS.map((handle) => (
          <div
            key={handle.id}
            data-testid={`snip-handle-${handle.id}`}
            data-handle={handle.id}
            className={`snip-handle ${handle.className}`}
            style={{ cursor: handle.cursor }}
            onPointerDown={(event) => startDrag(handle.id, event)}
            aria-label={`Kéo cạnh ${handle.id}`}
          />
        ))}
      </div>

      {/* Live W × H pixel badge (GPU-positioned via translate3d) */}
      <div
        ref={badgeRef}
        data-testid="snip-size-badge"
        className="snip-gpu-layer fixed top-0 left-0 z-[100056] pointer-events-none px-2 py-0.5 rounded bg-[#0c0e18]/90 border border-sky-400/50 text-[10px] font-mono text-sky-100"
        style={{
          transform: `translate3d(${badgeLeft}px, ${badgeTop}px, 0)`,
        }}
      >
        {Math.round(rect.width)} × {Math.round(rect.height)} px
      </div>

      {/* Floating action toolbar anchored near selection (hidden + backdrop blur disabled while dragging) */}
      {interactive && (
        <div
          data-testid="snip-action-toolbar"
          className={[
            'glass-card glass-card--popover fixed z-[100059] flex items-center gap-1 px-1.5 py-1 rounded-xl border border-sky-400/45 shadow-2xl select-none',
            isDragging ? 'glass-card--dragging opacity-0 pointer-events-none' : '',
          ].join(' ')}
          style={{
            left: `${toolbarLeft}px`,
            top: `${toolbarTop}px`,
          }}
          onPointerDown={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            type="button"
            data-testid="snip-btn-ocr"
            onClick={onRunOcr}
            className="ctrl-btn px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-sky-500/30 text-sky-100 border border-sky-400/50 hover:bg-sky-500/45 whitespace-nowrap"
            title="Nhận diện chữ OCR vùng chọn (Enter)"
          >
            📋 OCR
          </button>
          <button
            type="button"
            data-testid="snip-btn-annotate"
            onClick={onToggleAnnotate}
            className={[
              'ctrl-btn px-2 py-1 rounded-lg text-[11px] font-semibold border whitespace-nowrap',
              isAnnotating
                ? 'bg-amber-500/35 text-amber-100 border-amber-400/60'
                : 'bg-slate-800/90 text-slate-100 border-slate-600/45 hover:bg-slate-700',
            ].join(' ')}
            title="Mở công cụ vẽ chú thích (Pen / Arrow / Mosaic / Text)"
          >
            ✏ Chú thích
          </button>
          <button
            type="button"
            data-testid="snip-btn-pin"
            onClick={onPin}
            className="ctrl-btn px-2 py-1 rounded-lg text-[11px] font-semibold bg-indigo-500/25 text-indigo-100 border border-indigo-400/45 hover:bg-indigo-500/40 whitespace-nowrap"
            title="Ghim vùng ảnh nổi trên màn hình (Always-on-top)"
          >
            📌 Ghim
          </button>
          <button
            type="button"
            data-testid="snip-btn-copy-img"
            onClick={onCopyImage}
            className="ctrl-btn px-2 py-1 rounded-lg text-[11px] font-semibold bg-slate-800/90 text-slate-100 border border-slate-600/45 hover:bg-slate-700 whitespace-nowrap"
            title="Copy vùng ảnh (kèm chú thích nếu có) vào clipboard"
          >
            📷 Ảnh
          </button>
          <button
            type="button"
            data-testid="snip-btn-reselect"
            onClick={onReselect}
            className="ctrl-btn px-1.5 py-1 rounded-lg text-[11px] text-slate-300 hover:bg-slate-700/80 hover:text-white"
            title="Vẽ lại vùng chọn khác"
            aria-label="Chọn lại vùng"
          >
            ↺
          </button>
          <button
            type="button"
            data-testid="snip-btn-cancel"
            onClick={onCancel}
            className="ctrl-btn px-1.5 py-1 rounded-lg text-[11px] text-rose-300 hover:bg-rose-500/25 hover:text-rose-100"
            title="Đóng cắt ảnh (Esc)"
            aria-label="Hủy"
          >
            ✕
          </button>
        </div>
      )}
    </>
  );
}
