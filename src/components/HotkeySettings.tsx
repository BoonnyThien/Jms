import { DEFAULT_SETTINGS } from '../services/tauriApi';
import type { HotkeyBindings, HotkeyConflict } from '../types/macro';
import { KeyComboChip } from './KeyComboChip';

interface HotkeySettingsProps {
  hotkeys: HotkeyBindings;
  disabled: boolean;
  conflicts: HotkeyConflict[];
  onChange: (nextHotkeys: HotkeyBindings) => void;
  onCapturingChange?: (capturing: boolean) => void;
}

const HOTKEY_FIELDS: { key: keyof HotkeyBindings; label: string }[] = [
  { key: 'playPause', label: 'Phát / Tạm dừng' },
  { key: 'emergencyStop', label: 'Dừng khẩn cấp (Ngắt hẳn)' },
  { key: 'toggleRecord', label: 'Bật / Tắt Ghi' },
  { key: 'toggleMode', label: 'Đổi Mode (Click / Dán mã)' },
  { key: 'pasteNext', label: 'Copy & Dán mã kế tiếp' },
];

export function HotkeySettings({
  hotkeys,
  disabled,
  conflicts,
  onChange,
  onCapturingChange,
}: HotkeySettingsProps) {
  return (
    <div className="p-3 flex flex-col gap-2.5">
      <div className="flex items-center justify-between text-[11px] text-white/50">
        <span>Bấm vào chip để gán phím tắt mới (Esc để hủy)</span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange({ ...DEFAULT_SETTINGS.hotkeys })}
          className="text-[10px] px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-white/70 disabled:opacity-30"
        >
          Khôi phục mặc định
        </button>
      </div>

      {conflicts.length > 0 && (
        <div className="px-2.5 py-2 rounded-lg bg-amber-500/15 border border-amber-400/40 text-amber-200 text-[11px] space-y-0.5">
          <div className="font-semibold">
            ⚠ Cảnh báo trùng phím với bước Macro:
          </div>
          {conflicts.map((conflict, i) => (
            <div key={`${conflict.stepIndex}-${i}`} className="text-[10px] text-amber-100/85">
              • {conflict.reason} (App sẽ tạm tắt hotkey Phát khi đang chạy để chống lặp vô hạn).
            </div>
          ))}
        </div>
      )}

      <div className="space-y-1.5">
        {HOTKEY_FIELDS.map((field) => {
          const currentValue = hotkeys[field.key];
          const hasConflict = conflicts.some((c) => c.hotkeyField === field.key);

          return (
            <div
              key={field.key}
              className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/[0.03] border border-white/5"
            >
              <span className="text-xs text-white/80">{field.label}</span>
              <div className="flex items-center gap-1">
                <KeyComboChip
                  value={currentValue || 'None'}
                  disabled={disabled}
                  allowNone
                  warning={hasConflict}
                  onCapturingChange={onCapturingChange}
                  onChange={(nextCombo) =>
                    onChange({
                      ...hotkeys,
                      [field.key]: nextCombo === 'None' ? '' : nextCombo,
                    })
                  }
                />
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
