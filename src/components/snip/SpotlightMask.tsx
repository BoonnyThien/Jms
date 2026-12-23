import { forwardRef, useImperativeHandle, useLayoutEffect, useRef } from 'react';
import type { Point2D, SnipRect } from '../../types/macro';

export interface SpotlightMaskHandle {
  setCursor: (pt: Point2D | null) => void;
  setSelection: (rect: SnipRect | null) => void;
}

interface SpotlightMaskProps {
  snapshotUrl: string | null;
  selection: SnipRect | null;
  showCrosshair?: boolean;
  hotkeyLabel: string;
  tooSmallHint: boolean;
  showHint?: boolean;
}

function buildSpotlightClipPath(rect: SnipRect | null): string {
  if (!rect || rect.width <= 0 || rect.height <= 0) {
    return 'none';
  }
  const vw = Math.max(window.innerWidth + 2, rect.x + rect.width + 2);
  const vh = Math.max(window.innerHeight + 2, rect.y + rect.height + 2);
  const x = Math.round(rect.x);
  const y = Math.round(rect.y);
  const x2 = Math.round(rect.x + rect.width);
  const y2 = Math.round(rect.y + rect.height);
  // Outer clockwise + inner counter-clockwise => clean cutout under both nonzero and evenodd rules,
  // zero seams at fractional Windows DPI (125%/150%), and no full-screen SVG <mask> buffer.
  return `path("M0 0 H${vw} V${vh} H0 Z M${x} ${y} V${y2} H${x2} V${y} Z")`;
}

export const SpotlightMask = forwardRef<SpotlightMaskHandle, SpotlightMaskProps>(
  function SpotlightMask(
    {
      snapshotUrl,
      selection,
      showCrosshair = false,
      hotkeyLabel,
      tooSmallHint,
      showHint = true,
    },
    ref,
  ) {
    const veilRef = useRef<HTMLDivElement>(null);
    const vLineRef = useRef<HTMLDivElement>(null);
    const hLineRef = useRef<HTMLDivElement>(null);
    const coordRef = useRef<HTMLDivElement>(null);
    const hintRef = useRef<HTMLDivElement>(null);
    const activeRectRef = useRef<SnipRect | null>(selection);
    const lastCoordTextRef = useRef<string>('');

    const applySelectionDom = (rect: SnipRect | null) => {
      activeRectRef.current = rect;
      const veil = veilRef.current;
      if (veil) {
        veil.style.clipPath = buildSpotlightClipPath(rect);
      }
      const hint = hintRef.current;
      if (hint) {
        const shouldHide = !showHint || (rect !== null && rect.y < 64);
        hint.style.opacity = shouldHide ? '0' : '1';
      }
    };

    const applyCursorDom = (pt: Point2D | null) => {
      const vLine = vLineRef.current;
      const hLine = hLineRef.current;
      const coord = coordRef.current;
      if (!vLine || !hLine || !coord) return;

      if (!pt || !showCrosshair) {
        vLine.style.opacity = '0';
        hLine.style.opacity = '0';
        coord.style.opacity = '0';
        return;
      }

      const rx = Math.round(pt.x);
      const ry = Math.round(pt.y);
      const badgeX = Math.min(window.innerWidth - 96, rx + 12);
      const badgeY = Math.min(window.innerHeight - 28, ry + 12);

      vLine.style.transform = `translate3d(${rx}px, 0, 0)`;
      vLine.style.opacity = '1';
      hLine.style.transform = `translate3d(0, ${ry}px, 0)`;
      hLine.style.opacity = '1';
      coord.style.transform = `translate3d(${badgeX}px, ${badgeY}px, 0)`;
      coord.style.opacity = '1';

      const coordText = `${rx}, ${ry}`;
      if (lastCoordTextRef.current !== coordText) {
        lastCoordTextRef.current = coordText;
        coord.textContent = coordText;
      }
    };

    useImperativeHandle(
      ref,
      () => ({
        setCursor: applyCursorDom,
        setSelection: applySelectionDom,
      }),
      [showCrosshair, showHint],
    );

    useLayoutEffect(() => {
      applySelectionDom(selection);
    }, [selection, showHint]);

    useLayoutEffect(() => {
      if (!showCrosshair) {
        applyCursorDom(null);
      }
    }, [showCrosshair]);

    useLayoutEffect(() => {
      const handleResize = () => {
        if (activeRectRef.current) {
          applySelectionDom(activeRectRef.current);
        }
      };
      window.addEventListener('resize', handleResize);
      return () => window.removeEventListener('resize', handleResize);
    }, [showHint]);

    const hideTopHint =
      !showHint || (selection !== null && selection.y < 64);

    return (
      <>
        {/* Freeze-frame backing layer captured in RAM when snip started (promoted to its own GPU layer) */}
        {snapshotUrl && (
          <img
            src={snapshotUrl}
            alt=""
            draggable={false}
            decoding="sync"
            className="snip-gpu-layer fixed inset-0 w-full h-full object-fill pointer-events-none select-none z-[100049]"
          />
        )}

        {/* Lightweight single-div Spotlight veil (24% dim) with hardware-accelerated path cutout */}
        <div
          ref={veilRef}
          className="snip-veil fixed inset-0 pointer-events-none z-[100050]"
          style={{
            clipPath: buildSpotlightClipPath(selection),
          }}
          aria-hidden="true"
        />

        {/* GPU-composited live crosshair guides while selecting (0 React re-renders on mouse move) */}
        {showCrosshair && (
          <>
            <div
              ref={vLineRef}
              className="snip-crosshair-v fixed top-0 left-0 bottom-0 w-px bg-sky-400/35 pointer-events-none z-[100051]"
              style={{ opacity: 0 }}
            />
            <div
              ref={hLineRef}
              className="snip-crosshair-h fixed top-0 left-0 right-0 h-px bg-sky-400/35 pointer-events-none z-[100051]"
              style={{ opacity: 0 }}
            />
            <div
              ref={coordRef}
              className="snip-crosshair-coord fixed top-0 left-0 pointer-events-none z-[100056] px-1.5 py-0.5 rounded bg-[#0c0e18]/88 border border-sky-400/40 text-[10px] font-mono text-sky-200"
              style={{ opacity: 0 }}
            />
          </>
        )}

        {/* Top instruction pill */}
        {showHint && (
          <div
            ref={hintRef}
            className="fixed top-3.5 left-1/2 -translate-x-1/2 z-[100058] pointer-events-none px-4 py-2 rounded-full bg-[#0c0e18]/92 border border-sky-400/50 shadow-xl flex items-center gap-2 text-xs text-slate-100 whitespace-nowrap transition-opacity duration-100"
            style={{ opacity: hideTopHint ? 0 : 1 }}
          >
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
  },
);
