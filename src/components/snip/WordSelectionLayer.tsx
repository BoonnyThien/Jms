import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OcrWordBox, SnipRect } from '../../types/macro';
import { isValidTwelveDigitCode, parseCodeLines } from '../../utils/codeFormat';

interface WordSelectionLayerProps {
  snapshotUrl: string | null;
  rect: SnipRect;
  words: OcrWordBox[];
  onCopy: (text: string) => Promise<void>;
  onAppendCodesToList1: (codes: string[]) => void;
  onClose: () => void;
}

export function WordSelectionLayer({
  snapshotUrl,
  rect,
  words,
  onCopy,
  onAppendCodesToList1,
  onClose,
}: WordSelectionLayerProps) {
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [anchorIdx, setAnchorIdx] = useState<number | null>(null);
  const [copiedMsg, setCopiedMsg] = useState<string | null>(null);
  const draggingRef = useRef(false);
  const pointerHandledRef = useRef(false);

  const selectRange = useCallback((a: number, b: number) => {
    const start = Math.min(a, b);
    const end = Math.max(a, b);
    const next: number[] = [];
    for (let i = start; i <= end; i += 1) next.push(i);
    setSelectedIndices(next);
  }, []);

  const selectedText = useMemo(() => {
    if (selectedIndices.length === 0) return '';
    const ordered = [...selectedIndices].sort((a, b) => a - b);
    let out = '';
    let prevLine = -1;
    ordered.forEach((idx) => {
      const w = words[idx];
      if (!w) return;
      if (prevLine === -1) out += w.text;
      else if (w.lineIndex !== prevLine) out += `\n${w.text}`;
      else out += ` ${w.text}`;
      prevLine = w.lineIndex;
    });
    return out;
  }, [selectedIndices, words]);

  const selectedCodes = useMemo(() => parseCodeLines(selectedText), [selectedText]);

  const handleCopySelection = useCallback(async () => {
    if (!selectedText) return;
    await onCopy(selectedText);
    setCopiedMsg(`Đã copy ${selectedIndices.length} từ`);
    window.setTimeout(() => setCopiedMsg(null), 1600);
  }, [selectedText, selectedIndices.length, onCopy]);

  useEffect(() => {
    const onPointerUp = () => {
      draggingRef.current = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c' && selectedText) {
        event.preventDefault();
        void handleCopySelection();
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        if (words.length > 0) selectRange(0, words.length - 1);
      }
    };
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onClose, selectedText, handleCopySelection, words.length, selectRange]);

  const handleWordPointerDown = (idx: number, event: React.PointerEvent) => {
    event.preventDefault();
    event.stopPropagation();
    pointerHandledRef.current = true;
    if (event.shiftKey && anchorIdx !== null) {
      selectRange(anchorIdx, idx);
      return;
    }
    draggingRef.current = true;
    setAnchorIdx(idx);
    setSelectedIndices([idx]);
  };

  const handleWordClick = (idx: number, event: React.MouseEvent) => {
    event.stopPropagation();
    if (pointerHandledRef.current) {
      pointerHandledRef.current = false;
      return;
    }
    setAnchorIdx(idx);
    setSelectedIndices([idx]);
  };

  const handleWordPointerEnter = (idx: number) => {
    if (!draggingRef.current || anchorIdx === null) return;
    selectRange(anchorIdx, idx);
  };

  const vw = window.innerWidth;
  const vh = window.innerHeight;

  return (
    <div
      data-testid="word-selection-layer"
      className="fixed inset-0 z-[100055] select-none"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          setSelectedIndices([]);
          setAnchorIdx(null);
        }
      }}
    >
      {/* Snapshot backing so words align accurately over the frozen screenshot */}
      {snapshotUrl && (
        <img
          src={snapshotUrl}
          alt=""
          draggable={false}
          className="fixed inset-0 w-full h-full object-fill pointer-events-none"
        />
      )}
      <div className="fixed inset-0 bg-[#070a12]/55 pointer-events-none" />

      {/* Bright crop frame */}
      <div
        className="fixed border-2 border-sky-400 shadow-2xl overflow-hidden"
        style={{
          left: `${rect.x}px`,
          top: `${rect.y}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
        }}
      >
        {snapshotUrl && (
          <img
            src={snapshotUrl}
            alt=""
            draggable={false}
            className="absolute max-w-none pointer-events-none"
            style={{
              left: `${-rect.x}px`,
              top: `${-rect.y}px`,
              width: `${vw}px`,
              height: `${vh}px`,
            }}
          />
        )}
      </div>

      {/* Interactive whole-word hitboxes */}
      {words.map((word, idx) => {
        const isSelected = selectedIndices.includes(idx);
        const isCode = isValidTwelveDigitCode(word.text.replace(/\D/g, ''));
        return (
          <button
            key={`${word.lineIndex}-${idx}-${word.x}`}
            type="button"
            data-testid={`ocr-word-${idx}`}
            data-selected={isSelected ? 'true' : 'false'}
            onPointerDown={(event) => handleWordPointerDown(idx, event)}
            onPointerEnter={() => handleWordPointerEnter(idx)}
            onClick={(event) => handleWordClick(idx, event)}
            className={[
              'ocr-word-box fixed p-0 border text-transparent cursor-text transition-colors',
              isSelected
                ? 'ocr-word-box--selected'
                : isCode
                  ? 'border-indigo-400/55 bg-indigo-500/12 hover:bg-indigo-500/28'
                  : 'border-sky-300/25 bg-sky-400/5 hover:bg-sky-400/22',
            ].join(' ')}
            style={{
              left: `${word.x}px`,
              top: `${word.y}px`,
              width: `${Math.max(12, word.width)}px`,
              height: `${Math.max(12, word.height)}px`,
            }}
            title={word.text}
            aria-label={word.text}
          >
            {word.text}
          </button>
        );
      })}

      {/* Floating top control bar */}
      <div className="glass-card glass-card--popover fixed top-3.5 left-1/2 -translate-x-1/2 z-[100060] px-3 py-1.5 rounded-full border border-sky-400/50 shadow-2xl flex items-center gap-2 text-xs text-slate-100">
        <span className="font-bold text-sky-300 whitespace-nowrap">
          🔤 Chọn nguyên từ ({words.length})
        </span>
        <span className="text-[10px] text-slate-300 whitespace-nowrap">
          {copiedMsg || (selectedIndices.length > 0 ? `Đã chọn ${selectedIndices.length} từ` : 'Bấm / kéo chọn từ trên ảnh · Shift+Click mở rộng')}
        </span>
        <button
          type="button"
          data-testid="word-layer-copy"
          disabled={!selectedText}
          onClick={() => void handleCopySelection()}
          className="ctrl-btn px-2 py-0.5 rounded-full text-[10px] font-semibold bg-sky-500/30 text-sky-100 border border-sky-400/45 hover:bg-sky-500/45 disabled:opacity-35"
        >
          📋 Copy
        </button>
        <button
          type="button"
          data-testid="word-layer-push-list1"
          disabled={selectedCodes.length === 0}
          onClick={() => {
            onAppendCodesToList1(selectedCodes);
            setCopiedMsg(`+${selectedCodes.length} mã → List 1`);
          }}
          className="ctrl-btn px-2 py-0.5 rounded-full text-[10px] font-semibold bg-indigo-500/30 text-indigo-100 border border-indigo-400/45 hover:bg-indigo-500/45 disabled:opacity-35 whitespace-nowrap"
        >
          📥 + List 1{selectedCodes.length > 0 ? ` (${selectedCodes.length})` : ''}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="ctrl-btn px-2 py-0.5 rounded-full text-[10px] bg-slate-800/90 text-slate-200 border border-slate-600/45 hover:bg-slate-700"
        >
          Đóng
        </button>
      </div>
    </div>
  );
}
