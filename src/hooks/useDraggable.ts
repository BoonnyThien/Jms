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

  useEffect(() => {
    setPos(initialPos);
    posRef.current = initialPos;
  }, [initialPos.x, initialPos.y]);

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      if (!draggingRef.current) return;
      const dx = event.clientX - startCursorRef.current.x;
      const dy = event.clientY - startCursorRef.current.y;
      movedDistanceRef.current = Math.max(
        movedDistanceRef.current,
        Math.hypot(dx, dy),
      );
      const nextPos = {
        x: event.clientX - offsetRef.current.x,
        y: event.clientY - offsetRef.current.y,
      };
      posRef.current = nextPos;
      setPos(nextPos);
    };

    const finishDrag = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      onDraggingChange?.(false);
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
  }, [onDraggingChange, onPositionChange]);

  const startDrag = (event: React.MouseEvent<HTMLElement> | React.PointerEvent<HTMLElement>) => {
    if (event.button !== 0) return;
    draggingRef.current = true;
    movedDistanceRef.current = 0;
    startCursorRef.current = { x: event.clientX, y: event.clientY };
    offsetRef.current = {
      x: event.clientX - posRef.current.x,
      y: event.clientY - posRef.current.y,
    };
    onDraggingChange?.(true);
  };

  const wasClick = () => movedDistanceRef.current < 5;

  return { pos, startDrag, wasClick };
}
