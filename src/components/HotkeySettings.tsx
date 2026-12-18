import { DEFAULT_SETTINGS } from '../services/tauriApi';
import type { HotkeyBindings, HotkeyConflict } from '../types/macro';
import { KeyComboChip } from './KeyComboChip';

interface HotkeySettingsProps {
  hotkeys: HotkeyBindings;
  activeHistoryName?: string | null;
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
  { key: 'toggleGhost', label: 'Bật / Tắt Xuyên chuột (Ghost)' },
];

export function HotkeySettings({
  hotkeys,
  activeHistoryName,
  disabled,
  conflicts,
  onChange,
  onCapturingChange,
}: HotkeySettingsProps) {
  return (
    <div className="p-3 flex flex-col gap-2.5">
      {activeHistoryName ? (
        <div className="px-2.5 py-1.5 rounded-lg bg-sky-500/15 border border-sky-400/35 text-[11px] text-sky-100 flex items-center justify-between gap-2">
          <span className="truncate">
            🕘 Đang lưu bộ phím tắt riêng cho:{' '}
            <strong className="text-white">{activeHistoryName}</strong>
          </span>
        </div>
      ) : (
        <div className="px-2.5 py-1.5 rounded-lg bg-slate-800/70 border border-slate-600/35 text-[10px] text-slate-300">
          💡 Chọn hoặc tạo mục trong tab <b>🕘 Lịch sử</b> để lưu từng bộ phím tắt riêng cho mỗi lịch sử.
        </div>
      )}

      <div className="flex items-center justify-between text-[11px] text-slate-300">
        <span>Bấm vào chip để gán phím tắt mới (Esc để hủy)</span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange({ ...DEFAULT_SETTINGS.hotkeys })}
          className="ctrl-btn text-[10px] px-2 py-0.5 rounded bg-slate-800/90 hover:bg-slate-700 text-slate-200 border border-slate-600/40 disabled:opacity-35"
        >
          Khôi phục mặc định
        </button>
      </div>

      {conflicts.length > 0 && (
        <div className="px-2.5 py-2 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-100 text-[11px] space-y-0.5">
          <div className="font-semibold">
            ⚠ Cảnh báo trùng phím với bước Macro:
          </div>
          {conflicts.map((conflict, i) => (
            <div key={`${conflict.stepIndex}-${i}`} className="text-[10px] text-amber-100/90">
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
              className="step-row flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#141727]/85 border border-slate-700/45"
            >
              <span className="text-xs text-slate-100">{field.label}</span>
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
                  className="ctrl-btn w-6 h-6 rounded text-[10px] text-slate-400 hover:bg-rose-500/25 hover:text-rose-200 disabled:opacity-25"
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
