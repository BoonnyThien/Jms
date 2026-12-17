import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { useFloatingSnap } from '../hooks/useFloatingSnap';
import type { Point2D, SnapGuideLines, UiSizeMode } from '../types/macro';
import {
  formatCodeTextareaInput,
  isValidTwelveDigitCode,
  parseCodeLines,
} from '../utils/codeFormat';

interface FloatingCodeListProps {
  pos: Point2D;
  peerRefs?: React.RefObject<HTMLDivElement | null>[];
  snapEnabled: boolean;
  uiSize: UiSizeMode;
  ghostMode: boolean;
  list1: string[];
  list2: string[];
  initialBatch: string[];
  repeatAfterCycle: boolean;
  lastCopiedCode: string | null;
  disabled: boolean;
  onPositionChange: (pos: Point2D) => void;
  onDraggingChange: (dragging: boolean) => void;
  onSnapGuidesChange?: (guides: SnapGuideLines | null) => void;
  onList1Change: (codes: string[]) => void;
  onStepBackOne: () => void;
  onResetFromSelected: (selectedIndex: number) => void;
  onResetFullBatch: () => void;
  onClearList1: () => void;
  onManualPasteNext: () => void;
  onToggleRepeat: (repeat: boolean) => void;
  onClose: () => void;
}

export const FloatingCodeList = forwardRef<HTMLDivElement, FloatingCodeListProps>(
  function FloatingCodeList(
    {
      pos: initialPos,
      peerRefs = [],
      snapEnabled,
      uiSize,
      ghostMode,
      list1,
      list2,
      initialBatch,
      repeatAfterCycle,
      lastCopiedCode,
      disabled,
      onPositionChange,
      onDraggingChange,
      onSnapGuidesChange,
      onList1Change,
      onStepBackOne,
      onResetFromSelected,
      onResetFullBatch,
      onClearList1,
      onManualPasteNext,
      onToggleRepeat,
      onClose,
    },
    forwardedRef,
  ) {
    const localRef = useRef<HTMLDivElement>(null);
    useImperativeHandle(forwardedRef, () => localRef.current as HTMLDivElement);

    const { pos, isDragging, startDrag } = useFloatingSnap({
      initialPos,
      selfRef: localRef,
      peerRefs,
      snapEnabled,
      onDraggingChange,
      onPositionChange,
      onSnapGuidesChange,
    });

    const [rawText, setRawText] = useState(() => list1.join('\n'));
    const [activeTab, setActiveTab] = useState<'list1' | 'list2'>('list1');
    const [selectedList2Index, setSelectedList2Index] = useState<number | null>(
      null,
    );

    const isMinimal = uiSize === 'minimal';

    // Sync textarea when backend playback or recovery actions update List 1
    useEffect(() => {
      const currentParsed = parseCodeLines(rawText);
      const isSame =
        currentParsed.length === list1.length &&
        currentParsed.every((item, idx) => item === list1[idx]);
      if (!isSame) {
        setRawText(list1.join('\n'));
      }
    }, [list1]);

    useEffect(() => {
      if (
        selectedList2Index !== null &&
        selectedList2Index >= list2.length
      ) {
        setSelectedList2Index(list2.length > 0 ? list2.length - 1 : null);
      }
    }, [list2.length, selectedList2Index]);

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

    const totalBatchCount =
      initialBatch.length > 0
        ? initialBatch.length
        : list1.length + list2.length;

    return (
      <div
        ref={localRef}
        id="floating-code-list"
        className={[
          'glass-card fixed z-[100000] rounded-2xl select-none flex flex-col border border-indigo-400/25',
          isMinimal ? 'ui-minimal' : '',
          isDragging ? 'glass-card--dragging' : '',
          ghostMode ? 'glass-card--ghost' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={{
          left: `${pos.x}px`,
          top: `${pos.y}px`,
          width: isMinimal ? '268px' : '348px',
          maxHeight: isMinimal ? '385px' : '500px',
        }}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        {/* Header */}
        <div
          onMouseDown={(event) => {
            if (ghostMode) return;
            if ((event.target as HTMLElement).closest('button')) return;
            startDrag(event);
          }}
          className={[
            'flex items-center justify-between border-b border-slate-700/40',
            isMinimal ? 'px-2.5 py-1.5' : 'px-3.5 py-2',
            ghostMode ? 'cursor-default' : 'cursor-grab active:cursor-grabbing',
          ].join(' ')}
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-indigo-300 text-xs">📋</span>
            <span
              className={[
                'text-slate-100 font-bold tracking-wide truncate',
                isMinimal ? 'text-[11px]' : 'text-xs',
              ].join(' ')}
            >
              List Mã 12 Số
            </span>
            {totalBatchCount > 0 && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 font-mono flex-shrink-0">
                Lô: {totalBatchCount}
              </span>
            )}
            {ghostMode && (
              <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-sky-500/25 text-sky-200 border border-sky-400/40 flex-shrink-0">
                👻 Xuyên
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ctrl-btn w-5 h-5 flex items-center justify-center rounded hover:bg-slate-700/70 text-slate-400 hover:text-white text-xs"
            aria-label="Đóng List mã"
          >
            ✕
          </button>
        </div>

        {/* Tabs List 1 / List 2 */}
        <div
          className={[
            'grid grid-cols-2 gap-1 border-b border-slate-700/40',
            isMinimal ? 'px-2 pt-1.5 pb-1' : 'px-3 pt-2 pb-1.5',
          ].join(' ')}
        >
          <button
            type="button"
            onClick={() => setActiveTab('list1')}
            className={[
              'ctrl-btn rounded-lg font-semibold',
              isMinimal ? 'py-0.5 text-[10px]' : 'py-1 text-[11px]',
              activeTab === 'list1'
                ? 'bg-indigo-500/30 text-indigo-100 border border-indigo-400/45'
                : 'bg-slate-800/75 text-slate-300 hover:text-white',
            ].join(' ')}
          >
            List 1 · Chờ ({list1.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('list2')}
            className={[
              'ctrl-btn rounded-lg font-semibold',
              isMinimal ? 'py-0.5 text-[10px]' : 'py-1 text-[11px]',
              activeTab === 'list2'
                ? 'bg-emerald-500/25 text-emerald-100 border border-emerald-400/45'
                : 'bg-slate-800/75 text-slate-300 hover:text-white',
            ].join(' ')}
          >
            List 2 · Đã chạy ({list2.length})
          </button>
        </div>

        {activeTab === 'list1' ? (
          <div className={isMinimal ? 'p-2 flex flex-col gap-1.5' : 'p-3 flex flex-col gap-2'}>
            <div className="flex items-center justify-between text-[10px] text-slate-300">
              <span>Đủ 12 số tự xuống dòng</span>
              {invalidCount > 0 && (
                <span className="text-amber-300 font-medium">
                  {invalidCount} dòng chưa đủ
                </span>
              )}
            </div>

            <textarea
              value={rawText}
              disabled={disabled}
              onChange={handleTextareaChange}
              placeholder={'123456789012\n987654321098'}
              rows={isMinimal ? 4 : 7}
              spellCheck={false}
              className="w-full rounded-lg bg-[#141727] border border-slate-600/40 focus:border-indigo-400 outline-none p-2 text-xs font-mono text-slate-100 placeholder:text-slate-500 tracking-wider resize-none step-list disabled:opacity-50"
            />

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onManualPasteNext}
                disabled={disabled || (list1.length === 0 && list2.length === 0)}
                className={[
                  'flex-1 ctrl-btn px-2 rounded-lg font-semibold bg-indigo-500/25 text-indigo-100 border border-indigo-400/35 hover:bg-indigo-500/35 disabled:opacity-35 disabled:cursor-not-allowed',
                  isMinimal ? 'py-1 text-[10px]' : 'py-1.5 text-[11px]',
                ].join(' ')}
                title="Copy mã đầu List 1, dán theo chế độ an toàn và đẩy sang List 2"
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
                className={[
                  'ctrl-btn px-2.5 rounded-lg bg-slate-800/80 text-slate-300 hover:bg-rose-500/25 hover:text-rose-200 disabled:opacity-35 disabled:cursor-not-allowed',
                  isMinimal ? 'py-1 text-[10px]' : 'py-1.5 text-[11px]',
                ].join(' ')}
                title="Xóa toàn bộ List 1"
              >
                Xóa
              </button>
            </div>
          </div>
        ) : (
          <div className={isMinimal ? 'p-2 flex flex-col gap-1.5' : 'p-3 flex flex-col gap-2'}>
            <div className="flex items-center justify-between text-[10px] text-slate-300">
              <span>Bấm chọn 1 mã để đặt lại từ mốc lỗi</span>
              {selectedList2Index !== null && (
                <span className="text-amber-300 font-mono font-semibold">
                  #{selectedList2Index + 1}/{list2.length}
                </span>
              )}
            </div>

            <div
              className={[
                'step-list overflow-y-auto rounded-lg bg-[#111423] border border-slate-700/45 p-1.5 space-y-1',
                isMinimal ? 'h-[112px]' : 'h-[160px]',
              ].join(' ')}
            >
              {list2.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[11px] text-slate-400">
                  Chưa có mã nào đã chạy
                </div>
              ) : (
                list2.map((code, index) => {
                  const isSelected = selectedList2Index === index;
                  return (
                    <button
                      key={`${code}-${index}`}
                      type="button"
                      disabled={disabled}
                      onClick={() =>
                        setSelectedList2Index(isSelected ? null : index)
                      }
                      className={[
                        'step-row w-full flex items-center justify-between px-2 py-1 rounded text-xs font-mono',
                        isSelected
                          ? 'bg-amber-500/25 text-amber-100 border border-amber-400/60'
                          : 'bg-[#171b2e] text-emerald-200 hover:bg-[#1e243d] border border-transparent',
                        disabled ? 'cursor-not-allowed opacity-60' : 'cursor-pointer',
                      ].join(' ')}
                    >
                      <span className="text-[10px] text-slate-400">
                        #{index + 1}
                      </span>
                      <span>{code}</span>
                    </button>
                  );
                })
              )}
            </div>

            {/* 3 Recovery Operations */}
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={onStepBackOne}
                disabled={disabled || list2.length === 0}
                className={[
                  'ctrl-btn px-2 rounded-lg font-semibold bg-amber-500/25 text-amber-100 border border-amber-400/35 hover:bg-amber-500/35 disabled:opacity-35 disabled:cursor-not-allowed',
                  isMinimal ? 'py-1 text-[10px]' : 'py-1.5 text-[11px]',
                ].join(' ')}
                title="Đưa mã vừa chạy cuối cùng ở List 2 quay lại đầu List 1"
              >
                ↩ Lùi 1 mã
              </button>
              <button
                type="button"
                onClick={() => {
                  if (selectedList2Index !== null) {
                    onResetFromSelected(selectedList2Index);
                    setSelectedList2Index(null);
                  }
                }}
                disabled={disabled || selectedList2Index === null}
                className={[
                  'ctrl-btn px-2 rounded-lg font-semibold bg-sky-500/25 text-sky-100 border border-sky-400/35 hover:bg-sky-500/35 disabled:opacity-35 disabled:cursor-not-allowed',
                  isMinimal ? 'py-1 text-[10px]' : 'py-1.5 text-[11px]',
                ].join(' ')}
                title="Đẩy từ mã đã chọn về cuối List 2 quay lại đầu List 1, giữ nguyên các mã xong trước đó"
              >
                ⟲ Từ mã chọn
                {selectedList2Index !== null ? ` (#${selectedList2Index + 1})` : ''}
              </button>
            </div>
            <button
              type="button"
              onClick={() => {
                setSelectedList2Index(null);
                onResetFullBatch();
              }}
              disabled={
                disabled ||
                (list1.length === 0 &&
                  list2.length === 0 &&
                  initialBatch.length === 0)
              }
              className={[
                'w-full ctrl-btn px-2 rounded-lg font-semibold bg-emerald-500/25 text-emerald-100 border border-emerald-400/35 hover:bg-emerald-500/35 disabled:opacity-35 disabled:cursor-not-allowed',
                isMinimal ? 'py-1 text-[10px]' : 'py-1.5 text-[11px]',
              ].join(' ')}
              title="Khôi phục toàn bộ lô gốc về List 1 và xóa sạch List 2"
            >
              ⟳ Reset toàn bộ lô ({totalBatchCount})
            </button>
          </div>
        )}

        {/* Footer options */}
        <div
          className={[
            'border-t border-slate-700/40 flex flex-col gap-1',
            isMinimal ? 'px-2 py-1.5' : 'px-3 py-2',
          ].join(' ')}
        >
          <label
            className={[
              'flex items-center gap-2 text-slate-200 cursor-pointer',
              isMinimal ? 'text-[10px]' : 'text-[11px]',
            ].join(' ')}
          >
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
            <div className="text-[10px] text-sky-300 font-mono truncate">
              Đã xử lý gần nhất: {lastCopiedCode}
            </div>
          )}
        </div>
      </div>
    );
  },
);
