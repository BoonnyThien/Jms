import { useState } from 'react';
import type { MacroHistoryItem } from '../types/macro';

interface HistorySettingsProps {
  items: MacroHistoryItem[];
  activeId: string | null;
  historyFilePath: string | null;
  disabled: boolean;
  onCreateNew: (name: string) => void;
  onSelect: (id: string) => void;
  onRename: (id: string, nextName: string) => void;
  onExportAll: () => void;
  onExportOne: (id: string) => void;
  onImportJson: () => void;
  onDelete: (id: string) => void;
}

export function HistorySettings({
  items,
  activeId,
  historyFilePath,
  disabled,
  onCreateNew,
  onSelect,
  onRename,
  onExportAll,
  onExportOne,
  onImportJson,
  onDelete,
}: HistorySettingsProps) {
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const handleCreate = () => {
    if (disabled) return;
    onCreateNew(newName.trim());
    setNewName('');
  };

  const handleStartRename = (item: MacroHistoryItem) => {
    if (disabled) return;
    setEditingId(item.id);
    setEditingName(item.name);
  };

  const handleCommitRename = () => {
    if (!editingId) return;
    const trimmed = editingName.trim();
    if (trimmed) {
      onRename(editingId, trimmed);
    }
    setEditingId(null);
    setEditingName('');
  };

  const handleCancelRename = () => {
    setEditingId(null);
    setEditingName('');
  };

  return (
    <div className="p-3 flex flex-col gap-2.5 overflow-hidden flex-1 min-h-0">
      {/* Add new history bar */}
      <div className="flex items-center gap-1.5 flex-shrink-0">
        <input
          type="text"
          value={newName}
          disabled={disabled}
          onChange={(event) => setNewName(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              handleCreate();
            }
          }}
          placeholder="Tên lịch sử mới (để trống tự đặt)..."
          className="flex-1 rounded-lg bg-[#141727] border border-slate-600/45 focus:border-indigo-400 outline-none px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-400 disabled:opacity-45"
        />
        <button
          type="button"
          onClick={handleCreate}
          disabled={disabled}
          className="ctrl-btn px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-indigo-500/30 text-indigo-100 hover:bg-indigo-500/40 border border-indigo-400/45 disabled:opacity-35 disabled:cursor-not-allowed flex-shrink-0"
          title="Tạo lịch sử mới, lưu lại và chuyển sang tab Bước Macro"
        >
          + Thêm mới
        </button>
      </div>

      {/* Export / Import JSON toolbar */}
      <div className="flex items-center justify-between gap-1.5 flex-shrink-0">
        <span
          className="text-[10px] text-slate-400 font-mono truncate"
          title={historyFilePath ?? 'app_data_dir()/macro_history.json'}
        >
          Tệp lưu: macro_history.json
        </span>
        <div className="flex items-center gap-1 flex-shrink-0">
          <button
            type="button"
            onClick={onExportAll}
            disabled={items.length === 0}
            className="ctrl-btn px-2 py-1 rounded-md text-[10px] font-semibold bg-sky-500/20 text-sky-200 hover:bg-sky-500/30 border border-sky-400/35 disabled:opacity-30 disabled:cursor-not-allowed whitespace-nowrap"
            title="Xuất toàn bộ lịch sử (gồm các bước & bộ phím tắt riêng) ra tệp .json"
          >
            💾 Xuất JSON
          </button>
          <button
            type="button"
            onClick={onImportJson}
            disabled={disabled}
            className="ctrl-btn px-2 py-1 rounded-md text-[10px] font-semibold bg-violet-500/20 text-violet-200 hover:bg-violet-500/30 border border-violet-400/35 disabled:opacity-30 disabled:cursor-not-allowed whitespace-nowrap"
            title="Nhập lịch sử từ tệp .json đã xuất trước đó"
          >
            📂 Nhập JSON
          </button>
        </div>
      </div>

      {/* History list */}
      <div className="step-list flex-1 overflow-y-auto min-h-0 space-y-1.5 pr-0.5">
        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-slate-300">
            <span className="text-2xl mb-1.5">🕘</span>
            <span className="text-xs">Chưa có lịch sử nào</span>
            <span className="text-[10px] mt-1 text-slate-400">
              Mỗi lịch sử lưu riêng danh sách bước & bộ phím tắt trong tab ⌨ Phím tắt
            </span>
          </div>
        ) : (
          items.map((item) => {
            const isActive = item.id === activeId;
            const isEditing = editingId === item.id;

            return (
              <div
                key={item.id}
                className={[
                  'step-row flex items-center justify-between gap-1.5 px-2.5 py-2 rounded-lg border',
                  isActive
                    ? 'bg-indigo-500/20 border-indigo-400/50'
                    : 'bg-[#141727]/85 border-slate-700/45 hover:bg-[#1a1f36]',
                ].join(' ')}
              >
                {isEditing ? (
                  <div className="flex items-center gap-1 flex-1 min-w-0">
                    <input
                      type="text"
                      value={editingName}
                      autoFocus
                      onChange={(event) => setEditingName(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          handleCommitRename();
                        } else if (event.key === 'Escape') {
                          event.preventDefault();
                          handleCancelRename();
                        }
                      }}
                      className="flex-1 min-w-0 rounded bg-black/40 border border-indigo-400/60 outline-none px-2 py-0.5 text-xs text-white"
                    />
                    <button
                      type="button"
                      onClick={handleCommitRename}
                      className="px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-200 hover:bg-emerald-500/35 text-[11px] font-semibold"
                      title="Lưu tên mới"
                    >
                      ✓
                    </button>
                    <button
                      type="button"
                      onClick={handleCancelRename}
                      className="px-1.5 py-0.5 rounded bg-white/10 text-white/60 hover:text-white text-[11px]"
                      title="Hủy sửa tên"
                    >
                      ✕
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => onSelect(item.id)}
                      className="flex-1 min-w-0 text-left flex flex-col gap-0.5 disabled:opacity-50"
                      title="Chọn để nạp các bước và bộ phím tắt riêng của lịch sử này"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-xs font-semibold text-white/90 truncate">
                          {item.name}
                        </span>
                        {isActive && (
                          <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-indigo-500/30 text-indigo-200 font-semibold flex-shrink-0">
                            Đang chọn
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-slate-400 font-mono truncate">
                        {item.steps.length} bước · Phát:{' '}
                        {item.hotkeys.playPause || '—'} · Dừng:{' '}
                        {item.hotkeys.emergencyStop || '—'}
                      </span>
                    </button>

                    <div className="flex items-center gap-1 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => onExportOne(item.id)}
                        className="ctrl-btn w-6 h-6 flex items-center justify-center rounded bg-slate-800 text-slate-300 hover:bg-sky-500/30 hover:text-sky-100 text-[11px]"
                        title="Xuất riêng lịch sử này (kèm phím tắt) ra file JSON"
                        aria-label="Xuất JSON lịch sử"
                      >
                        💾
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => handleStartRename(item)}
                        className="ctrl-btn w-6 h-6 flex items-center justify-center rounded bg-slate-800 text-slate-300 hover:bg-indigo-500/30 hover:text-indigo-100 text-xs disabled:opacity-35"
                        title="Sửa tên lịch sử"
                        aria-label="Sửa tên lịch sử"
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() => onDelete(item.id)}
                        className="ctrl-btn w-6 h-6 flex items-center justify-center rounded bg-slate-800 text-slate-300 hover:bg-rose-500/30 hover:text-rose-200 text-xs disabled:opacity-35"
                        title="Xóa lịch sử"
                        aria-label="Xóa lịch sử"
                      >
                        ✕
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Subtle hint */}
      <div className="text-[10px] text-slate-400 border-t border-slate-700/40 pt-1.5 flex items-center justify-between gap-2 flex-shrink-0">
        <span>Chuyển lịch sử sẽ tự đổi loạt phím tắt tương ứng</span>
        {historyFilePath && (
          <span
            className="truncate max-w-[170px] font-mono text-slate-500"
            title={historyFilePath}
          >
            {historyFilePath}
          </span>
        )}
      </div>
    </div>
  );
}
