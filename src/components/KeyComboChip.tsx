import { useEffect, useRef, useState } from 'react';
import {
  formatKeyChipLabel,
  isNoneKeyCombo,
  keyboardEventToAccelerator,
} from '../utils/hotkeys';

interface KeyComboChipProps {
  value: string;
  disabled?: boolean;
  allowNone?: boolean;
  compact?: boolean;
  warning?: boolean;
  title?: string;
  onChange: (nextCombo: string) => void;
  onCapturingChange?: (capturing: boolean) => void;
}

const QUICK_KEY_PRESETS: { value: string; label: string }[] = [
  { value: 'Enter', label: '↵ Enter' },
  { value: 'Tab', label: '⇥ Tab' },
  { value: 'Space', label: '␣ Space' },
  { value: 'Ctrl+A', label: 'Ctrl+A' },
  { value: 'Ctrl+V', label: 'Ctrl+V' },
  { value: 'Shift+Enter', label: 'Shift+↵ Enter' },
  { value: 'Escape', label: 'Esc (gán phím)' },
];

export function KeyComboChip({
  value,
  disabled = false,
  allowNone = false,
  compact = false,
  warning = false,
  title,
  onChange,
  onCapturingChange,
}: KeyComboChipProps) {
  const chipRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number }>({
    left: 0,
    top: 0,
  });

  useEffect(() => {
    onCapturingChange?.(isCapturing);
    return () => {
      if (isCapturing) {
        onCapturingChange?.(false);
      }
    };
  }, [isCapturing, onCapturingChange]);

  useEffect(() => {
    if (!isCapturing) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();

      if (
        event.key === 'Escape' &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        !event.metaKey
      ) {
        setIsCapturing(false);
        return;
      }

      const acc = keyboardEventToAccelerator(event);
      if (!acc) return;

      onChange(acc);
      setIsCapturing(false);
    };

    const handlePointerDownOutside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        chipRef.current?.contains(target) ||
        menuRef.current?.contains(target)
      ) {
        return;
      }
      setIsCapturing(false);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('pointerdown', handlePointerDownOutside, true);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('pointerdown', handlePointerDownOutside, true);
    };
  }, [isCapturing, onChange]);

  const handleToggleCapture = () => {
    if (disabled) return;
    if (isCapturing) {
      setIsCapturing(false);
      return;
    }

    const rect = chipRef.current?.getBoundingClientRect();
    if (rect) {
      const menuWidth = 178;
      const estimatedHeight = 220;
      const left = Math.min(
        Math.max(8, rect.left),
        Math.max(8, window.innerWidth - menuWidth - 8),
      );
      const top =
        rect.bottom + estimatedHeight > window.innerHeight - 8
          ? Math.max(8, rect.top - estimatedHeight - 4)
          : rect.bottom + 4;
      setMenuPos({ left, top });
    }
    setIsCapturing(true);
  };

  const label = formatKeyChipLabel(value);
  const isNone = isNoneKeyCombo(value);

  return (
    <>
      <button
        ref={chipRef}
        type="button"
        disabled={disabled}
        onClick={handleToggleCapture}
        title={
          title ??
          'Bấm để nhấn tổ hợp phím mới (Esc để hủy) hoặc chọn nhanh từ menu'
        }
        className={[
          'ctrl-btn inline-flex items-center justify-center gap-1 rounded-md border font-mono truncate max-w-full',
          compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-1 text-[11px]',
          isCapturing
            ? 'bg-indigo-500/40 text-indigo-50 border-indigo-400 animate-pulse shadow-[0_0_0_2px_rgba(99,102,241,0.28)]'
            : warning
              ? 'bg-amber-500/25 text-amber-100 border-amber-400/70 hover:bg-amber-500/35'
              : isNone
                ? 'bg-[#141727] text-slate-400 border-slate-600/40 hover:bg-[#1d2238] hover:text-slate-200'
                : 'bg-[#19203a] text-indigo-100 border-indigo-400/45 hover:bg-[#232c4f]',
          disabled ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer',
        ].join(' ')}
      >
        <span className="truncate">
          {isCapturing ? 'Nhấn tổ hợp phím...' : label}
        </span>
        {!isCapturing && <span className="text-[8px] opacity-75">▾</span>}
      </button>

      {isCapturing && (
        <div
          ref={menuRef}
          className="glass-card glass-card--popover fixed z-[100030] w-[184px] rounded-xl p-1.5 border border-indigo-400/45 shadow-2xl"
          style={{ left: `${menuPos.left}px`, top: `${menuPos.top}px` }}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={(event) => event.stopPropagation()}
        >
          <div className="px-2 py-1 text-[10px] text-indigo-200/80 border-b border-white/10 mb-1 flex items-center justify-between">
            <span>Chọn nhanh</span>
            <span className="text-white/40">Esc hủy</span>
          </div>
          <div className="flex flex-col gap-0.5 max-h-[168px] overflow-y-auto step-list">
            {QUICK_KEY_PRESETS.map((preset) => {
              const active =
                value.trim().toLowerCase() === preset.value.toLowerCase();
              return (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => {
                    onChange(preset.value);
                    setIsCapturing(false);
                  }}
                  className={[
                    'w-full text-left px-2 py-1 rounded-md text-[11px] font-mono transition-colors flex items-center justify-between',
                    active
                      ? 'bg-indigo-500/30 text-indigo-100'
                      : 'text-white/80 hover:bg-white/10',
                  ].join(' ')}
                >
                  <span>{preset.label}</span>
                  {active && <span className="text-[9px] text-indigo-300">✓</span>}
                </button>
              );
            })}
            {allowNone && (
              <button
                type="button"
                onClick={() => {
                  onChange('None');
                  setIsCapturing(false);
                }}
                className={[
                  'w-full text-left px-2 py-1 rounded-md text-[11px] font-mono transition-colors flex items-center justify-between border-t border-white/5 mt-0.5 pt-1',
                  isNone
                    ? 'bg-white/15 text-white'
                    : 'text-white/55 hover:bg-white/10',
                ].join(' ')}
              >
                <span>Không (Bỏ qua)</span>
                {isNone && <span className="text-[9px] text-indigo-300">✓</span>}
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
}
