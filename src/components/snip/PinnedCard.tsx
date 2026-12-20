import React, { forwardRef, useEffect, useMemo, useState } from 'react';
import { useDraggable } from '../../hooks/useDraggable';
import type { PinItem, Point2D } from '../../types/macro';
import { isValidTwelveDigitCode, parseCodeLines } from '../../utils/codeFormat';

interface PinnedCardProps {
  item: PinItem;
  standalone?: boolean;
  onStartNativeDrag?: () => void;
  onToggleAlwaysOnTop: (id: string, next: boolean) => void;
  onCopyText: (text: string) => Promise<void>;
  onCopyImage?: (dataUrl: string) => Promise<void>;
  onAppendCodesToList1: (codes: string[]) => void;
  onClose: (id: string) => void;
  onDraggingChange?: (dragging: boolean) => void;
}

export const PinnedCard = forwardRef<HTMLDivElement, PinnedCardProps>(
  function PinnedCard(
    {
      item,
      standalone = false,
      onStartNativeDrag,
      onToggleAlwaysOnTop,
      onCopyText,
      onCopyImage,
      onAppendCodesToList1,
      onClose,
      onDraggingChange,
    },
    forwardedRef,
  ) {
    const [viewMode, setViewMode] = useState<'image' | 'text'>(
      item.initialView === 'image' && item.imageDataUrl ? 'image' : 'text',
    );
    const [zoom, setZoom] = useState(1);
    const [opacity, setOpacity] = useState(0.98);
    const [alwaysOnTop, setAlwaysOnTop] = useState(item.alwaysOnTop);
    const [badge, setBadge] = useState<string | null>(null);

    const initialPos = useMemo<Point2D>(
      () => ({
        x: Math.max(12, Math.min(window.innerWidth - 280, item.x)),
        y: Math.max(12, Math.min(window.innerHeight - 180, item.y)),
      }),
      [item.x, item.y],
    );

    const { pos, startDrag } = useDraggable({
      initialPos,
      onDraggingChange,
    });

    useEffect(() => {
      if (!standalone) return undefined;
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onClose(item.id);
        }
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [standalone, item.id, onClose]);

    const flash = (msg: string) => {
      setBadge(msg);
      window.setTimeout(() => setBadge(null), 1500);
    };

    const codes = useMemo(() => parseCodeLines(item.text), [item.text]);
    const valid12Count = useMemo(
      () => codes.filter(isValidTwelveDigitCode).length,
      [codes],
    );

    const handleWheel = (event: React.WheelEvent<HTMLDivElement>) => {
      if (viewMode !== 'image') return;
      event.preventDefault();
      event.stopPropagation();
      const delta = event.deltaY < 0 ? 0.1 : -0.1;
      setZoom((prev) => Math.max(0.25, Math.min(4, Number((prev + delta).toFixed(2)))));
    };

    const containerStyle: React.CSSProperties = standalone
      ? { opacity, width: '100vw', height: '100vh' }
      : {
          left: `${pos.x}px`,
          top: `${pos.y}px`,
          width: `${Math.max(250, Math.min(460, Math.round(item.width * zoom)))}px`,
          opacity,
        };

    return (
      <div
        ref={forwardedRef}
        data-testid={`pinned-card-${item.id}`}
        data-pin-card="true"
        className={[
          'glass-card glass-card--popover flex flex-col rounded-xl border border-purple-400/50 shadow-2xl overflow-hidden select-none',
          standalone ? 'h-screen w-screen' : 'fixed z-[100044] resize overflow-auto',
        ].join(' ')}
        style={containerStyle}
        onMouseDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        {/* Header / Drag region */}
        <div
          onMouseDown={(event) => {
            if ((event.target as HTMLElement).closest('button,input')) return;
            if (standalone && onStartNativeDrag) {
              onStartNativeDrag();
            } else if (!standalone) {
              startDrag(event);
            }
          }}
          className="px-2.5 py-1.5 border-b border-slate-700/50 flex items-center justify-between gap-1.5 cursor-grab active:cursor-grabbing flex-shrink-0"
        >
          <div className="flex items-center gap-1 min-w-0">
            <span className="text-purple-300 text-xs">📌</span>
            <span className="text-[11px] font-bold text-slate-100 truncate">
              Pin {viewMode === 'image' ? `(${Math.round(zoom * 100)}%)` : 'Text'}
            </span>
            {badge && (
              <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 whitespace-nowrap">
                {badge}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            {item.imageDataUrl && (
              <button
                type="button"
                data-testid={`pin-toggle-view-${item.id}`}
                onClick={() => setViewMode(viewMode === 'image' ? 'text' : 'image')}
                className="ctrl-btn px-1.5 py-0.5 rounded text-[9px] bg-slate-800/90 text-slate-200 border border-slate-600/40 hover:bg-slate-700"
                title="Chuyển xem Ảnh / Văn bản OCR"
              >
                {viewMode === 'image' ? 'Text' : 'Ảnh'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                const next = !alwaysOnTop;
                setAlwaysOnTop(next);
                onToggleAlwaysOnTop(item.id, next);
              }}
              className={[
                'ctrl-btn w-5 h-5 rounded text-[10px] border flex items-center justify-center',
                alwaysOnTop
                  ? 'bg-purple-500/35 text-purple-100 border-purple-400/60'
                  : 'bg-slate-800/90 text-slate-400 border-slate-600/40',
              ].join(' ')}
              title={alwaysOnTop ? 'Đang giữ luôn trên cùng' : 'Đã tắt luôn trên cùng'}
            >
              ⇪
            </button>
            <button
              type="button"
              data-testid={`pin-close-${item.id}`}
              onClick={() => onClose(item.id)}
              className="ctrl-btn w-5 h-5 rounded text-[10px] text-slate-400 hover:bg-rose-500/25 hover:text-rose-200 flex items-center justify-center"
              title="Đóng Pin (Esc)"
              aria-label="Đóng cửa sổ ghim"
            >
              ✕
            </button>
          </div>
        </div>

        {/* Content body */}
        {viewMode === 'image' && item.imageDataUrl ? (
          <div
            onWheel={handleWheel}
            className="flex-1 min-h-[100px] bg-[#0b0e18] flex items-center justify-center overflow-auto p-1"
            title="Lăn chuột để phóng to / thu nhỏ"
          >
            <img
              src={item.imageDataUrl}
              alt="Pinned snip"
              draggable={false}
              className="max-w-full object-contain rounded"
              style={standalone ? { transform: `scale(${zoom})`, transformOrigin: 'center' } : undefined}
            />
          </div>
        ) : (
          <div className="flex-1 min-h-[96px] p-2 bg-[#111423] overflow-auto">
            <pre className="text-[11px] font-mono text-slate-100 whitespace-pre-wrap break-words select-text m-0">
              {item.text || '(Chưa có văn bản OCR — bấm "Ảnh" để xem vùng ghim)'}
            </pre>
          </div>
        )}

        {/* Footer controls */}
        <div className="px-2 py-1.5 border-t border-slate-700/45 flex items-center justify-between gap-1.5 flex-shrink-0">
          <div className="flex items-center gap-1">
            <span className="text-[9px] text-slate-400">Mờ</span>
            <input
              type="range"
              min={0.25}
              max={1}
              step={0.05}
              value={opacity}
              onChange={(e) => setOpacity(Number(e.target.value))}
              className="w-14 accent-purple-400 cursor-pointer"
              aria-label="Độ mờ cửa sổ ghim"
            />
          </div>
          <div className="flex items-center gap-1">
            {viewMode === 'image' && item.imageDataUrl && onCopyImage && (
              <button
                type="button"
                onClick={async () => {
                  await onCopyImage(item.imageDataUrl as string);
                  flash('Đã copy ảnh');
                }}
                className="ctrl-btn px-1.5 py-0.5 rounded text-[9px] font-semibold bg-slate-800/90 text-slate-100 border border-slate-600/45 hover:bg-slate-700"
              >
                📷 Copy
              </button>
            )}
            {item.text && (
              <button
                type="button"
                onClick={async () => {
                  await onCopyText(item.text);
                  flash('Đã copy chữ');
                }}
                className="ctrl-btn px-1.5 py-0.5 rounded text-[9px] font-semibold bg-sky-500/25 text-sky-100 border border-sky-400/40 hover:bg-sky-500/35"
              >
                📋 Copy
              </button>
            )}
            {codes.length > 0 && (
              <button
                type="button"
                data-testid={`pin-push-list1-${item.id}`}
                onClick={() => {
                  onAppendCodesToList1(codes);
                  flash(`+${codes.length} mã`);
                }}
                className="ctrl-btn px-1.5 py-0.5 rounded text-[9px] font-semibold bg-indigo-500/25 text-indigo-100 border border-indigo-400/40 hover:bg-indigo-500/40 whitespace-nowrap"
                title={`Đẩy ${valid12Count > 0 ? valid12Count + ' mã 12 số' : codes.length + ' dòng số'} vào List 1`}
              >
                📥 + List 1
              </button>
            )}
          </div>
        </div>
      </div>
    );
  },
);
