import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_SETTINGS } from '../services/tauriApi';
import type {
  MacroHistoryItem,
  MacroStepPayload,
  Point2D,
  UiSizeMode,
} from '../types/macro';

interface HistorySettingsProps {
  items: MacroHistoryItem[];
  activeId: string | null;
  historyFilePath: string | null;
  uiSize?: UiSizeMode;
  disabled: boolean;
  onCreateNew: (name: string) => void;
  onSelect: (id: string) => void;
  onRename: (id: string, nextName: string) => void;
  onReorder: (fromIndex: number, toIndex: number) => void;
  onExportAll: () => void;
  onExportOne: (id: string) => void;
  onImportJson: () => void;
  onImportDroppedItems?: (items: MacroHistoryItem[]) => void;
  onDraggingChange?: (dragging: boolean) => void;
  onDelete: (id: string) => void;
}

function normalizeDroppedHistoryItem(
  raw: Partial<MacroHistoryItem>,
): MacroHistoryItem {
  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id
        : `hist_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name:
      typeof raw.name === 'string' && raw.name.trim()
        ? raw.name.trim()
        : 'Lịch sử',
    steps: Array.isArray(raw.steps) ? raw.steps : [],
    hotkeys: {
      ...DEFAULT_SETTINGS.hotkeys,
      ...(raw.hotkeys ?? {}),
    },
    updatedAt: typeof raw.updatedAt === 'number' ? raw.updatedAt : Date.now(),
  };
}

export function HistorySettings({
  items,
  activeId,
  historyFilePath,
  uiSize = 'standard',
  disabled,
  onCreateNew,
  onSelect,
  onRename,
  onReorder,
  onExportAll,
  onExportOne,
  onImportJson,
  onImportDroppedItems,
  onDraggingChange,
  onDelete,
}: HistorySettingsProps) {
  const isMinimal = uiSize === 'minimal';
  const [newName, setNewName] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);

  // Pointer-based drag-and-drop reorder state (reliable inside Tauri WebView2)
  const listRef = useRef<HTMLDivElement>(null);
  const rowRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [dragRowIndex, setDragRowIndex] = useState<number | null>(null);
  const dragRowIndexRef = useRef<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const dropIndexRef = useRef<number | null>(null);
  const [dragCursor, setDragCursor] = useState<Point2D>({ x: 0, y: 0 });

  const onReorderRef = useRef(onReorder);
  onReorderRef.current = onReorder;
  const onDraggingChangeRef = useRef(onDraggingChange);
  onDraggingChangeRef.current = onDraggingChange;

  const updateDragRowIndex = useCallback((next: number | null) => {
    dragRowIndexRef.current = next;
    setDragRowIndex(next);
  }, []);

  const updateDropIndex = useCallback((next: number | null) => {
    dropIndexRef.current = next;
    setDropIndex(next);
  }, []);

  const computeDropIndex = useCallback(
    (clientY: number): number | null => {
      if (items.length === 0) return null;
      for (let i = 0; i < items.length; i += 1) {
        const rowEl = rowRefs.current[i];
        if (!rowEl) continue;
        const rect = rowEl.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        if (clientY < midY) {
          return i;
        }
      }
      return items.length;
    },
    [items.length],
  );

  const computeDropIndexRef = useRef(computeDropIndex);
  computeDropIndexRef.current = computeDropIndex;

  useEffect(() => {
    const handleMove = (event: PointerEvent) => {
      if (dragRowIndexRef.current === null) return;
      setDragCursor({ x: event.clientX, y: event.clientY });
      updateDropIndex(computeDropIndexRef.current(event.clientY));

      // Gentle auto-scroll when dragging near top or bottom of history list
      const listEl = listRef.current;
      if (listEl) {
        const box = listEl.getBoundingClientRect();
        if (event.clientY < box.top + 28) {
          listEl.scrollTop -= 8;
        } else if (event.clientY > box.bottom - 28) {
          listEl.scrollTop += 8;
        }
      }
    };

    const handleUp = () => {
      const fromRow = dragRowIndexRef.current;
      if (fromRow === null) return;
      const currentDrop = dropIndexRef.current;
      if (currentDrop !== null && currentDrop !== fromRow) {
        const target = currentDrop > fromRow ? currentDrop - 1 : currentDrop;
        if (target !== fromRow) {
          onReorderRef.current(fromRow, target);
        }
      }
      updateDragRowIndex(null);
      updateDropIndex(null);
      onDraggingChangeRef.current?.(false);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);

    return () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [updateDragRowIndex, updateDropIndex]);

  const handleFileDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if (disabled || !onImportDroppedItems) return;
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    event.dataTransfer.dropEffect = 'copy';
    if (!isFileDragOver) setIsFileDragOver(true);
  };

  const handleFileDragLeave = (event: React.DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsFileDragOver(false);
    }
  };

  const handleFileDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsFileDragOver(false);
    if (disabled || !onImportDroppedItems) return;

    const files = Array.from(event.dataTransfer.files).filter((file) =>
      file.name.toLowerCase().endsWith('.json'),
    );
    if (files.length === 0) {
      setDropError('Chỉ hỗ trợ kéo thả tệp .json lịch sử hoặc bước macro.');
      return;
    }

    setDropError(null);
    const parsedItems: MacroHistoryItem[] = [];
    for (const file of files) {
      try {
        const text = await file.text();
        const parsed: unknown = JSON.parse(text);
        if (Array.isArray(parsed)) {
          if (parsed.length === 0) continue;
          const first = parsed[0] as Record<string, unknown>;
          if (first && typeof first === 'object' && 'steps' in first) {
            parsedItems.push(
              ...(parsed as Partial<MacroHistoryItem>[]).map(
                normalizeDroppedHistoryItem,
              ),
            );
          } else {
            const stem = file.name.replace(/\.json$/i, '') || 'Macro đã nhập';
            parsedItems.push(
              normalizeDroppedHistoryItem({
                name: stem,
                steps: parsed as MacroStepPayload[],
              }),
            );
          }
        } else if (parsed && typeof parsed === 'object' && 'steps' in parsed) {
          parsedItems.push(
            normalizeDroppedHistoryItem(parsed as Partial<MacroHistoryItem>),
          );
        }
      } catch {
        setDropError(`Không thể đọc tệp JSON "${file.name}".`);
      }
    }

    if (parsedItems.length > 0) {
      onImportDroppedItems(parsedItems);
    } else if (!dropError) {
      setDropError('Tệp JSON không đúng định dạng lịch sử hoặc danh sách bước.');
    }
  };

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

  const draggedItem =
    dragRowIndex !== null ? (items[dragRowIndex] ?? null) : null;

  return (
    <div
      className={[
        'flex flex-col overflow-hidden flex-1 min-h-0 transition-colors',
        isMinimal ? 'p-2 gap-1.5' : 'p-3 gap-2.5',
        isFileDragOver
          ? 'bg-sky-500/12 ring-2 ring-inset ring-sky-400/70 rounded-b-2xl'
          : '',
      ].join(' ')}
      onDragOver={handleFileDragOver}
      onDragLeave={handleFileDragLeave}
      onDrop={(event) => void handleFileDrop(event)}
    >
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
          Tệp lưu:
        </span>
        <div className="flex items-center gap-1 flex-shrink-0">
          <button
            type="button"
            onClick={onExportAll}
            disabled={items.length === 0}
            className="ctrl-btn px-2 py-1 rounded-md text-[10px] font-semibold bg-sky-500/20 text-sky-200 hover:bg-sky-500/30 border border-sky-400/35 disabled:opacity-30 disabled:cursor-not-allowed whitespace-nowrap"
            title="Xuất toàn bộ lịch sử (gồm các bước & bộ phím tắt riêng) ra tệp .json"
          >
            💾
          </button>
          <button
            type="button"
            onClick={onImportJson}
            disabled={disabled}
            className="ctrl-btn px-2 py-1 rounded-md text-[10px] font-semibold bg-violet-500/20 text-violet-200 hover:bg-violet-500/30 border border-violet-400/35 disabled:opacity-30 disabled:cursor-not-allowed whitespace-nowrap"
            title="Nhập lịch sử từ tệp .json đã xuất trước đó"
          >
            📂
          </button>
        </div>
      </div>

      {dropError && (
        <div className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 border border-rose-400/45 text-[10px] text-rose-100 flex items-center justify-between gap-2 flex-shrink-0">
          <span className="truncate">{dropError}</span>
          <button
            type="button"
            onClick={() => setDropError(null)}
            className="text-rose-200 hover:text-white flex-shrink-0"
          >
            ✕
          </button>
        </div>
      )}

      {/* History list */}
      <div
        ref={listRef}
        className="step-list flex-1 overflow-y-auto min-h-0 space-y-1.5 pr-0.5 relative"
      >
        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-slate-300">
            <span className="text-2xl mb-1.5">🕘</span>
            <span className="text-xs">Chưa có lịch sử nào</span>
            <span className="text-[10px] mt-1 text-slate-400 text-center">
              Tạo mới hoặc kéo thả tệp .json vào đây để nhập lịch sử
            </span>
          </div>
        ) : (
          <>
            {items.map((item, index) => {
              const isActive = item.id === activeId;
              const isEditing = editingId === item.id;

              return (
                <React.Fragment key={item.id}>
                  {dropIndex === index && dragRowIndex !== null && (
                    <div className="h-0.5 mx-1 bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)] rounded-full my-0.5" />
                  )}
                  <div
                    ref={(el) => {
                      rowRefs.current[index] = el;
                    }}
                    className={[
                      'step-row flex items-center justify-between gap-1.5 rounded-lg border',
                      isMinimal ? 'px-2 py-1.5' : 'px-2.5 py-2',
                      isActive
                        ? 'bg-indigo-500/20 border-indigo-400/50'
                        : 'bg-[#141727]/85 border-slate-700/45 hover:bg-[#1a1f36]',
                      dragRowIndex === index ? 'step-row--dragging' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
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
                          disabled={disabled || items.length < 2}
                          onPointerDown={(event) => {
                            if (disabled || items.length < 2 || event.button !== 0) {
                              return;
                            }
                            event.preventDefault();
                            event.stopPropagation();
                            onDraggingChange?.(true);
                            updateDragRowIndex(index);
                            updateDropIndex(index);
                            setDragCursor({
                              x: event.clientX,
                              y: event.clientY,
                            });
                          }}
                          className={[
                            'drag-handle text-[11px] leading-none px-0.5 text-slate-400 flex-shrink-0',
                            disabled || items.length < 2
                              ? 'cursor-not-allowed opacity-25'
                              : 'cursor-grab active:cursor-grabbing hover:text-sky-200',
                          ].join(' ')}
                          title="Kéo để đổi thứ tự lịch sử"
                          aria-label="Kéo để sắp xếp lịch sử"
                        >
                          ⋮⋮
                        </button>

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
                </React.Fragment>
              );
            })}
            {dropIndex === items.length && dragRowIndex !== null && (
              <div className="h-0.5 mx-1 bg-sky-400 shadow-[0_0_8px_rgba(56,189,248,0.9)] rounded-full my-0.5" />
            )}
          </>
        )}
      </div>

      {/* Subtle hint */}
      <div className="text-[10px] text-slate-400 border-t border-slate-700/40 pt-1.5 flex items-center justify-between gap-2 flex-shrink-0">
        <span className="truncate">
          {isFileDragOver
            ? '📥 Thả tệp .json để nhập vào lịch sử'
            : 'Kéo ⋮⋮ để sắp xếp · Thả tệp .json để nhập nhanh'}
        </span>
        {historyFilePath && (
          <span
            className="truncate max-w-[150px] font-mono text-slate-500 flex-shrink-0"
            title={historyFilePath}
          >
            {historyFilePath}
          </span>
        )}
      </div>

      {/* Floating drag ghost rendered in document.body portal */}
      {draggedItem &&
        createPortal(
          <div
            className="fixed z-[100060] pointer-events-none px-2.5 py-1 rounded-lg bg-sky-600 text-white text-[11px] font-semibold shadow-2xl border border-sky-300/70 -rotate-1 scale-105 max-w-[220px] truncate"
            style={{
              left: `${dragCursor.x + 12}px`,
              top: `${dragCursor.y + 12}px`,
            }}
          >
            🕘 {draggedItem.name}
          </div>,
          document.body,
        )}
    </div>
  );
}
