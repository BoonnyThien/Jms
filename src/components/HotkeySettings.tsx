import { DEFAULT_SETTINGS } from '../services/tauriApi';
import type {
  HotkeyBindings,
  HotkeyConflict,
  UiSizeMode,
} from '../types/macro';
import { KeyComboChip } from './KeyComboChip';

interface HotkeySettingsProps {
  hotkeys: HotkeyBindings;
  activeHistoryName?: string | null;
  uiSize?: UiSizeMode;
  disabled: boolean;
  conflicts: HotkeyConflict[];
  onChange: (nextHotkeys: HotkeyBindings) => void;
  onCapturingChange?: (capturing: boolean) => void;
}

const HOTKEY_FIELDS: { key: keyof HotkeyBindings; label: string; shortLabel: string }[] = [
  { key: 'playPause', label: 'Phát / Tạm dừng', shortLabel: 'Phát / Tạm dừng' },
  { key: 'emergencyStop', label: 'Dừng khẩn cấp (Ngắt hẳn)', shortLabel: 'Dừng khẩn cấp' },
  { key: 'toggleRecord', label: 'Bật / Tắt Ghi', shortLabel: 'Bật / Tắt Ghi' },
  { key: 'toggleMode', label: 'Đổi Mode (Click / Dán mã)', shortLabel: 'Đổi Mode' },
  { key: 'pasteNext', label: 'Copy & Dán mã kế tiếp', shortLabel: 'Dán mã kế tiếp' },
  { key: 'toggleGhost', label: 'Bật / Tắt Xuyên chuột (Ghost)', shortLabel: 'Xuyên chuột (Ghost)' },
  { key: 'snipText', label: '✂ Cắt text trên màn hình (OCR)', shortLabel: '✂ Cắt text (OCR)' },
];

export function HotkeySettings({
  hotkeys,
  activeHistoryName,
  uiSize = 'standard',
  disabled,
  conflicts,
  onChange,
  onCapturingChange,
}: HotkeySettingsProps) {
  const isMinimal = uiSize === 'minimal';

  return (
    <div
      className={[
        'flex-1 min-h-0 overflow-y-auto step-list flex flex-col',
        isMinimal ? 'p-2 gap-1.5' : 'p-3 gap-2.5',
      ].join(' ')}
    >
      {activeHistoryName ? (
        <div
          className={[
            'rounded-lg bg-sky-500/15 border border-sky-400/35 text-sky-100 flex items-center justify-between gap-2 flex-shrink-0',
            isMinimal ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-[11px]',
          ].join(' ')}
        >
          <span className="truncate">
            🕘 Đang lưu phím tắt riêng cho:{' '}
            <strong className="text-white">{activeHistoryName}</strong>
          </span>
        </div>
      ) : (
        <div
          className={[
            'rounded-lg bg-slate-800/70 border border-slate-600/35 text-slate-300 flex-shrink-0',
            isMinimal ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-[10px]',
          ].join(' ')}
        >
          💡 Chọn/tạo mục ở tab <b>🕘 Lịch sử</b> để lưu bộ phím tắt riêng.
        </div>
      )}

      <div
        className={[
          'flex items-center justify-between gap-2 text-slate-300 flex-shrink-0',
          isMinimal ? 'text-[10px]' : 'text-[11px]',
        ].join(' ')}
      >
        <span className="truncate min-w-0">
          {isMinimal
            ? 'Bấm chip để gán phím (Esc hủy)'
            : 'Bấm vào chip để gán phím tắt mới (Esc để hủy)'}
        </span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange({ ...DEFAULT_SETTINGS.hotkeys })}
          className="ctrl-btn text-[10px] px-2 py-0.5 rounded bg-slate-800/90 hover:bg-slate-700 text-slate-200 border border-slate-600/40 disabled:opacity-35 whitespace-nowrap flex-shrink-0"
        >
          {isMinimal ? 'Mặc định' : 'Khôi phục mặc định'}
        </button>
      </div>

      {conflicts.length > 0 && (
        <div className="px-2.5 py-2 rounded-lg bg-amber-500/20 border border-amber-400/50 text-amber-100 text-[11px] space-y-0.5 flex-shrink-0">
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

      <div className={isMinimal ? 'space-y-1 pb-1' : 'space-y-1.5 pb-1'}>
        {HOTKEY_FIELDS.map((field) => {
          const currentValue = hotkeys[field.key];
          const hasConflict = conflicts.some((c) => c.hotkeyField === field.key);

          return (
            <div
              key={field.key}
              className={[
                'step-row flex items-center justify-between rounded-lg bg-[#141727]/85 border border-slate-700/45',
                isMinimal ? 'gap-1.5 px-2 py-1' : 'gap-2 px-2.5 py-1.5',
              ].join(' ')}
            >
              <span
                className={[
                  'text-slate-100 truncate min-w-0',
                  isMinimal ? 'text-[11px]' : 'text-xs',
                ].join(' ')}
                title={field.label}
              >
                {isMinimal ? field.shortLabel : field.label}
              </span>
              <div className="flex items-center gap-1 flex-shrink-0">
                <KeyComboChip
                  value={currentValue || 'None'}
                  disabled={disabled}
                  allowNone
                  compact={isMinimal}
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
                  className={[
                    'ctrl-btn rounded text-[10px] text-slate-400 hover:bg-rose-500/25 hover:text-rose-200 disabled:opacity-25 flex items-center justify-center',
                    isMinimal ? 'w-5 h-5' : 'w-6 h-6',
                  ].join(' ')}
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
