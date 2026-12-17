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

  const peerRefsRef = useRef(peerRefs);
  peerRefsRef.current = peerRefs;
  const snapEnabledRef = useRef(snapEnabled);
  snapEnabledRef.current = snapEnabled;

  useEffect(() => {
    setPos(initialPos);
    posRef.current = initialPos;
  }, [initialPos.x, initialPos.y]);

  const computeSnappedPosition = useCallback(
    (rawX: number, rawY: number): { x: number; y: number; guides: SnapGuideLines } => {
      const selfRect = selfRef.current?.getBoundingClientRect();
      const width = selfRect?.width ?? 280;
      const height = selfRect?.height ?? 60;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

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

        // Screen edge snapping
        trySnapX(VIEWPORT_MARGIN, VIEWPORT_MARGIN);
        trySnapX(vw - width - VIEWPORT_MARGIN, vw - VIEWPORT_MARGIN);
        trySnapY(VIEWPORT_MARGIN, VIEWPORT_MARGIN);
        trySnapY(vh - height - VIEWPORT_MARGIN, vh - VIEWPORT_MARGIN);

        // Peer floating panel / toolbar snapping
        for (const peerRef of peerRefsRef.current) {
          const peerEl = peerRef.current;
          if (!peerEl || peerEl === selfRef.current) continue;
          const peer = peerEl.getBoundingClientRect();
          if (peer.width === 0 || peer.height === 0) continue;

          // Dock side-by-side with small gap, or align flush edges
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
        guides: { verticalX: guideX, horizontalY: guideY },
      };
    },
    [selfRef, snapThreshold],
  );

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      if (!draggingRef.current) return;
      const dx = event.clientX - startCursorRef.current.x;
      const dy = event.clientY - startCursorRef.current.y;
      movedDistanceRef.current = Math.max(
        movedDistanceRef.current,
        Math.hypot(dx, dy),
      );

      const rawX = event.clientX - offsetRef.current.x;
      const rawY = event.clientY - offsetRef.current.y;
      const { x, y, guides } = computeSnappedPosition(rawX, rawY);
      const nextPos = { x, y };
      posRef.current = nextPos;
      setPos(nextPos);
      onSnapGuidesChange?.(
        guides.verticalX !== null || guides.horizontalY !== null ? guides : null,
      );
    };

    const finishDrag = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      setIsDragging(false);
      onDraggingChange?.(false);
      onSnapGuidesChange?.(null);
      if (movedDistanceRef.current > 2) {
        onPositionChange?.(posRef.current);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
    };
  }, [computeSnappedPosition, onDraggingChange, onPositionChange, onSnapGuidesChange]);

  const startDrag = (event: React.MouseEvent<HTMLElement> | React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    draggingRef.current = true;
    setIsDragging(true);
    movedDistanceRef.current = 0;
    startCursorRef.current = { x: event.clientX, y: event.clientY };
    offsetRef.current = {
      x: event.clientX - posRef.current.x,
      y: event.clientY - posRef.current.y,
    };
    onDraggingChange?.(true);
  };

  const wasClick = () => movedDistanceRef.current < 5;

  return { pos, isDragging, startDrag, wasClick };
}
