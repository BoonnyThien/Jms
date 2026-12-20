import type { AnnotationItem, SnipRect } from '../types/macro';

/**
 * Draw vector annotations onto a 2D canvas context inside the selection coordinate space.
 * For `mosaic`, samples and pixelates the underlying canvas image pixels directly.
 */
export function renderAnnotationsToContext(
  ctx: CanvasRenderingContext2D,
  items: AnnotationItem[],
  width: number,
  height: number,
): void {
  for (const item of items) {
    if (item.points.length === 0) continue;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (item.tool === 'pen') {
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.strokeWidth;
      ctx.beginPath();
      item.points.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      if (item.points.length === 1) {
        ctx.lineTo(item.points[0].x + 0.1, item.points[0].y + 0.1);
      }
      ctx.stroke();
    } else if (item.tool === 'highlighter') {
      ctx.strokeStyle = item.color;
      ctx.globalAlpha = 0.36;
      ctx.lineWidth = Math.max(12, item.strokeWidth * 4.5);
      ctx.beginPath();
      item.points.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      });
      ctx.stroke();
    } else if (item.tool === 'rect' && item.points.length >= 2) {
      const a = item.points[0];
      const b = item.points[item.points.length - 1];
      ctx.strokeStyle = item.color;
      ctx.lineWidth = item.strokeWidth;
      ctx.strokeRect(
        Math.min(a.x, b.x),
        Math.min(a.y, b.y),
        Math.abs(b.x - a.x),
        Math.abs(b.y - a.y),
      );
    } else if (item.tool === 'arrow' && item.points.length >= 2) {
      const a = item.points[0];
      const b = item.points[item.points.length - 1];
      const angle = Math.atan2(b.y - a.y, b.x - a.x);
      const headLen = Math.max(12, item.strokeWidth * 4);
      ctx.strokeStyle = item.color;
      ctx.fillStyle = item.color;
      ctx.lineWidth = item.strokeWidth;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(
        b.x - headLen * Math.cos(angle - Math.PI / 6),
        b.y - headLen * Math.sin(angle - Math.PI / 6),
      );
      ctx.lineTo(
        b.x - headLen * Math.cos(angle + Math.PI / 6),
        b.y - headLen * Math.sin(angle + Math.PI / 6),
      );
      ctx.closePath();
      ctx.fill();
    } else if (item.tool === 'mosaic' && item.points.length >= 2) {
      const a = item.points[0];
      const b = item.points[item.points.length - 1];
      const x = Math.max(0, Math.floor(Math.min(a.x, b.x)));
      const y = Math.max(0, Math.floor(Math.min(a.y, b.y)));
      const rw = Math.min(width - x, Math.ceil(Math.abs(b.x - a.x)));
      const rh = Math.min(height - y, Math.ceil(Math.abs(b.y - a.y)));
      if (rw > 2 && rh > 2) {
        const block = Math.max(8, Math.round(item.strokeWidth * 3));
        try {
          const imgData = ctx.getImageData(x, y, rw, rh);
          const data = imgData.data;
          for (let by = 0; by < rh; by += block) {
            for (let bx = 0; bx < rw; bx += block) {
              const cx = Math.min(rw - 1, bx + Math.floor(block / 2));
              const cy = Math.min(rh - 1, by + Math.floor(block / 2));
              const sIdx = (cy * rw + cx) * 4;
              const r = data[sIdx];
              const g = data[sIdx + 1];
              const bl = data[sIdx + 2];
              const al = data[sIdx + 3];
              ctx.fillStyle =
                al > 0 ? `rgba(${r},${g},${bl},${(al / 255).toFixed(2)})` : 'rgba(15,23,42,0.75)';
              ctx.fillRect(
                x + bx,
                y + by,
                Math.min(block, rw - bx),
                Math.min(block, rh - by),
              );
            }
          }
        } catch {
          ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
          ctx.fillRect(x, y, rw, rh);
        }
      }
    } else if (item.tool === 'text' && item.text) {
      const pt = item.points[0];
      const fontSize = Math.max(14, item.strokeWidth * 5 + 8);
      ctx.font = `bold ${fontSize}px sans-serif`;
      ctx.fillStyle = item.color;
      ctx.shadowColor = 'rgba(0,0,0,0.65)';
      ctx.shadowBlur = 3;
      ctx.fillText(item.text, pt.x, pt.y + fontSize);
    }

    ctx.restore();
  }
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Không thể tải ảnh freeze-frame để ghép chú thích.'));
    img.src = src;
  });
}

export interface CompositeCropOutput {
  pngBytes: Uint8Array;
  objectUrl: string;
  width: number;
  height: number;
  rgba: Uint8Array;
}

/**
 * Decode an image URL (Blob ObjectURL or data URL) into raw RGBA8 pixels.
 */
export async function imageUrlToRgba(
  url: string,
): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  const img = await loadImageElement(url);
  const canvas = document.createElement('canvas');
  canvas.width = img.naturalWidth || 1;
  canvas.height = img.naturalHeight || 1;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Không thể tạo canvas copy ảnh.');
  ctx.drawImage(img, 0, 0);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return {
    width: canvas.width,
    height: canvas.height,
    rgba: new Uint8Array(data.data),
  };
}

/**
 * Flatten the clean snapshot crop plus any vector annotations into raw PNG bytes,
 * a Blob ObjectURL (zero Base64 string inflation), and raw RGBA8 bytes.
 */
export async function compositeAnnotatedCrop(
  snapshotUrl: string | null,
  rect: SnipRect,
  annotations: AnnotationItem[],
): Promise<CompositeCropOutput> {
  const width = Math.max(1, Math.round(rect.width));
  const height = Math.max(1, Math.round(rect.height));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Không thể khởi tạo canvas xuất ảnh.');
  }

  if (snapshotUrl) {
    const img = await loadImageElement(snapshotUrl);
    const scaleX = img.naturalWidth / Math.max(1, window.innerWidth);
    const scaleY = img.naturalHeight / Math.max(1, window.innerHeight);
    ctx.drawImage(
      img,
      rect.x * scaleX,
      rect.y * scaleY,
      rect.width * scaleX,
      rect.height * scaleY,
      0,
      0,
      width,
      height,
    );
  } else {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, width, height);
  }

  if (annotations.length > 0) {
    renderAnnotationsToContext(ctx, annotations, width, height);
  }

  const imageData = ctx.getImageData(0, 0, width, height);
  const pngBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Không thể mã hóa PNG vùng ảnh.'))),
      'image/png',
    );
  });
  const pngBytes = new Uint8Array(await pngBlob.arrayBuffer());
  const objectUrl = URL.createObjectURL(pngBlob);
  return {
    pngBytes,
    objectUrl,
    width,
    height,
    rgba: new Uint8Array(imageData.data),
  };
}

/**
 * Expand a character caret offset into a whole-word boundary supporting
 * Vietnamese diacritics, 12-digit codes, and CJK segments.
 */
export function expandToWholeWord(text: string, cursorPos: number): { start: number; end: number } {
  if (!text) return { start: 0, end: 0 };
  const clamped = Math.max(0, Math.min(text.length, cursorPos));

  const IntlWithSeg = Intl as unknown as {
    Segmenter?: new (
      locale: string | undefined,
      options: { granularity: 'word' },
    ) => {
      segment: (input: string) => Iterable<{
        segment: string;
        index: number;
        isWordLike?: boolean;
      }>;
    };
  };

  if (typeof IntlWithSeg.Segmenter === 'function') {
    try {
      const segmenter = new IntlWithSeg.Segmenter(undefined, { granularity: 'word' });
      for (const seg of segmenter.segment(text)) {
        const segEnd = seg.index + seg.segment.length;
        if (clamped >= seg.index && clamped < segEnd) {
          if (seg.isWordLike) {
            return { start: seg.index, end: segEnd };
          }
          break;
        }
      }
    } catch {
      // Fall back to Unicode regex scan
    }
  }

  const wordChar = /[\p{L}\p{N}_]/u;
  let start = clamped;
  let end = clamped;
  while (start > 0 && wordChar.test(text[start - 1])) start -= 1;
  while (end < text.length && wordChar.test(text[end])) end += 1;
  return { start, end };
}
