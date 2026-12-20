import { useEffect, useState } from 'react';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import {
  closePinItem,
  copyImageBytes,
  copyTextToClipboard,
  getPinImageUrl,
  getPinItem,
  pinAppendCodesToList1,
  updatePinAlwaysOnTop,
} from '../../services/tauriApi';
import type { PinItem } from '../../types/macro';
import { imageUrlToRgba } from '../../utils/snipComposite';
import { PinnedCard } from './PinnedCard';

interface PinWindowViewProps {
  pinId: string;
}

export function PinWindowView({ pinId }: PinWindowViewProps) {
  const [item, setItem] = useState<PinItem | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let mounted = true;
    let revokeImage: (() => void) | undefined;

    void (async () => {
      try {
        const found = await getPinItem(pinId);
        if (!mounted || !found) return;

        let resolvedUrl = found.imageDataUrl ?? null;
        if (!resolvedUrl && found.hasImage) {
          try {
            const loaded = await getPinImageUrl(pinId);
            if (!mounted) {
              loaded?.revoke();
              return;
            }
            if (loaded) {
              revokeImage = loaded.revoke;
              resolvedUrl = loaded.url;
            }
          } catch {
            resolvedUrl = null;
          }
        }
        setItem({ ...found, imageDataUrl: resolvedUrl });
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    return () => {
      mounted = false;
      revokeImage?.();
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
      onCopyImage={async (imgUrl) => {
        const { width, height, rgba } = await imageUrlToRgba(imgUrl);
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
