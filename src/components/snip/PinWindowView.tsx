import { useEffect, useState } from 'react';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import {
  closePinItem,
  copyImageBytes,
  copyTextToClipboard,
  getPinItem,
  pinAppendCodesToList1,
  updatePinAlwaysOnTop,
} from '../../services/tauriApi';
import type { PinItem } from '../../types/macro';
import { PinnedCard } from './PinnedCard';

interface PinWindowViewProps {
  pinId: string;
}

async function dataUrlToRgba(dataUrl: string): Promise<{ width: number; height: number; rgba: Uint8Array }> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Không thể giải mã ảnh ghim.'));
    el.src = dataUrl;
  });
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

export function PinWindowView({ pinId }: PinWindowViewProps) {
  const [item, setItem] = useState<PinItem | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    void getPinItem(pinId)
      .then((found) => {
        if (mounted) setItem(found);
      })
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [pinId]);

  if (loading || !item) {
    return (
      <div className="h-screen w-screen flex items-center justify-center bg-[#0c0e18]/92 text-xs text-slate-300 border border-purple-400/40 rounded-xl">
        {loading ? 'Đang tải cửa sổ ghim...' : 'Không tìm thấy nội dung ghim.'}
      </div>
    );
  }

  return (
    <PinnedCard
      item={item}
      standalone={true}
      onStartNativeDrag={() => {
        void getCurrentWebviewWindow().startDragging().catch(() => {});
      }}
      onToggleAlwaysOnTop={(id, next) => {
        void updatePinAlwaysOnTop(id, next);
        void getCurrentWebviewWindow().setAlwaysOnTop(next).catch(() => {});
      }}
      onCopyText={copyTextToClipboard}
      onCopyImage={async (dataUrl) => {
        const { width, height, rgba } = await dataUrlToRgba(dataUrl);
        await copyImageBytes(width, height, rgba);
      }}
      onAppendCodesToList1={(codes) => {
        void pinAppendCodesToList1(codes);
      }}
      onClose={(id) => {
        void closePinItem(id);
        void getCurrentWebviewWindow().close().catch(() => {});
      }}
    />
  );
}
