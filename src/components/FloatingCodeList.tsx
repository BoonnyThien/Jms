import React, { forwardRef, useEffect, useState } from 'react';
import { useDraggable } from '../hooks/useDraggable';
import type { Point2D } from '../types/macro';
import {
  formatCodeTextareaInput,
  isValidTwelveDigitCode,
  parseCodeLines,
} from '../utils/codeFormat';

interface FloatingCodeListProps {
  pos: Point2D;
  list1: string[];
  list2: string[];
  repeatAfterCycle: boolean;
  lastCopiedCode: string | null;
  disabled: boolean;
  onPositionChange: (pos: Point2D) => void;
  onDraggingChange: (dragging: boolean) => void;
  onList1Change: (codes: string[]) => void;
  onMoveAllList2ToList1: () => void;
  onClearList1: () => void;
  onClearList2: () => void;
  onManualPasteNext: () => void;
  onToggleRepeat: (repeat: boolean) => void;
  onClose: () => void;
}

export const FloatingCodeList = forwardRef<HTMLDivElement, FloatingCodeListProps>(
  function FloatingCodeList(
    {
      pos: initialPos,
      list1,
      list2,
      repeatAfterCycle,
      lastCopiedCode,
      disabled,
      onPositionChange,
      onDraggingChange,
      onList1Change,
      onMoveAllList2ToList1,
      onClearList1,
      onClearList2,
      onManualPasteNext,
      onToggleRepeat,
      onClose,
    },
    ref,
  ) {
    const { pos, startDrag } = useDraggable({
      initialPos,
      onDraggingChange,
      onPositionChange,
    });

    const [rawText, setRawText] = useState(() => list1.join('\n'));
    const [activeTab, setActiveTab] = useState<'list1' | 'list2'>('list1');

    // Sync textarea when backend playback updates List 1
    useEffect(() => {
      const currentParsed = parseCodeLines(rawText);
      const isSame =
        currentParsed.length === list1.length &&
        currentParsed.every((item, idx) => item === list1[idx]);
      if (!isSame) {
        setRawText(list1.join('\n'));
      }
    }, [list1]);

    const handleTextareaChange = (
      event: React.ChangeEvent<HTMLTextAreaElement>,
    ) => {
      const formatted = formatCodeTextareaInput(event.target.value, rawText);
      setRawText(formatted);
      onList1Change(parseCodeLines(formatted));
    };

    const invalidCount = list1.filter(
      (code) => !isValidTwelveDigitCode(code),
    ).length;

    return (
      <div
        ref={ref}
        id="floating-code-list"
        className="glass-card fixed z-[100000] rounded-2xl select-none flex flex-col border border-indigo-400/20"
        style={{
          left: `${pos.x}px`,
          top: `${pos.y}px`,
          width: '320px',
          maxHeight: '460px',
        }}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        {/* Header */}
        <div
          onMouseDown={startDrag}
          className="flex items-center justify-between px-3.5 py-2 cursor-grab active:cursor-grabbing border-b border-white/5"
        >
          <div className="flex items-center gap-2">
            <span className="text-indigo-300 text-xs">📋</span>
            <span className="text-white/90 text-xs font-bold tracking-wide">
              List Mã 12 Số
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-5 h-5 flex items-center justify-center rounded hover:bg-white/10 text-white/40 hover:text-white text-xs"
            aria-label="Đóng List mã"
          >
            ✕
          </button>
        </div>

        {/* Tabs List 1 / List 2 */}
        <div className="grid grid-cols-2 gap-1 px-3 pt-2 pb-1.5 border-b border-white/5">
          <button
            type="button"
            onClick={() => setActiveTab('list1')}
            className={[
              'py-1 rounded-lg text-[11px] font-semibold transition-all',
              activeTab === 'list1'
                ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/30'
                : 'bg-white/5 text-white/50 hover:text-white/80',
            ].join(' ')}
          >
            List 1 · Chờ ({list1.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('list2')}
            className={[
              'py-1 rounded-lg text-[11px] font-semibold transition-all',
              activeTab === 'list2'
                ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-400/30'
                : 'bg-white/5 text-white/50 hover:text-white/80',
            ].join(' ')}
          >
            List 2 · Đã chạy ({list2.length})
          </button>
        </div>

        {activeTab === 'list1' ? (
          <div className="p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between text-[10px] text-white/45">
              <span>Đủ 12 số tự xuống dòng</span>
              {invalidCount > 0 && (
                <span className="text-amber-300">
                  {invalidCount} dòng chưa đủ 12 số
                </span>
              )}
            </div>

            <textarea
              value={rawText}
              disabled={disabled}
              onChange={handleTextareaChange}
              placeholder={'123456789012\n987654321098'}
              rows={7}
              spellCheck={false}
              className="w-full rounded-lg bg-white/[0.04] border border-white/10 focus:border-indigo-400/60 outline-none p-2 text-xs font-mono text-white/90 tracking-wider resize-none step-list disabled:opacity-50"
            />

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onManualPasteNext}
                disabled={disabled || (list1.length === 0 && list2.length === 0)}
                className="flex-1 ctrl-btn py-1.5 px-2 rounded-lg text-[11px] font-semibold bg-indigo-500/20 text-indigo-200 hover:bg-indigo-500/30 disabled:opacity-30 disabled:cursor-not-allowed"
                title="Copy mã đầu List 1, dán Ctrl+V và đẩy sang List 2"
              >
                📋 Copy & Dán mã kế
              </button>
              <button
                type="button"
                onClick={() => {
                  setRawText('');
                  onClearList1();
                }}
                disabled={disabled || list1.length === 0}
                className="ctrl-btn py-1.5 px-2.5 rounded-lg text-[11px] bg-white/5 text-white/50 hover:bg-rose-500/20 hover:text-rose-300 disabled:opacity-30 disabled:cursor-not-allowed"
                title="Xóa toàn bộ List 1"
              >
                Xóa
              </button>
            </div>
          </div>
        ) : (
          <div className="p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between text-[10px] text-white/45">
              <span>Mã đã copy/paste xong</span>
              <span>Sẽ tự đẩy về List 1 khi hết</span>
            </div>

            <div className="step-list h-[156px] overflow-y-auto rounded-lg bg-white/[0.03] border border-white/5 p-2 space-y-1">
              {list2.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[11px] text-white/25">
                  Chưa có mã nào đã chạy
                </div>
              ) : (
                list2.map((code, index) => (
                  <div
                    key={`${code}-${index}`}
                    className="flex items-center justify-between px-2 py-1 rounded bg-white/[0.03] text-xs font-mono text-emerald-300/90"
                  >
                    <span className="text-[10px] text-white/30">
                      #{index + 1}
                    </span>
                    <span>{code}</span>
                  </div>
                ))
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onMoveAllList2ToList1}
                disabled={disabled || list2.length === 0}
                className="flex-1 ctrl-btn py-1.5 px-2 rounded-lg text-[11px] font-semibold bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30 disabled:opacity-30 disabled:cursor-not-allowed"
              >
                ↩ Đẩy hết về List 1
              </button>
              <button
                type="button"
                onClick={onClearList2}
                disabled={disabled || list2.length === 0}
                className="ctrl-btn py-1.5 px-2.5 rounded-lg text-[11px] bg-white/5 text-white/50 hover:bg-rose-500/20 hover:text-rose-300 disabled:opacity-30 disabled:cursor-not-allowed"
              >
                Xóa
              </button>
            </div>
          </div>
        )}

        {/* Footer options */}
        <div className="px-3 py-2 border-t border-white/5 flex flex-col gap-1">
          <label className="flex items-center gap-2 text-[11px] text-white/65 cursor-pointer">
            <input
              type="checkbox"
              checked={repeatAfterCycle}
              disabled={disabled}
              onChange={(event) => onToggleRepeat(event.target.checked)}
              className="accent-indigo-500 rounded"
            />
            <span>Tự lặp lại sau khi đẩy List 2 về List 1</span>
          </label>
          {lastCopiedCode && (
            <div className="text-[10px] text-sky-300/80 font-mono truncate">
              Đã nạp clipboard: {lastCopiedCode}
            </div>
          )}
        </div>
      </div>
    );
  },
);
