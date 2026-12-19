import React, { forwardRef, useEffect, useMemo, useRef, useState } from 'react';
import { useDraggable } from '../hooks/useDraggable';
import type { Point2D, SnipRect } from '../types/macro';
import { isValidTwelveDigitCode, parseCodeLines } from '../utils/codeFormat';

interface TextSnipOverlayProps {
  phase: 'selecting' | 'capturing';
  capturingRect: SnipRect | null;
  hotkeyLabel: string;
  onRegionSelected: (rect: SnipRect) => void;
  onCancel: () => void;
}

export function TextSnipOverlay({
  phase,
  capturingRect,
  hotkeyLabel,
  onRegionSelected,
  onCancel,
}: TextSnipOverlayProps) {
  const [cursor, setCursor] = useState<Point2D | null>(null);
  const [dragStart, setDragStart] = useState<Point2D | null>(null);
  const [dragCurrent, setDragCurrent] = useState<Point2D | null>(null);
  const [tooSmallHint, setTooSmallHint] = useState(false);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [onCancel]);

  const selectionRect: SnipRect | null = useMemo(() => {
    if (!dragStart || !dragCurrent) return null;
    const x = Math.min(dragStart.x, dragCurrent.x);
    const y = Math.min(dragStart.y, dragCurrent.y);
    const width = Math.abs(dragCurrent.x - dragStart.x);
    const height = Math.abs(dragCurrent.y - dragStart.y);
    return { x, y, width, height };
  }, [dragStart, dragCurrent]);

  if (phase === 'capturing') {
    const placeAtBottom =
      capturingRect !== null &&
      capturingRect.y < Math.max(120, window.innerHeight * 0.45);
    return (
      <div
        className="fixed inset-0 z-[100050] pointer-events-none"
        aria-live="polite"
      >
        <div
          className={[
            'fixed left-1/2 -translate-x-1/2 px-4 py-2 rounded-full bg-[#0c0e18]/95 border border-sky-400/50 text-sky-100 text-xs font-semibold shadow-2xl flex items-center gap-2',
            placeAtBottom ? 'bottom-5' : 'top-4',
          ].join(' ')}
        >
          <span className="inline-block w-2.5 h-2.5 rounded-full bg-sky-400 animate-ping" />
          <span>⏳ Đang cắt & nhận diện chữ (OCR)...</span>
        </div>
      </div>
    );
  }

  const handleMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (event.button === 2) {
      onCancel();
      return;
    }
    if (event.button !== 0) return;
    setTooSmallHint(false);
    const pt = { x: event.clientX, y: event.clientY };
    setDragStart(pt);
    setDragCurrent(pt);
    setCursor(pt);
  };

  const handleMouseMove = (event: React.MouseEvent<HTMLDivElement>) => {
    const pt = { x: event.clientX, y: event.clientY };
    setCursor(pt);
    if (dragStart) {
      setDragCurrent(pt);
    }
  };

  const handleMouseUp = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (!dragStart) return;

    const endPt = { x: event.clientX, y: event.clientY };
    const x = Math.min(dragStart.x, endPt.x);
    const y = Math.min(dragStart.y, endPt.y);
    const width = Math.abs(endPt.x - dragStart.x);
    const height = Math.abs(endPt.y - dragStart.y);

    setDragStart(null);
    setDragCurrent(null);

    if (width < 8 || height < 8) {
      setTooSmallHint(true);
      return;
    }

    onRegionSelected({ x, y, width, height });
  };

  const handleContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  };

  const hideTopHint =
    selectionRect !== null && selectionRect.y < 68;

  const badgeTop =
    selectionRect && selectionRect.y > 32
      ? selectionRect.y - 28
      : selectionRect
        ? selectionRect.y + selectionRect.height + 8
        : 0;

  return (
    <div
      className="snip-overlay fixed inset-0 z-[100050] select-none"
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onContextMenu={handleContextMenu}
    >
      {/* Dimmed backdrop leaving the dragged selection 100% clear */}
      {selectionRect ? (
        <>
          <div
            className="snip-mask"
            style={{ top: 0, left: 0, right: 0, height: `${selectionRect.y}px` }}
          />
          <div
            className="snip-mask"
            style={{
              top: `${selectionRect.y + selectionRect.height}px`,
              left: 0,
              right: 0,
              bottom: 0,
            }}
          />
          <div
            className="snip-mask"
            style={{
              top: `${selectionRect.y}px`,
              left: 0,
              width: `${selectionRect.x}px`,
              height: `${selectionRect.height}px`,
            }}
          />
          <div
            className="snip-mask"
            style={{
              top: `${selectionRect.y}px`,
              left: `${selectionRect.x + selectionRect.width}px`,
              right: 0,
              height: `${selectionRect.height}px`,
            }}
          />
        </>
      ) : (
        <div className="fixed inset-0 bg-[#080b14]/25 pointer-events-none" />
      )}

      {/* Subtle crosshair guides before dragging */}
      {!selectionRect && cursor && (
        <>
          <div
            className="fixed top-0 bottom-0 w-px pointer-events-none border-l border-dashed border-sky-300/45"
            style={{ left: `${cursor.x}px` }}
          />
          <div
            className="fixed left-0 right-0 h-px pointer-events-none border-t border-dashed border-sky-300/45"
            style={{ top: `${cursor.y}px` }}
          />
        </>
      )}

      {/* Active Feishu-style selection frame */}
      {selectionRect && (
        <>
          <div
            className="snip-selection-box"
            style={{
              left: `${selectionRect.x}px`,
              top: `${selectionRect.y}px`,
              width: `${selectionRect.width}px`,
              height: `${selectionRect.height}px`,
            }}
          >
            <span className="snip-corner snip-corner--tl" />
            <span className="snip-corner snip-corner--tr" />
            <span className="snip-corner snip-corner--bl" />
            <span className="snip-corner snip-corner--br" />
          </div>
          <div
            className="fixed z-[100055] pointer-events-none px-2 py-0.5 rounded bg-[#0c0e18]/92 border border-sky-400/50 text-[11px] font-mono text-sky-100 shadow-lg"
            style={{
              left: `${Math.min(
                Math.max(8, selectionRect.x),
                Math.max(8, window.innerWidth - 150),
              )}px`,
              top: `${Math.min(
                Math.max(8, badgeTop),
                Math.max(8, window.innerHeight - 32),
              )}px`,
            }}
          >
            {Math.round(selectionRect.width)} × {Math.round(selectionRect.height)} px
          </div>
        </>
      )}

      {/* Top instruction pill */}
      {!hideTopHint && (
        <div className="fixed top-3.5 left-1/2 -translate-x-1/2 z-[100056] pointer-events-none px-4 py-2 rounded-full bg-[#0c0e18]/94 border border-sky-400/50 shadow-2xl flex items-center gap-2 text-xs text-slate-100">
          <span className="text-sky-300 font-bold">✂ Cắt Text</span>
          <span className="text-slate-300">
            {tooSmallHint
              ? 'Vùng chọn hơi nhỏ — hãy kéo khung rộng hơn một chút'
              : 'Kéo chọn vùng chứa chữ cần trích xuất'}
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
    </div>
  );
}

interface TextSnipResultCardProps {
  initialText: string;
  language: string;
  availableLanguages: string[];
  selectedLanguage: string;
  isRescanning?: boolean;
  anchor: Point2D;
  autoCopied: boolean;
  onCopy: (text: string) => Promise<void>;
  onChangeLanguage: (language: string) => void;
  onAppendCodesToList1: (codes: string[]) => void;
  onSnipAgain: () => void;
  onDraggingChange: (dragging: boolean) => void;
  onClose: () => void;
}

export const TextSnipResultCard = forwardRef<HTMLDivElement, TextSnipResultCardProps>(
  function TextSnipResultCard(
    {
      initialText,
      language,
      availableLanguages,
      selectedLanguage,
      isRescanning = false,
      anchor,
      autoCopied,
      onCopy,
      onChangeLanguage,
      onAppendCodesToList1,
      onSnipAgain,
      onDraggingChange,
      onClose,
    },
    forwardedRef,
  ) {
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const [text, setText] = useState(initialText);
    const [copiedBadge, setCopiedBadge] = useState<string | null>(
      autoCopied && initialText.trim() ? 'Đã tự động copy' : null,
    );
    const [addedBadge, setAddedBadge] = useState<string | null>(null);

    const clampedInitialPos = useMemo<Point2D>(() => {
      const cardWidth = 376;
      const cardHeight = 270;
      const maxX = Math.max(12, window.innerWidth - cardWidth - 12);
      const maxY = Math.max(12, window.innerHeight - cardHeight - 12);
      return {
        x: Math.min(Math.max(12, anchor.x), maxX),
        y: Math.min(Math.max(12, anchor.y), maxY),
      };
    }, [anchor.x, anchor.y]);

    const { pos, startDrag } = useDraggable({
      initialPos: clampedInitialPos,
      onDraggingChange,
    });

    useEffect(() => {
      setText(initialText);
      setCopiedBadge(autoCopied && initialText.trim() ? 'Đã tự động copy' : null);
      setAddedBadge(null);
    }, [initialText, autoCopied]);

    useEffect(() => {
      const handleKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);

    const extractedCodes = useMemo(() => parseCodeLines(text), [text]);
    const valid12Count = useMemo(
      () => extractedCodes.filter(isValidTwelveDigitCode).length,
      [extractedCodes],
    );

    const handleCopyClick = async () => {
      const el = textareaRef.current;
      let toCopy = text;
      if (el && el.selectionStart !== el.selectionEnd) {
        toCopy = text.slice(el.selectionStart, el.selectionEnd);
      }
      if (!toCopy) return;
      await onCopy(toCopy);
      setCopiedBadge(
        toCopy.length < text.length ? 'Đã copy đoạn chọn' : 'Đã copy toàn bộ',
      );
    };

    const handlePushList1 = () => {
      if (extractedCodes.length === 0) return;
      onAppendCodesToList1(extractedCodes);
      setAddedBadge(`+${extractedCodes.length} mã vào List 1`);
    };

    return (
      <div
        ref={forwardedRef}
        id="text-snip-result-card"
        className="glass-card glass-card--popover fixed z-[100045] w-[376px] rounded-2xl border border-sky-400/45 flex flex-col overflow-hidden"
        style={{
          left: `${pos.x}px`,
          top: `${pos.y}px`,
        }}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        {/* Draggable header */}
        <div
          onMouseDown={(event) => {
            if ((event.target as HTMLElement).closest('button')) return;
            startDrag(event);
          }}
          className="px-3.5 py-2 border-b border-slate-700/50 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing select-none"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-sky-300 text-xs">✂</span>
            <span className="text-xs font-bold text-slate-100 truncate">
              Kết quả Cắt Text
            </span>
            {availableLanguages.length > 1 ? (
              <select
                value={selectedLanguage}
                disabled={isRescanning}
                onMouseDown={(event) => event.stopPropagation()}
                onChange={(event) => onChangeLanguage(event.target.value)}
                className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800/95 text-sky-100 border border-slate-600/50 font-mono outline-none cursor-pointer"
                title="Đổi ngôn ngữ OCR và quét lại vùng vừa chọn"
              >
                <option value="auto">Auto ({language || 'OCR'})</option>
                {availableLanguages.map((lang) => (
                  <option key={lang} value={lang}>
                    {lang}
                  </option>
                ))}
              </select>
            ) : (
              language && (
                <span
                  className="text-[9px] px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300 border border-slate-600/40 font-mono"
                  title="Cài thêm ngôn ngữ trong Windows Settings để nhận diện thêm Tiếng Việt có dấu / Tiếng Trung"
                >
                  {language}
                </span>
              )
            )}
            {copiedBadge && (
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 whitespace-nowrap">
                ✓ {copiedBadge}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="ctrl-btn w-5 h-5 flex items-center justify-center rounded hover:bg-slate-700/70 text-slate-400 hover:text-white text-xs"
            title="Đóng (Esc)"
            aria-label="Đóng kết quả cắt text"
          >
            ✕
          </button>
        </div>

        {/* Editable recognized text body */}
        <div className="p-3 flex flex-col gap-2">
          {text.trim().length === 0 ? (
            <div className="rounded-lg bg-amber-500/12 border border-amber-400/35 px-3 py-3 text-[11px] text-amber-100 leading-relaxed">
              Không tìm thấy chữ nào trong vùng vừa cắt. Hãy thử kéo khung rộng hơn một chút hoặc đảm bảo vùng chữ đủ tương phản.
            </div>
          ) : (
            <textarea
              ref={textareaRef}
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={6}
              spellCheck={false}
              className="w-full rounded-lg bg-[#141727] border border-slate-600/45 focus:border-sky-400 outline-none p-2.5 text-xs font-mono text-slate-100 leading-relaxed resize-y select-text step-list"
              placeholder="Nội dung nhận diện..."
            />
          )}

          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>
              {text.length} ký tự · {text ? text.split(/\r?\n/).length : 0} dòng
            </span>
            {addedBadge ? (
              <span className="text-emerald-300 font-semibold">{addedBadge}</span>
            ) : valid12Count > 0 ? (
              <span className="text-indigo-300 font-medium">
                Phát hiện {valid12Count} mã 12 số
              </span>
            ) : (
              <span>Bôi đen 1 đoạn để copy riêng</span>
            )}
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              disabled={!text}
              onClick={() => void handleCopyClick()}
              className="flex-1 ctrl-btn px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-sky-500/25 text-sky-100 border border-sky-400/40 hover:bg-sky-500/35 disabled:opacity-35 disabled:cursor-not-allowed"
              title="Copy toàn bộ hoặc đoạn đang bôi đen vào clipboard"
            >
              📋 Copy
            </button>
            <button
              type="button"
              disabled={extractedCodes.length === 0}
              onClick={handlePushList1}
              className="ctrl-btn px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-indigo-500/25 text-indigo-100 border border-indigo-400/40 hover:bg-indigo-500/35 disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap"
              title="Tách các chuỗi số (12 số/dòng) và nối thẳng vào cuối List 1"
            >
              📥 + List 1{extractedCodes.length > 0 ? ` (${extractedCodes.length})` : ''}
            </button>
            <button
              type="button"
              onClick={onSnipAgain}
              className="ctrl-btn px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-800/90 text-slate-100 border border-slate-600/45 hover:bg-slate-700 whitespace-nowrap"
              title="Cắt vùng màn hình khác ngay"
            >
              ✂ Cắt lại
            </button>
          </div>
        </div>
      </div>
    );
  },
);
