import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS } from '../services/tauriApi';
import type { HotkeyBindings } from '../types/macro';
import { keyboardEventToAccelerator } from '../utils/hotkeys';

interface HotkeySettingsProps {
  hotkeys: HotkeyBindings;
  disabled: boolean;
  onChange: (nextHotkeys: HotkeyBindings) => void;
}

const HOTKEY_FIELDS: { key: keyof HotkeyBindings; label: string }[] = [
  { key: 'playPause', label: 'Phát / Tạm dừng' },
  { key: 'emergencyStop', label: 'Dừng khẩn cấp' },
  { key: 'toggleRecord', label: 'Bật / Tắt Ghi' },
  { key: 'toggleMode', label: 'Đổi Mode (Click / Dán mã)' },
  { key: 'pasteNext', label: 'Copy & Dán mã kế tiếp' },
];

export function HotkeySettings({
  hotkeys,
  disabled,
  onChange,
}: HotkeySettingsProps) {
  const [capturingKey, setCapturingKey] = useState<keyof HotkeyBindings | null>(
    null,
  );

  useEffect(() => {
    if (!capturingKey) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();

      const accelerator = keyboardEventToAccelerator(event);
      if (!accelerator) return;

      onChange({
        ...hotkeys,
        [capturingKey]: accelerator,
      });
      setCapturingKey(null);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [capturingKey, hotkeys, onChange]);

  return (
    <div className="p-3 flex flex-col gap-2.5">
      <div className="flex items-center justify-between text-[11px] text-white/50">
        <span>Click vào ô để bấm gán phím tắt mới</span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setCapturingKey(null);
            onChange({ ...DEFAULT_SETTINGS.hotkeys });
          }}
          className="text-[10px] px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-white/70 disabled:opacity-30"
        >
          Khôi phục mặc định
        </button>
      </div>

      <div className="space-y-1.5">
        {HOTKEY_FIELDS.map((field) => {
          const isCapturing = capturingKey === field.key;
          const currentValue = hotkeys[field.key];

          return (
            <div
              key={field.key}
              className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/5"
            >
              <span className="text-xs text-white/80">{field.label}</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    setCapturingKey(isCapturing ? null : field.key)
                  }
                  className={[
                    'min-w-[100px] px-2.5 py-1 rounded text-[11px] font-mono transition-all',
                    isCapturing
                      ? 'bg-indigo-500/30 text-indigo-200 border border-indigo-400 animate-pulse'
                      : 'bg-white/5 text-white/85 hover:bg-white/10 border border-white/10',
                    disabled ? 'opacity-40 cursor-not-allowed' : '',
                  ].join(' ')}
                >
                  {isCapturing
                    ? 'Nhấn phím...'
                    : currentValue || 'Chưa gán'}
                </button>
                <button
                  type="button"
                  disabled={disabled || !currentValue}
                  onClick={() =>
                    onChange({
                      ...hotkeys,
                      [field.key]: '',
                    })
                  }
                  className="w-6 h-6 rounded text-[10px] text-white/40 hover:bg-rose-500/20 hover:text-rose-300 disabled:opacity-20"
                  title="Bỏ phím tắt"
                >
                  ✕
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
