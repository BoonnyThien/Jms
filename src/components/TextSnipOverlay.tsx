import React, {
  Suspense,
  forwardRef,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useDraggable } from '../hooks/useDraggable';
import type {
  AnnotationItem,
  OcrEngineStatus,
  OcrProgressEvent,
  OcrWordBox,
  Point2D,
  SnipPhase,
  SnipRect,
} from '../types/macro';
import { isValidTwelveDigitCode, parseCodeLines } from '../utils/codeFormat';
import {
  compositeAnnotatedCrop,
  expandToWholeWord,
} from '../utils/snipComposite';
import { OcrProgressBanner } from './snip/OcrProgressBanner';
import { SelectionBox } from './snip/SelectionBox';
import { SpotlightMask, type SpotlightMaskHandle } from './snip/SpotlightMask';
import { WordSelectionLayer } from './snip/WordSelectionLayer';

// Lazy-loaded only when the user actually clicks "Chú thích"
const LazyAnnotationCanvas = lazy(() => import('./snip/AnnotationCanvas'));

interface TextSnipOverlayProps {
  phase: Exclude<SnipPhase, 'idle'>;
  snapshotUrl: string | null;
  capturingRect: SnipRect | null;
  progress: OcrProgressEvent | null;
  hotkeyLabel: string;
  onPhaseChange: (phase: Exclude<SnipPhase, 'idle'>) => void;
  onRegionOcr: (rect: SnipRect) => void;
  onCopyImage: (width: number, height: number, rgba: Uint8Array) => Promise<void>;
  onPinImage: (payload: {
    imageDataUrl: string | null;
    pngBytes: Uint8Array;
    width: number;
    height: number;
    x: number;
    y: number;
  }) => Promise<void>;
  onCancel: () => void;
}

export function TextSnipOverlay({
  phase,
  snapshotUrl,
  capturingRect,
  progress,
  hotkeyLabel,
  onPhaseChange,
  onRegionOcr,
  onCopyImage,
  onPinImage,
  onCancel,
}: TextSnipOverlayProps) {
  const spotlightRef = useRef<SpotlightMaskHandle>(null);
  const draftBoxRef = useRef<HTMLDivElement>(null);
  const draftBadgeRef = useRef<HTMLDivElement>(null);
  const dragStartRef = useRef<Point2D | null>(null);
  const latestPointerRef = useRef<Point2D | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const lastDraftBadgeRef = useRef<string>('');
  const [activeRect, setActiveRect] = useState<SnipRect | null>(capturingRect);
  const [tooSmallHint, setTooSmallHint] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Lazy annotation vector history (zero canvas mounted until phase === 'annotating')
  const [annotations, setAnnotations] = useState<AnnotationItem[]>([]);
  const [redoStack, setRedoStack] = useState<AnnotationItem[]>([]);

  useEffect(() => {
    if (capturingRect && phase === 'capturing') {
      setActiveRect(capturingRect);
    }
  }, [capturingRect, phase]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 1600);
  }, []);

  const handleChangeAnnotations = useCallback((next: AnnotationItem[]) => {
    setAnnotations(next);
    setRedoStack([]);
  }, []);

  const handleUndo = useCallback(() => {
    setAnnotations((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [last, ...r]);
      return prev.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const [first, ...rest] = prev;
      setAnnotations((a) => [...a, first]);
      return rest;
    });
  }, []);

  const hideDraftDom = useCallback(() => {
    if (draftBoxRef.current) {
      draftBoxRef.current.style.opacity = '0';
    }
    if (draftBadgeRef.current) {
      draftBadgeRef.current.style.opacity = '0';
    }
  }, []);

  const cancelPendingRaf = useCallback(() => {
    if (rafIdRef.current !== null) {
      window.cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelPendingRaf();
    };
  }, [cancelPendingRaf]);

  useEffect(() => {
    if (phase !== 'selecting') {
      cancelPendingRaf();
      dragStartRef.current = null;
      latestPointerRef.current = null;
      hideDraftDom();
      spotlightRef.current?.setCursor(null);
    }
  }, [phase, cancelPendingRaf, hideDraftDom]);

  const handleResetSelection = useCallback(() => {
    cancelPendingRaf();
    dragStartRef.current = null;
    latestPointerRef.current = null;
    hideDraftDom();
    spotlightRef.current?.setSelection(null);
    setActiveRect(null);
    setAnnotations([]);
    setRedoStack([]);
    setTooSmallHint(false);
    onPhaseChange('selecting');
  }, [onPhaseChange, cancelPendingRaf, hideDraftDom]);

  const handleLiveRectChange = useCallback((next: SnipRect) => {
    spotlightRef.current?.setSelection(next);
  }, []);

  const handleCopyCroppedImage = useCallback(async () => {
    if (!activeRect) return;
    try {
      const output = await compositeAnnotatedCrop(
        snapshotUrl,
        activeRect,
        annotations,
      );
      await onCopyImage(output.width, output.height, output.rgba);
      showToast('Đã copy ảnh vào clipboard');
    } catch (err) {
      showToast(String(err));
    }
  }, [activeRect, snapshotUrl, annotations, onCopyImage, showToast]);

  const handlePinCroppedImage = useCallback(async () => {
    if (!activeRect) return;
    try {
      const output = await compositeAnnotatedCrop(
        snapshotUrl,
        activeRect,
        annotations,
      );
      await onPinImage({
        imageDataUrl: output.objectUrl,
        pngBytes: output.pngBytes,
        width: output.width,
        height: output.height,
        x: activeRect.x,
        y: activeRect.y,
      });
    } catch (err) {
      showToast(String(err));
    }
  }, [activeRect, snapshotUrl, annotations, onPinImage, showToast]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.tagName === 'INPUT') return;

      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (phase === 'annotating') {
          onPhaseChange('adjusting');
          return;
        }
        onCancel();
        return;
      }

      if (phase === 'adjusting' && activeRect) {
        if (event.key === 'Enter') {
          event.preventDefault();
          event.stopPropagation();
          onRegionOcr(activeRect);
          return;
        }
        const step = event.shiftKey ? 10 : 1;
        if (event.key === 'ArrowLeft') {
          event.preventDefault();
          setActiveRect({ ...activeRect, x: Math.max(0, activeRect.x - step) });
        } else if (event.key === 'ArrowRight') {
          event.preventDefault();
          setActiveRect({
            ...activeRect,
            x: Math.min(window.innerWidth - activeRect.width, activeRect.x + step),
          });
        } else if (event.key === 'ArrowUp') {
          event.preventDefault();
          setActiveRect({ ...activeRect, y: Math.max(0, activeRect.y - step) });
        } else if (event.key === 'ArrowDown') {
          event.preventDefault();
          setActiveRect({
            ...activeRect,
            y: Math.min(window.innerHeight - activeRect.height, activeRect.y + step),
          });
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [phase, activeRect, onCancel, onPhaseChange, onRegionOcr]);

  if (phase === 'capturing') {
    return (
      <>
        {capturingRect && (
          <SpotlightMask
            snapshotUrl={snapshotUrl}
            selection={capturingRect}
            showCrosshair={false}
            hotkeyLabel=""
            tooSmallHint={false}
            showHint={false}
          />
        )}
        <OcrProgressBanner
          progress={progress}
          capturingRect={capturingRect}
          onCancel={onCancel}
        />
      </>
    );
  }

  const shownRect = phase === 'selecting' ? null : activeRect;

  const updateDraftDom = (rect: SnipRect) => {
    const visible = rect.width >= 2 || rect.height >= 2;
    spotlightRef.current?.setSelection(visible ? rect : null);
    const box = draftBoxRef.current;
    if (box) {
      box.style.transform = `translate3d(${rect.x}px, ${rect.y}px, 0)`;
      box.style.width = `${rect.width}px`;
      box.style.height = `${rect.height}px`;
      box.style.opacity = visible ? '1' : '0';
    }
    const badge = draftBadgeRef.current;
    if (badge) {
      const bx = Math.max(8, Math.min(window.innerWidth - 120, rect.x));
      const by =
        rect.y > 30
          ? rect.y - 26
          : Math.min(window.innerHeight - 28, rect.y + rect.height + 6);
      badge.style.transform = `translate3d(${bx}px, ${by}px, 0)`;
      badge.style.opacity = visible ? '1' : '0';
      if (visible) {
        const label = `${rect.width} × ${rect.height} px`;
        if (lastDraftBadgeRef.current !== label) {
          lastDraftBadgeRef.current = label;
          badge.textContent = label;
        }
      }
    }
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (phase !== 'selecting') return;
    event.preventDefault();
    event.stopPropagation();
    if (event.button === 2) {
      onCancel();
      return;
    }
    if (event.button !== 0) return;
    if (tooSmallHint) setTooSmallHint(false);
    const pt = { x: event.clientX, y: event.clientY };
    dragStartRef.current = pt;
    latestPointerRef.current = pt;
    spotlightRef.current?.setCursor(null);
    updateDraftDom({
      x: Math.round(pt.x),
      y: Math.round(pt.y),
      width: 0,
      height: 0,
    });
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Ignore synthetic events
    }
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (phase !== 'selecting') return;
    latestPointerRef.current = { x: event.clientX, y: event.clientY };
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      const pt = latestPointerRef.current;
      if (!pt) return;
      const start = dragStartRef.current;
      if (start) {
        const rect: SnipRect = {
          x: Math.round(Math.min(start.x, pt.x)),
          y: Math.round(Math.min(start.y, pt.y)),
          width: Math.round(Math.abs(pt.x - start.x)),
          height: Math.round(Math.abs(pt.y - start.y)),
        };
        updateDraftDom(rect);
      } else {
        spotlightRef.current?.setCursor(pt);
      }
    });
  };

  const handlePointerUp = (event: React.PointerEvent<HTMLDivElement>) => {
    if (phase !== 'selecting' || !dragStartRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    cancelPendingRaf();
    const start = dragStartRef.current;
    dragStartRef.current = null;
    latestPointerRef.current = null;
    hideDraftDom();

    const x = Math.round(Math.min(start.x, event.clientX));
    const y = Math.round(Math.min(start.y, event.clientY));
    const width = Math.round(Math.abs(event.clientX - start.x));
    const height = Math.round(Math.abs(event.clientY - start.y));

    if (width < 8 || height < 8) {
      spotlightRef.current?.setSelection(null);
      setTooSmallHint(true);
      return;
    }

    const finalRect: SnipRect = { x, y, width, height };
    spotlightRef.current?.setSelection(finalRect);
    setActiveRect(finalRect);
    setAnnotations([]);
    setRedoStack([]);
    onPhaseChange('adjusting');
  };

  const handlePointerLeave = () => {
    if (phase === 'selecting' && !dragStartRef.current) {
      cancelPendingRaf();
      spotlightRef.current?.setCursor(null);
    }
  };

  const handleContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onCancel();
  };

  return (
    <div
      data-testid="text-snip-overlay"
      className={[
        'fixed inset-0 z-[100048] select-none',
        phase === 'selecting' ? 'snip-overlay' : 'cursor-default',
      ].join(' ')}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onPointerLeave={handlePointerLeave}
      onContextMenu={handleContextMenu}
    >
      <SpotlightMask
        ref={spotlightRef}
        snapshotUrl={snapshotUrl}
        selection={shownRect}
        showCrosshair={phase === 'selecting'}
        hotkeyLabel={hotkeyLabel}
        tooSmallHint={tooSmallHint}
      />

      {shownRect && (phase === 'adjusting' || phase === 'annotating') && (
        <SelectionBox
          rect={shownRect}
          interactive={true}
          isAnnotating={phase === 'annotating'}
          onLiveRectChange={handleLiveRectChange}
          onChangeRect={setActiveRect}
          onRunOcr={() => onRegionOcr(shownRect)}
          onToggleAnnotate={() =>
            onPhaseChange(phase === 'annotating' ? 'adjusting' : 'annotating')
          }
          onPin={() => void handlePinCroppedImage()}
          onCopyImage={() => void handleCopyCroppedImage()}
          onReselect={handleResetSelection}
          onCancel={onCancel}
        >
          {phase === 'annotating' && (
            <Suspense fallback={null}>
              <LazyAnnotationCanvas
                rect={shownRect}
                snapshotUrl={snapshotUrl}
                items={annotations}
                onChangeItems={handleChangeAnnotations}
                onUndo={handleUndo}
                onRedo={handleRedo}
                canUndo={annotations.length > 0}
                canRedo={redoStack.length > 0}
                onDone={() => onPhaseChange('adjusting')}
              />
            </Suspense>
          )}
        </SelectionBox>
      )}

      {/* GPU-driven draft box & size badge while dragging initial rectangle (0 React re-renders) */}
      {phase === 'selecting' && (
        <>
          <div
            ref={draftBoxRef}
            className="snip-selection-box pointer-events-none"
            style={{
              opacity: 0,
              width: 0,
              height: 0,
            }}
          />
          <div
            ref={draftBadgeRef}
            data-testid="snip-size-badge"
            className="snip-gpu-layer fixed top-0 left-0 z-[100056] pointer-events-none px-2 py-0.5 rounded bg-[#0c0e18]/90 border border-sky-400/50 text-[10px] font-mono text-sky-100"
            style={{ opacity: 0 }}
          />
        </>
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-[100065] pointer-events-none px-3.5 py-1.5 rounded-full bg-emerald-600/95 text-white text-xs font-semibold shadow-xl">
          ✓ {toast}
        </div>
      )}
    </div>
  );
}

interface TextSnipResultCardProps {
  initialText: string;
  availableLanguages: string[];
  words?: OcrWordBox[];
  rect: SnipRect;
  snapshotUrl?: string | null;
  engineStatus?: OcrEngineStatus;
  missingRecommendedPacks?: string[];
  warnings?: string[];
  stripCount?: number;
  elapsedMs?: number;
  anchor: Point2D;
  autoCopied: boolean;
  isPlaybackRunning?: boolean;
  onCopy: (text: string) => Promise<void>;
  onAppendCodesToList1: (codes: string[], dedupe?: boolean) => void;
  onInstallOcrPack?: (languageTag: string) => Promise<void>;
  installingOcrPack?: string | null;
  onPinResult: (payload: {
    imageDataUrl: string | null;
    pngBytes?: Uint8Array | null;
    text: string;
    width: number;
    height: number;
    x: number;
    y: number;
    initialView: 'image' | 'text';
  }) => Promise<void>;
  onSnipAgain: () => void;
  onDraggingChange: (dragging: boolean) => void;
  onClose: () => void;
}

export const TextSnipResultCard = forwardRef<HTMLDivElement, TextSnipResultCardProps>(
  function TextSnipResultCard(
    {
      initialText,
      availableLanguages,
      words = [],
      rect,
      snapshotUrl = null,
      engineStatus = 'ok',
      missingRecommendedPacks = [],
      warnings = [],
      stripCount,
      elapsedMs,
      anchor,
      autoCopied,
      isPlaybackRunning = false,
      onCopy,
      onAppendCodesToList1,
      onInstallOcrPack,
      installingOcrPack = null,
      onPinResult,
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
    const [dedupeCodes, setDedupeCodes] = useState(false);
    const [showWordLayer, setShowWordLayer] = useState(false);

    const clampedInitialPos = useMemo<Point2D>(() => {
      const cardWidth = 408;
      const cardHeight = 330;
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
        if (event.key === 'Escape' && !showWordLayer) {
          event.preventDefault();
          onClose();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }, [onClose, showWordLayer]);

    const extractedCodes = useMemo(() => parseCodeLines(text), [text]);
    const valid12Codes = useMemo(
      () => Array.from(new Set(extractedCodes.filter(isValidTwelveDigitCode))),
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

    const handleDoubleClickWordSnap = () => {
      const el = textareaRef.current;
      if (!el) return;
      const { start, end } = expandToWholeWord(text, el.selectionStart);
      if (end > start) {
        el.setSelectionRange(start, end);
      }
    };

    const handlePushList1 = () => {
      if (extractedCodes.length === 0) return;
      if (isPlaybackRunning) {
        setAddedBadge('Hãy Tạm dừng để thêm List 1');
        return;
      }
      onAppendCodesToList1(extractedCodes, dedupeCodes);
      setAddedBadge(`+${extractedCodes.length} mã vào List 1`);
    };

    const handlePinTextOrImage = async (view: 'text' | 'image') => {
      let objectUrl: string | null = null;
      let pngBytes: Uint8Array | null = null;
      if (snapshotUrl) {
        try {
          const out = await compositeAnnotatedCrop(snapshotUrl, rect, []);
          objectUrl = out.objectUrl;
          pngBytes = out.pngBytes;
        } catch {
          objectUrl = null;
          pngBytes = null;
        }
      }
      await onPinResult({
        imageDataUrl: objectUrl,
        pngBytes,
        text,
        width: Math.max(220, Math.min(480, Math.round(rect.width))),
        height: Math.max(140, Math.min(360, Math.round(rect.height))),
        x: pos.x,
        y: pos.y,
        initialView: view,
      });
    };

    const missingVietnamese = missingRecommendedPacks.includes('vi-VN');
    const hasLtscWarning =
      engineStatus === 'no_packs' ||
      missingVietnamese ||
      (engineStatus === 'partial_packs' &&
        missingRecommendedPacks.length > 0 &&
        !availableLanguages.some((l) => l.toLowerCase().startsWith('vi')));

    return (
      <>
        {showWordLayer && words.length > 0 && (
          <WordSelectionLayer
            snapshotUrl={snapshotUrl}
            rect={rect}
            words={words}
            onCopy={onCopy}
            onAppendCodesToList1={(codes) => {
              if (!isPlaybackRunning) onAppendCodesToList1(codes, dedupeCodes);
            }}
            onClose={() => setShowWordLayer(false)}
          />
        )}

        <div
          ref={forwardedRef}
          id="text-snip-result-card"
          data-testid="text-snip-result-card"
          className="glass-card glass-card--popover fixed z-[100045] w-[408px] max-w-[96vw] rounded-2xl border border-sky-400/45 flex flex-col overflow-hidden"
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
              if ((event.target as HTMLElement).closest('button,select')) return;
              startDrag(event);
            }}
            className="px-3.5 py-2 border-b border-slate-700/50 flex items-center justify-between gap-2 cursor-grab active:cursor-grabbing select-none"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-sky-300 text-xs">✂</span>
              <span className="text-xs font-bold text-slate-100 truncate">
                Kết quả OCR
              </span>
              {copiedBadge && (
                <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-200 border border-emerald-400/40 whitespace-nowrap">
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

          <div className="p-3 flex flex-col gap-2">
            {/* Windows missing OCR pack non-blocking warning + 1-click installer */}
            {hasLtscWarning && (
              <div
                data-testid="ocr-ltsc-warning"
                className="rounded-lg bg-amber-500/15 border border-amber-400/45 px-2.5 py-2 text-[10px] text-amber-100 leading-relaxed flex flex-col gap-1.5"
              >
                <div className="font-semibold text-amber-200">
                  ⚠ Thiếu gói ngôn ngữ OCR
                  {missingRecommendedPacks.length > 0
                    ? ` (${missingRecommendedPacks.join(', ')})`
                    : ''}
                </div>
                <div>
                  {missingVietnamese
                    ? 'Windows OCR mặc định không có gói Tiếng Việt — bấm nút bên dưới để tự động cài Tesseract OCR (nhận đủ dấu tiếng Việt, không cần quyền Admin) rồi app tự quét lại.'
                    : warnings[0] ||
                      'Trên Windows 10 LTSC hãy cài thêm Feature on Demand (vi-VN / zh-Hans). Mã 12 số vẫn quét ổn định bằng gói hiện có.'}
                </div>
                {onInstallOcrPack && missingRecommendedPacks.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                    {missingRecommendedPacks.map((pack) => {
                      const isThisInstalling = installingOcrPack === pack;
                      const label =
                        pack === 'vi-VN'
                          ? 'Tiếng Việt (vi-VN)'
                          : pack === 'zh-Hans-CN'
                            ? 'Tiếng Trung (zh-Hans)'
                            : pack;
                      return (
                        <button
                          key={pack}
                          type="button"
                          disabled={Boolean(installingOcrPack)}
                          onClick={() => void onInstallOcrPack(pack)}
                          className="ctrl-btn px-2 py-1 rounded-md text-[10px] font-semibold bg-amber-500/28 text-amber-50 border border-amber-300/55 hover:bg-amber-500/40 disabled:opacity-50 disabled:cursor-wait"
                        >
                          {isThisInstalling
                            ? `⏳ Đang cài ${pack}...`
                            : `⬇ Cài ${label}`}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Recognized editable text body */}
            {text.trim().length === 0 ? (
              <div
                data-testid="ocr-empty-state"
                className="rounded-lg bg-amber-500/12 border border-amber-400/35 px-3 py-3 text-[11px] text-amber-100 leading-relaxed"
              >
                Không tìm thấy chữ nào trong vùng vừa cắt. Hãy thử kéo khung rộng hơn một chút hoặc đảm bảo vùng chữ đủ tương phản.
              </div>
            ) : (
              <textarea
                ref={textareaRef}
                data-testid="ocr-result-textarea"
                value={text}
                onChange={(event) => setText(event.target.value)}
                onDoubleClick={handleDoubleClickWordSnap}
                rows={5}
                spellCheck={false}
                className="w-full rounded-lg bg-[#141727] border border-slate-600/45 focus:border-sky-400 outline-none p-2.5 text-xs font-mono text-slate-100 leading-relaxed resize-y select-text step-list"
                placeholder="Nội dung nhận diện..."
              />
            )}

            {/* Quick 12-digit code chips */}
            {valid12Codes.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {valid12Codes.slice(0, 6).map((code) => (
                  <button
                    key={code}
                    type="button"
                    data-testid={`ocr-code-chip-${code}`}
                    onClick={async () => {
                      await onCopy(code);
                      setCopiedBadge(`Đã copy ${code}`);
                    }}
                    className="ctrl-btn px-2 py-0.5 rounded-full text-[10px] font-mono bg-indigo-500/20 text-indigo-100 border border-indigo-400/40 hover:bg-indigo-500/35"
                    title={`Bấm để copy mã ${code}`}
                  >
                    {code}
                  </button>
                ))}
                {valid12Codes.length > 6 && (
                  <span className="text-[10px] text-slate-400 self-center">
                    +{valid12Codes.length - 6} mã khác
                  </span>
                )}
              </div>
            )}

            <div className="flex items-center justify-between text-[10px] text-slate-400 gap-2">
              <span className="truncate">
                {text.length} ký tự · {text ? text.split(/\r?\n/).length : 0} dòng
                {stripCount ? ` · ${stripCount} dải` : ''}
                {elapsedMs ? ` · ${elapsedMs}ms` : ''}
              </span>
              {addedBadge ? (
                <span className="text-emerald-300 font-semibold whitespace-nowrap">
                  {addedBadge}
                </span>
              ) : (
                <label className="flex items-center gap-1 cursor-pointer whitespace-nowrap text-slate-300">
                  <input
                    type="checkbox"
                    checked={dedupeCodes}
                    onChange={(e) => setDedupeCodes(e.target.checked)}
                    className="accent-indigo-500"
                  />
                  <span>Chống trùng</span>
                </label>
              )}
            </div>

            {/* Action buttons */}
            <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
              <button
                type="button"
                data-testid="ocr-btn-copy"
                disabled={!text}
                onClick={() => void handleCopyClick()}
                className="flex-1 ctrl-btn px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-sky-500/25 text-sky-100 border border-sky-400/40 hover:bg-sky-500/35 disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap"
                title="Copy toàn bộ hoặc đoạn đang bôi đen"
              >
                📋 Copy
              </button>
              <button
                type="button"
                data-testid="ocr-btn-push-list1"
                disabled={extractedCodes.length === 0}
                onClick={handlePushList1}
                className="ctrl-btn px-2.5 py-1.5 rounded-lg text-[11px] font-semibold bg-indigo-500/25 text-indigo-100 border border-indigo-400/40 hover:bg-indigo-500/35 disabled:opacity-35 disabled:cursor-not-allowed whitespace-nowrap"
                title={
                  isPlaybackRunning
                    ? 'Đang chạy macro — hãy Tạm dừng trước khi thêm vào List 1'
                    : 'Tách các chuỗi số (12 số/dòng) và nối thẳng vào cuối List 1'
                }
              >
                📥 + List 1{extractedCodes.length > 0 ? ` (${extractedCodes.length})` : ''}
              </button>
              {words.length > 0 && (
                <button
                  type="button"
                  data-testid="ocr-btn-word-layer"
                  onClick={() => setShowWordLayer(true)}
                  className="ctrl-btn px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-teal-500/22 text-teal-100 border border-teal-400/40 hover:bg-teal-500/35 whitespace-nowrap"
                  title="Chọn nguyên từ / mã trực tiếp trên ảnh chụp"
                >
                  🔤 Từ
                </button>
              )}
              <button
                type="button"
                data-testid="ocr-btn-pin"
                onClick={() => void handlePinTextOrImage(snapshotUrl ? 'image' : 'text')}
                className="ctrl-btn px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-purple-500/22 text-purple-100 border border-purple-400/40 hover:bg-purple-500/35 whitespace-nowrap"
                title="Ghim kết quả nổi lên màn hình (Always-on-top)"
              >
                📌 Ghim
              </button>
              <button
                type="button"
                onClick={onSnipAgain}
                className="ctrl-btn px-2 py-1.5 rounded-lg text-[11px] font-semibold bg-slate-800/90 text-slate-100 border border-slate-600/45 hover:bg-slate-700 whitespace-nowrap"
                title="Cắt vùng màn hình khác ngay"
              >
                ✂ Cắt lại
              </button>
            </div>
          </div>
        </div>
      </>
    );
  },
);
