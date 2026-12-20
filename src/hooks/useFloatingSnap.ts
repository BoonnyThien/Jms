import { useCallback, useEffect, useRef, useState } from 'react';
import type React from 'react';
import type { Point2D, SnapGuideLines } from '../types/macro';

interface UseFloatingSnapOptions {
  initialPos: Point2D;
  selfRef: React.RefObject<HTMLDivElement | null>;
  peerRefs?: React.RefObject<HTMLDivElement | null>[];
  snapEnabled?: boolean;
  snapThreshold?: number;
  onDraggingChange?: (dragging: boolean) => void;
  onPositionChange?: (pos: Point2D) => void;
  onSnapGuidesChange?: (guides: SnapGuideLines | null) => void;
}

const VIEWPORT_MARGIN = 6;
const PANEL_GAP = 8;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

interface DragCache {
  selfWidth: number;
  selfHeight: number;
  vw: number;
  vh: number;
  peerRects: DOMRect[];
  dragOrigin: Point2D;
}

/**
 * High-performance pointer drag hook with magnetic snapping:
 * - Caches self + peer bounding rects once on `pointerdown` (zero layout thrash while dragging)
 * - Coalesces `pointermove` via `requestAnimationFrame`
 * - Applies GPU-composited `translate3d` directly on DOM node (0 React re-renders during drag)
 * - Only notifies `onSnapGuidesChange` when guide coordinates actually change
 */
export function useFloatingSnap({
  initialPos,
  selfRef,
  peerRefs = [],
  snapEnabled = true,
  snapThreshold = 12,
  onDraggingChange,
  onPositionChange,
  onSnapGuidesChange,
}: UseFloatingSnapOptions) {
  const [pos, setPos] = useState<Point2D>(initialPos);
  const [isDragging, setIsDragging] = useState(false);
  const posRef = useRef<Point2D>(initialPos);
  const startCursorRef = useRef<Point2D>({ x: 0, y: 0 });
  const offsetRef = useRef<Point2D>({ x: 0, y: 0 });
  const draggingRef = useRef(false);
  const movedDistanceRef = useRef(0);
  const rafIdRef = useRef<number | null>(null);
  const latestCursorRef = useRef<Point2D | null>(null);
  const dragCacheRef = useRef<DragCache | null>(null);
  const lastGuideRef = useRef<{ vx: number | null; hy: number | null }>({
    vx: null,
    hy: null,
  });

  const peerRefsRef = useRef(peerRefs);
  peerRefsRef.current = peerRefs;
  const snapEnabledRef = useRef(snapEnabled);
  snapEnabledRef.current = snapEnabled;

  useEffect(() => {
    setPos(initialPos);
    posRef.current = initialPos;
  }, [initialPos.x, initialPos.y]);

  const emitGuidesIfChanged = useCallback(
    (verticalX: number | null, horizontalY: number | null) => {
      const prev = lastGuideRef.current;
      if (prev.vx === verticalX && prev.hy === horizontalY) return;
      lastGuideRef.current = { vx: verticalX, hy: horizontalY };
      onSnapGuidesChange?.(
        verticalX !== null || horizontalY !== null
          ? { verticalX, horizontalY }
          : null,
      );
    },
    [onSnapGuidesChange],
  );

  const computeSnappedPosition = useCallback(
    (
      rawX: number,
      rawY: number,
    ): { x: number; y: number; verticalX: number | null; horizontalY: number | null } => {
      const cache = dragCacheRef.current;
      const width = cache?.selfWidth ?? 280;
      const height = cache?.selfHeight ?? 60;
      const vw = cache?.vw ?? window.innerWidth;
      const vh = cache?.vh ?? window.innerHeight;

      let x = clamp(rawX, VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN);
      let y = clamp(rawY, VIEWPORT_MARGIN, vh - height - VIEWPORT_MARGIN);

      let guideX: number | null = null;
      let guideY: number | null = null;

      if (snapEnabledRef.current) {
        let bestDx = snapThreshold + 1;
        let bestDy = snapThreshold + 1;

        const trySnapX = (candidateX: number, lineX: number) => {
          const dist = Math.abs(x - candidateX);
          if (dist < bestDx) {
            bestDx = dist;
            x = clamp(candidateX, VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN);
            guideX = lineX;
          }
        };

        const trySnapY = (candidateY: number, lineY: number) => {
          const dist = Math.abs(y - candidateY);
          if (dist < bestDy) {
            bestDy = dist;
            y = clamp(candidateY, VIEWPORT_MARGIN, vh - height - VIEWPORT_MARGIN);
            guideY = lineY;
          }
        };

        trySnapX(VIEWPORT_MARGIN, VIEWPORT_MARGIN);
        trySnapX(vw - width - VIEWPORT_MARGIN, vw - VIEWPORT_MARGIN);
        trySnapY(VIEWPORT_MARGIN, VIEWPORT_MARGIN);
        trySnapY(vh - height - VIEWPORT_MARGIN, vh - VIEWPORT_MARGIN);

        for (const peer of cache?.peerRects ?? []) {
          trySnapX(peer.right + PANEL_GAP, peer.right + PANEL_GAP / 2);
          trySnapX(peer.left - width - PANEL_GAP, peer.left - PANEL_GAP / 2);
          trySnapX(peer.left, peer.left);
          trySnapX(peer.right - width, peer.right);

          trySnapY(peer.bottom + PANEL_GAP, peer.bottom + PANEL_GAP / 2);
          trySnapY(peer.top - height - PANEL_GAP, peer.top - PANEL_GAP / 2);
          trySnapY(peer.top, peer.top);
          trySnapY(peer.bottom - height, peer.bottom);
        }
      }

      return {
        x: Math.round(x),
        y: Math.round(y),
        verticalX: guideX,
        horizontalY: guideY,
      };
    },
    [snapThreshold],
  );

  useEffect(() => {
    const flushFrame = () => {
      rafIdRef.current = null;
      if (!draggingRef.current || !latestCursorRef.current) return;
      const cursor = latestCursorRef.current;
      const dx = cursor.x - startCursorRef.current.x;
      const dy = cursor.y - startCursorRef.current.y;
      movedDistanceRef.current = Math.max(
        movedDistanceRef.current,
        Math.hypot(dx, dy),
      );

      const rawX = cursor.x - offsetRef.current.x;
      const rawY = cursor.y - offsetRef.current.y;
      const { x, y, verticalX, horizontalY } = computeSnappedPosition(rawX, rawY);
      posRef.current = { x, y };

      const el = selfRef.current;
      const origin = dragCacheRef.current?.dragOrigin;
      if (el && origin) {
        el.style.transform = `translate3d(${x - origin.x}px, ${y - origin.y}px, 0)`;
      } else {
        setPos({ x, y });
      }
      emitGuidesIfChanged(verticalX, horizontalY);
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!draggingRef.current) return;
      latestCursorRef.current = { x: event.clientX, y: event.clientY };
      if (rafIdRef.current === null) {
        rafIdRef.current = window.requestAnimationFrame(flushFrame);
      }
    };

    const finishDrag = () => {
      if (!draggingRef.current) return;
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      if (latestCursorRef.current) {
        const cursor = latestCursorRef.current;
        const rawX = cursor.x - offsetRef.current.x;
        const rawY = cursor.y - offsetRef.current.y;
        const { x, y } = computeSnappedPosition(rawX, rawY);
        posRef.current = { x, y };
      }

      const el = selfRef.current;
      if (el) {
        el.style.transform = '';
      }

      draggingRef.current = false;
      latestCursorRef.current = null;
      dragCacheRef.current = null;
      setPos(posRef.current);
      setIsDragging(false);
      onDraggingChange?.(false);
      emitGuidesIfChanged(null, null);
      if (movedDistanceRef.current > 2) {
        onPositionChange?.(posRef.current);
      }
    };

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
  }, [
    selfRef,
    computeSnappedPosition,
    emitGuidesIfChanged,
    onDraggingChange,
    onPositionChange,
  ]);

  const startDrag = (
    event: React.MouseEvent<HTMLElement> | React.PointerEvent<HTMLElement>,
  ) => {
    if (event.button !== 0) return;

    const selfRect = selfRef.current?.getBoundingClientRect();
    const peerRects: DOMRect[] = [];
    for (const peerRef of peerRefsRef.current) {
      const peerEl = peerRef.current;
      if (!peerEl || peerEl === selfRef.current) continue;
      const r = peerEl.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) peerRects.push(r);
    }

    dragCacheRef.current = {
      selfWidth: selfRect?.width ?? 280,
      selfHeight: selfRect?.height ?? 60,
      vw: window.innerWidth,
      vh: window.innerHeight,
      peerRects,
      dragOrigin: { ...posRef.current },
    };

    draggingRef.current = true;
    setIsDragging(true);
    movedDistanceRef.current = 0;
    startCursorRef.current = { x: event.clientX, y: event.clientY };
    latestCursorRef.current = { x: event.clientX, y: event.clientY };
    offsetRef.current = {
      x: event.clientX - posRef.current.x,
      y: event.clientY - posRef.current.y,
    };
    onDraggingChange?.(true);
  };

  const wasClick = () => movedDistanceRef.current < 5;

  return { pos, isDragging, startDrag, wasClick };
}
