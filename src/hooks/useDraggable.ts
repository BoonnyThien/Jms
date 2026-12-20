import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import type { Point2D } from '../types/macro';

interface UseDraggableOptions {
  initialPos: Point2D;
  onDraggingChange?: (dragging: boolean) => void;
  onPositionChange?: (pos: Point2D) => void;
}

export function useDraggable({
  initialPos,
  onDraggingChange,
  onPositionChange,
}: UseDraggableOptions) {
  const [pos, setPos] = useState<Point2D>(initialPos);
  const posRef = useRef<Point2D>(initialPos);
  const startCursorRef = useRef<Point2D>({ x: 0, y: 0 });
  const offsetRef = useRef<Point2D>({ x: 0, y: 0 });
  const draggingRef = useRef(false);
  const movedDistanceRef = useRef(0);
  const rafIdRef = useRef<number | null>(null);
  const latestCursorRef = useRef<Point2D | null>(null);

  useEffect(() => {
    setPos(initialPos);
    posRef.current = initialPos;
  }, [initialPos.x, initialPos.y]);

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
      const nextPos = {
        x: Math.round(cursor.x - offsetRef.current.x),
        y: Math.round(cursor.y - offsetRef.current.y),
      };
      posRef.current = nextPos;
      setPos(nextPos);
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
        posRef.current = {
          x: Math.round(latestCursorRef.current.x - offsetRef.current.x),
          y: Math.round(latestCursorRef.current.y - offsetRef.current.y),
        };
        setPos(posRef.current);
      }
      draggingRef.current = false;
      latestCursorRef.current = null;
      onDraggingChange?.(false);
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
  }, [onDraggingChange, onPositionChange]);

  const startDrag = (
    event: React.MouseEvent<HTMLElement> | React.PointerEvent<HTMLElement>,
  ) => {
    if (event.button !== 0) return;
    if ('pointerId' in event) {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Ignore synthetic events
      }
    }
    draggingRef.current = true;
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

  return { pos, startDrag, wasClick };
}
