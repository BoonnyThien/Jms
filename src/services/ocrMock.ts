import type {
  OcrCaptureResult,
  OcrLineBox,
  OcrProgressEvent,
  OcrSnapshotData,
  OcrWordBox,
  PinItem,
} from '../types/macro';

export type MockOcrScenario = 'normal' | 'ltsc' | 'empty' | 'slow' | 'error';

declare global {
  interface Window {
    __JMS_OCR_MOCK__?: MockOcrScenario;
  }
}

const activeMockRuns = new Map<string, AbortController>();
const progressSubscribers = new Set<(event: OcrProgressEvent) => void>();
const pinStore = new Map<string, PinItem>();
const pinAppendSubscribers = new Set<(codes: string[]) => void>();

export function getMockOcrScenario(): MockOcrScenario {
  if (typeof window === 'undefined') return 'normal';
  if (window.__JMS_OCR_MOCK__) return window.__JMS_OCR_MOCK__;
  try {
    const param = new URLSearchParams(window.location.search).get('mockOcr');
    if (
      param === 'ltsc' ||
      param === 'empty' ||
      param === 'slow' ||
      param === 'error' ||
      param === 'normal'
    ) {
      return param;
    }
  } catch {
    // Ignore invalid URL
  }
  return 'normal';
}

function emitProgress(event: OcrProgressEvent): void {
  progressSubscribers.forEach((cb) => {
    try {
      cb(event);
    } catch {
      // Ignore subscriber error
    }
  });
}

export function subscribeMockOcrProgress(
  handler: (event: OcrProgressEvent) => void,
): () => void {
  progressSubscribers.add(handler);
  return () => {
    progressSubscribers.delete(handler);
  };
}

export function cancelMockOcrRun(runId: string): boolean {
  const controller = activeMockRuns.get(runId);
  if (!controller) return false;
  controller.abort();
  activeMockRuns.delete(runId);
  emitProgress({
    runId,
    phase: 'cancelled',
    currentStrip: 0,
    totalStrips: 0,
    percent: 0,
    message: 'Đã hủy nhận diện chữ.',
    partialLines: [],
  });
  return true;
}

function sleepAbortable(ms: number, signal: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve(false);
      return;
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      resolve(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Render a deterministic desktop-style freeze-frame canvas for Web Preview E2E tests
 * containing Vietnamese diacritics, CJK text, and 12-digit tracking codes.
 */
export async function captureMockOcrSnapshot(): Promise<OcrSnapshotData> {
  const width = Math.max(320, window.innerWidth);
  const height = Math.max(240, window.innerHeight);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    // Background simulating a bright desktop ERP / J&T JMS PC screen
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, width, height);

    const cardX = Math.max(36, Math.round(width * 0.14));
    const cardY = Math.max(64, Math.round(height * 0.14));
    const cardW = Math.min(680, width - cardX * 2);
    const cardH = Math.min(400, height - cardY * 2);

    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(cardX, cardY, cardW, cardH);

    ctx.fillStyle = '#dc2626';
    ctx.fillRect(cardX, cardY, cardW, 40);
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 16px sans-serif';
    ctx.fillText('J&T JMS PC — Tra cứu vận đơn (Web Preview Demo)', cardX + 16, cardY + 26);

    ctx.fillStyle = '#0f172a';
    ctx.font = '15px monospace';
    const sampleRows = [
      'Mã đơn 1: 812345678901',
      'Mã đơn 2: 987654321098',
      'Mã đơn 3: 112233445566',
      'Trạng thái: Đang giao hàng — Đã xác nhận',
      'Người nhận: Nguyễn Văn Minh (Quận 1, TP.HCM)',
      '快递单号：已揽收 812345678901',
    ];
    sampleRows.forEach((row, idx) => {
      ctx.fillStyle = idx < 3 ? '#1e293b' : '#334155';
      ctx.fillText(row, cardX + 24, cardY + 86 + idx * 42);
      ctx.strokeStyle = '#e2e8f0';
      ctx.beginPath();
      ctx.moveTo(cardX + 16, cardY + 100 + idx * 42);
      ctx.lineTo(cardX + cardW - 16, cardY + 100 + idx * 42);
      ctx.stroke();
    });
  }

  const imageUrl = canvas.toDataURL('image/png');
  return {
    meta: {
      snapshotId: `mock_snap_${Date.now()}`,
      width,
      height,
      originX: 0,
      originY: 0,
      scaleFactor: 1,
      logicalWidth: width,
      logicalHeight: height,
    },
    imageUrl,
    revoke: () => {
      // Data URL requires no revocation
    },
  };
}

function buildMockLinesAndWords(
  lines: string[],
  rectX: number,
  rectY: number,
  rectW: number,
  rectH: number,
): { lineBoxes: OcrLineBox[]; words: OcrWordBox[] } {
  const lineBoxes: OcrLineBox[] = [];
  const words: OcrWordBox[] = [];
  const count = Math.max(1, lines.length);
  const padY = Math.min(18, rectH * 0.08);
  const rowStep = Math.max(20, (rectH - padY * 2) / count);

  lines.forEach((text, lineIndex) => {
    const tokens = text.split(/\s+/).filter(Boolean);
    const y = rectY + padY + lineIndex * rowStep;
    const h = Math.min(24, Math.max(14, rowStep * 0.68));
    const maxLineW = Math.max(80, rectW - 24);
    const approxWordW = Math.max(24, maxLineW / Math.max(1, tokens.length));
    const lineWords: OcrWordBox[] = [];

    let curX = rectX + 12;
    tokens.forEach((tok) => {
      const ww = Math.min(approxWordW - 4, Math.max(18, tok.length * 8.2));
      const box: OcrWordBox = {
        text: tok,
        x: Math.round(curX),
        y: Math.round(y),
        width: Math.round(Math.max(16, ww)),
        height: Math.round(h),
        lineIndex,
      };
      lineWords.push(box);
      words.push(box);
      curX += ww + 8;
    });

    lineBoxes.push({
      text,
      x: Math.round(rectX + 12),
      y: Math.round(y),
      width: Math.round(Math.max(24, curX - rectX - 20)),
      height: Math.round(h),
      words: lineWords,
    });
  });

  return { lineBoxes, words };
}

export async function runMockOcr(
  x: number,
  y: number,
  width: number,
  height: number,
  language: string | undefined,
  runId: string,
): Promise<OcrCaptureResult> {
  // Cancel any prior mock run
  for (const [oldId, ctrl] of activeMockRuns.entries()) {
    if (oldId !== runId) {
      ctrl.abort();
      activeMockRuns.delete(oldId);
    }
  }

  const controller = new AbortController();
  activeMockRuns.set(runId, controller);
  const scenario = getMockOcrScenario();
  const started = performance.now();

  const totalStrips = scenario === 'slow' ? 6 : 3;
  const stepDelay = scenario === 'slow' ? 380 : 95;

  try {
    emitProgress({
      runId,
      phase: 'capturing',
      currentStrip: 0,
      totalStrips,
      percent: 10,
      message: 'Đang cắt vùng ảnh trên RAM...',
    });
    if (!(await sleepAbortable(60, controller.signal))) throw new Error('CANCELLED');

    emitProgress({
      runId,
      phase: 'splitting',
      currentStrip: 0,
      totalStrips,
      percent: 22,
      message: 'Đang phân tích khoảng trắng & chia dải OCR...',
    });
    if (!(await sleepAbortable(70, controller.signal))) throw new Error('CANCELLED');

    if (scenario === 'error') {
      const msg = 'Lỗi giả lập: Không thể khởi chạy bộ OCR (Web Preview error scenario).';
      emitProgress({
        runId,
        phase: 'error',
        currentStrip: 0,
        totalStrips,
        percent: 0,
        message: msg,
      });
      throw new Error(msg);
    }

    const sampleLines =
      scenario === 'empty'
        ? []
        : scenario === 'ltsc'
          ? [
              '812345678901',
              '987654321098',
              'Trang thai: Dang giao hang (en-US fallback)',
            ]
          : [
              'Mã đơn: 812345678901 987654321098',
              'Trạng thái: Đang giao hàng — Đã xác nhận',
              '快递单号：已揽收 112233445566',
            ];

    for (let i = 1; i <= totalStrips; i += 1) {
      if (!(await sleepAbortable(stepDelay, controller.signal))) {
        throw new Error('CANCELLED');
      }
      const pct = 25 + Math.round((i / totalStrips) * 65);
      emitProgress({
        runId,
        phase: 'recognizing',
        currentStrip: i,
        totalStrips,
        percent: pct,
        message: `Đang nhận diện dải ${i}/${totalStrips}...`,
        partialLines: sampleLines.slice(0, Math.min(i, sampleLines.length)),
        language: scenario === 'ltsc' ? 'en-US' : language || 'vi-VN',
      });
    }

    emitProgress({
      runId,
      phase: 'merging',
      currentStrip: totalStrips,
      totalStrips,
      percent: 95,
      message: 'Đang ghép dòng & khử trùng lặp...',
    });
    if (!(await sleepAbortable(50, controller.signal))) throw new Error('CANCELLED');

    const { lineBoxes, words } = buildMockLinesAndWords(
      sampleLines,
      x,
      y,
      width,
      height,
    );
    const availableLanguages =
      scenario === 'ltsc' ? ['en-US'] : ['en-US', 'vi-VN', 'zh-Hans-CN'];
    const engineStatus = scenario === 'ltsc' ? 'partial_packs' : 'ok';
    const missingRecommendedPacks =
      scenario === 'ltsc' ? ['vi-VN', 'zh-Hans-CN'] : [];
    const warnings =
      scenario === 'ltsc'
        ? [
            'Hệ thống đang thiếu gói OCR khuyến nghị: vi-VN, zh-Hans-CN. Mã 12 số vẫn quét bình thường bằng gói en-US; trên Windows 10 LTSC cài thêm qua Add-WindowsCapability hoặc ISO FoD.',
          ]
        : [];
    const chosenLang =
      scenario === 'ltsc'
        ? 'en-US'
        : language && language !== 'auto'
          ? language
          : 'vi-VN';

    emitProgress({
      runId,
      phase: 'done',
      currentStrip: totalStrips,
      totalStrips,
      percent: 100,
      message: 'Hoàn tất nhận diện chữ.',
      language: chosenLang,
    });

    return {
      text: sampleLines.join('\n'),
      lines: sampleLines,
      language: chosenLang,
      availableLanguages,
      lineBoxes,
      words,
      engineStatus,
      missingRecommendedPacks,
      warnings,
      stripCount: totalStrips,
      elapsedMs: Math.round(performance.now() - started),
      runId,
    };
  } finally {
    if (activeMockRuns.get(runId) === controller) {
      activeMockRuns.delete(runId);
    }
  }
}

export function createMockPin(payload: Omit<PinItem, 'id' | 'createdAt' | 'nativeWindow'>): PinItem {
  const id = `pin_web_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const item: PinItem = {
    ...payload,
    id,
    nativeWindow: false,
    createdAt: Date.now(),
  };
  pinStore.set(id, item);
  return item;
}

export function getMockPin(id: string): PinItem | null {
  return pinStore.get(id) ?? null;
}

export function updateMockPinAlwaysOnTop(id: string, alwaysOnTop: boolean): void {
  const existing = pinStore.get(id);
  if (existing) {
    pinStore.set(id, { ...existing, alwaysOnTop });
  }
}

export function closeMockPin(id: string): void {
  pinStore.delete(id);
}

export function emitMockPinAppendCodes(codes: string[]): void {
  pinAppendSubscribers.forEach((cb) => cb(codes));
}

export function subscribeMockPinAppendCodes(cb: (codes: string[]) => void): () => void {
  pinAppendSubscribers.add(cb);
  return () => {
    pinAppendSubscribers.delete(cb);
  };
}
