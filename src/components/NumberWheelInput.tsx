import React, { useEffect, useRef, useState } from 'react';

interface NumberWheelInputProps {
  value: number;
  disabled?: boolean;
  min?: number;
  max?: number;
  wheelStep?: number;
  shiftStep?: number;
  altStep?: number;
  className?: string;
  ariaLabel?: string;
  title?: string;
  onChange: (nextValue: number) => void;
}

function clampValue(val: number, min?: number, max?: number): number {
  let res = val;
  if (min !== undefined) res = Math.max(min, res);
  if (max !== undefined) res = Math.min(max, res);
  return res;
}

export function NumberWheelInput({
  value,
  disabled = false,
  min,
  max,
  wheelStep = 1,
  shiftStep = 10,
  altStep = 5,
  className = '',
  ariaLabel,
  title,
  onChange,
}: NumberWheelInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [bump, setBump] = useState<'up' | 'down' | null>(null);
  const bumpTimerRef = useRef<number | null>(null);

  const valueRef = useRef(value);
  valueRef.current = value;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const triggerBump = (dir: 'up' | 'down') => {
    setBump(dir);
    if (bumpTimerRef.current !== null) {
      window.clearTimeout(bumpTimerRef.current);
    }
    bumpTimerRef.current = window.setTimeout(() => {
      setBump(null);
    }, 170);
  };

  useEffect(() => {
    return () => {
      if (bumpTimerRef.current !== null) {
        window.clearTimeout(bumpTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return undefined;

    const handleWheel = (event: WheelEvent) => {
      if (disabledRef.current) return;
      if (event.deltaY === 0) return;

      event.preventDefault();
      event.stopPropagation();

      const direction = event.deltaY < 0 ? 1 : -1;
      const stepSize = event.shiftKey
        ? shiftStep
        : event.altKey
          ? altStep
          : wheelStep;
      const current = Number.isFinite(valueRef.current) ? valueRef.current : 0;
      const next = clampValue(Math.round(current + direction * stepSize), min, max);

      if (next !== current) {
        onChangeRef.current(next);
        triggerBump(direction > 0 ? 'up' : 'down');
      }
    };

    el.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheel);
    };
  }, [min, max, wheelStep, shiftStep, altStep]);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      const dir = event.key === 'ArrowUp' ? 1 : -1;
      const stepSize = event.shiftKey
        ? shiftStep
        : event.altKey
          ? altStep
          : wheelStep;
      const current = Number.isFinite(value) ? value : 0;
      const next = clampValue(Math.round(current + dir * stepSize), min, max);
      if (next !== current) {
        onChange(next);
        triggerBump(dir > 0 ? 'up' : 'down');
      }
    }
  };

  return (
    <input
      ref={inputRef}
      type="number"
      value={Number.isFinite(value) ? value : 0}
      disabled={disabled}
      min={min}
      max={max}
      onKeyDown={handleKeyDown}
      onChange={(event) => {
        const parsed = Number(event.target.value);
        onChange(
          Number.isFinite(parsed) ? clampValue(Math.round(parsed), min, max) : min ?? 0,
        );
      }}
      aria-label={ariaLabel}
      title={
        title ??
        `Lăn chuột để tăng/giảm (${wheelStep}, giữ Shift ±${shiftStep}, Alt ±${altStep})`
      }
      className={[
        'step-input',
        bump === 'up' ? 'wheel-bump-up' : '',
        bump === 'down' ? 'wheel-bump-down' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    />
  );
}
