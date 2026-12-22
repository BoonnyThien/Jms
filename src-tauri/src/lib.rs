mod input;
mod logger;
mod ocr;
mod pin;
mod platform;
mod playback;
mod storage;

use platform::ElevationStatus;
use playback::{
    cycle_queue_if_needed, spawn_playback_worker, CodeQueueUpdate, MacroStep, PlaybackCoordinator,
    PlaybackDoneEvent, PlaybackStateEvent, PlaybackStatus,
};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use storage::{AppSettings, CodeQueueState, LayoutConfig, MacroHistoryItem};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;

/// Cursor coordinates in logical viewport pixels relative to the overlay window.
#[derive(Debug, Clone, Serialize)]
pub struct ViewportPoint {
    pub x: f64,
    pub y: f64,
}

/// Shared runtime state for recording, playback coordinator, OCR pipeline, and code queue.
pub struct AppState {
    is_recording: Arc<AtomicBool>,
    playback: Arc<PlaybackCoordinator>,
    code_queue: Arc<Mutex<CodeQueueState>>,
    ocr_registry: Arc<ocr::OcrRunRegistry>,
    ocr_snapshot: Arc<ocr::OcrSessionCache>,
    pin_store: Arc<pin::PinStore>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            is_recording: Arc::new(AtomicBool::new(false)),
            playback: Arc::new(PlaybackCoordinator::default()),
            code_queue: Arc::new(Mutex::new(CodeQueueState::default())),
            ocr_registry: Arc::new(ocr::OcrRunRegistry::default()),
            ocr_snapshot: Arc::new(ocr::OcrSessionCache::default()),
            pin_store: Arc::new(pin::PinStore::default()),
        }
    }
}

fn set_window_click_through(window: &WebviewWindow, ignore: bool) -> Result<(), String> {
    window
        .set_ignore_cursor_events(ignore)
        .map_err(|err| format!("Failed to update cursor click-through state: {err}"))
}

fn macros_directory(app: &AppHandle) -> Result<PathBuf, String> {
    let base_dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("Failed to resolve app data directory: {err}"))?;
    let macros_dir = base_dir.join("macros");
    std::fs::create_dir_all(&macros_dir)
        .map_err(|err| format!("Failed to initialize macros directory: {err}"))?;
    Ok(macros_dir)
}

fn emit_queue_snapshot(app: &AppHandle, queue: &CodeQueueState, active_code: Option<String>) {
    let _ = app.emit(
        "code-queue-updated",
        CodeQueueUpdate {
            list1: queue.list1.clone(),
            list2: queue.list2.clone(),
            initial_batch: queue.initial_batch.clone(),
            active_code,
        },
    );
}

/// Toggle cursor click-through for the overlay window.
#[tauri::command]
fn set_click_through(window: WebviewWindow, ignore: bool) -> Result<(), String> {
    set_window_click_through(&window, ignore)
}

/// Resolve physical bounds `(x, y, width, height, scale_factor)` for the monitor under the cursor,
/// falling back to the window's current or primary monitor. Used when snipping while minimized.
fn resolve_target_monitor_rect(window: &WebviewWindow) -> Option<(i32, i32, i32, i32, f64)> {
    if let (Ok(cursor), Ok(monitors)) = (window.cursor_position(), window.available_monitors()) {
        for m in monitors {
            let pos = m.position();
            let size = m.size();
            let left = pos.x as f64;
            let top = pos.y as f64;
            let right = left + size.width as f64;
            let bottom = top + size.height as f64;
            if cursor.x >= left && cursor.x < right && cursor.y >= top && cursor.y < bottom {
                let scale = m.scale_factor();
                return Some((
                    pos.x,
                    pos.y,
                    (size.width as i32).max(4),
                    (size.height as i32).max(4),
                    if scale > 0.0 { scale } else { 1.0 },
                ));
            }
        }
    }
    let fallback = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    fallback.map(|m| {
        let pos = m.position();
        let size = m.size();
        let scale = m.scale_factor();
        (
            pos.x,
            pos.y,
            (size.width as i32).max(4),
            (size.height as i32).max(4),
            if scale > 0.0 { scale } else { 1.0 },
        )
    })
}

/// Immediately unminimize/show/maximize if needed, disable click-through, and focus the overlay
/// so screen text snipping captures mouse drag and Escape even when triggered globally while
/// minimized to taskbar, while another app is focused, or when the Macro panel is hidden.
#[tauri::command]
fn begin_text_snip(window: WebviewWindow, state: State<'_, AppState>) -> Result<(), String> {
    let was_minimized = window.is_minimized().unwrap_or(false);
    if was_minimized {
        let _ = window.unminimize();
    }
    if !window.is_visible().unwrap_or(true) {
        let _ = window.show();
    }
    if was_minimized {
        if let Some((ox, oy)) = state.ocr_snapshot.origin() {
            let _ = window.set_position(tauri::PhysicalPosition::new(ox, oy));
        }
    }
    let is_small = window
        .inner_size()
        .map(|s| s.width < 200 || s.height < 200)
        .unwrap_or(false);
    if was_minimized || is_small || !window.is_maximized().unwrap_or(true) {
        let _ = window.maximize();
    }
    let _ = window.set_always_on_top(true);
    set_window_click_through(&window, false)?;
    let _ = window.set_focus();
    Ok(())
}

/// Minimize the main overlay window cleanly to the taskbar (global shortcuts remain active).
#[tauri::command]
fn minimize_main_window(window: WebviewWindow) -> Result<(), String> {
    let _ = set_window_click_through(&window, true);
    window
        .minimize()
        .map_err(|err| format!("Không thể thu nhỏ cửa sổ: {err}"))
}

/// Return cursor coordinates in logical pixels relative to the overlay viewport.
#[tauri::command]
fn get_cursor_viewport_pos(window: WebviewWindow) -> Result<ViewportPoint, String> {
    let cursor = window
        .cursor_position()
        .map_err(|err| format!("Failed to read cursor position: {err}"))?;
    let origin = window
        .inner_position()
        .or_else(|_| window.outer_position())
        .map_err(|err| format!("Failed to read window position: {err}"))?;
    let scale = window
        .scale_factor()
        .map_err(|err| format!("Failed to read window scale factor: {err}"))?;
    let safe_scale = if scale > 0.0 { scale } else { 1.0 };

    Ok(ViewportPoint {
        x: (cursor.x - origin.x as f64) / safe_scale,
        y: (cursor.y - origin.y as f64) / safe_scale,
    })
}

/// Return the runtime log file path inside `app_data_dir()/logs`.
#[tauri::command]
fn get_log_file_path(app: AppHandle) -> Result<String, String> {
    let path = logger::log_file_path(&app)?;
    Ok(path.to_string_lossy().into_owned())
}

/// Report OS platform and whether process has Windows Administrator privileges.
#[tauri::command]
fn get_elevation_status() -> ElevationStatus {
    platform::get_elevation_status()
}

/// Prompt Windows UAC to relaunch the application with Administrator privileges.
#[tauri::command]
fn relaunch_as_admin(app: AppHandle) -> Result<(), String> {
    logger::append_log(&app, "INFO", "User requested relaunch as Administrator");
    platform::relaunch_as_admin()?;
    app.exit(0);
    Ok(())
}

/// Load persisted application settings from `app_data_dir()/settings.json`.
#[tauri::command]
fn load_app_settings(app: AppHandle) -> Result<AppSettings, String> {
    storage::load_settings(&app)
}

/// Persist application settings into `app_data_dir()/settings.json`.
#[tauri::command]
fn save_app_settings(app: AppHandle, settings: AppSettings) -> Result<(), String> {
    storage::save_settings(&app, &settings)
}

/// Load persisted floating layout, toolbar order, visibility, and snap settings.
#[tauri::command]
fn load_layout_config(app: AppHandle) -> Result<LayoutConfig, String> {
    storage::load_layout(&app)
}

/// Persist floating layout configuration into `app_data_dir()/layout.json`.
#[tauri::command]
fn save_layout_config(app: AppHandle, layout: LayoutConfig) -> Result<(), String> {
    storage::save_layout(&app, &layout)
}

/// Return the storage file path for `app_data_dir()/macro_history.json`.
#[tauri::command]
fn get_macro_history_path(app: AppHandle) -> Result<String, String> {
    let path = storage::macro_history_file_path(&app)?;
    Ok(path.to_string_lossy().into_owned())
}

/// Load saved macro history presets from `app_data_dir()/macro_history.json`.
#[tauri::command]
fn load_macro_history(app: AppHandle) -> Result<Vec<MacroHistoryItem>, String> {
    storage::load_macro_history(&app)
}

/// Persist saved macro history presets into `app_data_dir()/macro_history.json`.
#[tauri::command]
fn save_macro_history(app: AppHandle, items: Vec<MacroHistoryItem>) -> Result<(), String> {
    storage::save_macro_history(&app, &items)
}

/// Prompt the user to export macro history items to a formatted JSON file.
#[tauri::command]
async fn export_macro_history(
    app: AppHandle,
    items: Vec<MacroHistoryItem>,
    default_file_name: Option<String>,
) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let macros_dir = macros_directory(&app)?;
        let file_name = default_file_name
            .map(|n| n.trim().to_string())
            .filter(|n| !n.is_empty())
            .unwrap_or_else(|| "macro_history.json".to_string());

        let selected = app
            .dialog()
            .file()
            .set_title("Xuất Lịch sử Macro (JSON)")
            .set_directory(&macros_dir)
            .set_file_name(&file_name)
            .add_filter("JSON Files", &["json"])
            .blocking_save_file();

        let Some(file_path) = selected else {
            return Ok(None);
        };

        let path = file_path
            .into_path()
            .map_err(|err| format!("Đường dẫn lưu không hợp lệ: {err}"))?;
        let content = serde_json::to_string_pretty(&items)
            .map_err(|err| format!("Không thể chuyển đổi lịch sử sang JSON: {err}"))?;
        std::fs::write(&path, content)
            .map_err(|err| format!("Không thể ghi tệp JSON lịch sử: {err}"))?;
        let saved = path.to_string_lossy().into_owned();
        logger::append_log(
            &app,
            "INFO",
            &format!("Exported {} macro history item(s) to {saved}", items.len()),
        );
        Ok(Some(saved))
    })
    .await
    .map_err(|err| format!("Export macro history task failed: {err}"))?
}

/// Prompt the user to import macro history items from a JSON file.
/// Supports `MacroHistoryItem[]`, a single `MacroHistoryItem`, or a raw `MacroStep[]` file.
#[tauri::command]
async fn import_macro_history(app: AppHandle) -> Result<Option<Vec<MacroHistoryItem>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let macros_dir = macros_directory(&app)?;
        let selected = app
            .dialog()
            .file()
            .set_title("Nhập Lịch sử Macro (JSON)")
            .set_directory(&macros_dir)
            .add_filter("JSON Files", &["json"])
            .blocking_pick_file();

        let Some(file_path) = selected else {
            return Ok(None);
        };

        let path = file_path
            .into_path()
            .map_err(|err| format!("Đường dẫn tệp không hợp lệ: {err}"))?;
        let data = std::fs::read_to_string(&path)
            .map_err(|err| format!("Không thể đọc tệp JSON: {err}"))?;

        let imported: Vec<MacroHistoryItem> =
            if let Ok(items) = serde_json::from_str::<Vec<MacroHistoryItem>>(&data) {
                items
            } else if let Ok(single) = serde_json::from_str::<MacroHistoryItem>(&data) {
                vec![single]
            } else if let Ok(raw_steps) = serde_json::from_str::<Vec<MacroStep>>(&data) {
                let stem = path
                    .file_stem()
                    .and_then(|s| s.to_str())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or("Macro đã nhập")
                    .to_string();
                let step_values: Vec<serde_json::Value> = raw_steps
                    .into_iter()
                    .filter_map(|s| serde_json::to_value(s).ok())
                    .collect();
                let now_ms = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_millis() as u64)
                    .unwrap_or(0);
                vec![MacroHistoryItem {
                    id: format!("hist_import_{now_ms}"),
                    name: stem,
                    steps: step_values,
                    hotkeys: storage::HotkeyBindings::default(),
                    updated_at: now_ms,
                }]
            } else {
                return Err(
                    "Tệp JSON không đúng định dạng lịch sử hoặc danh sách bước macro.".to_string(),
                );
            };

        logger::append_log(
            &app,
            "INFO",
            &format!(
                "Imported {} macro history item(s) from {}",
                imported.len(),
                path.display()
            ),
        );
        Ok(Some(imported))
    })
    .await
    .map_err(|err| format!("Import macro history task failed: {err}"))?
}

/// Load persisted List 1 / List 2 code queue and `initialBatch` snapshot.
#[tauri::command]
fn load_code_queue_state(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CodeQueueState, String> {
    let queue = storage::load_code_queue(&app)?;
    if let Ok(mut guard) = state.code_queue.lock() {
        *guard = queue.clone();
    }
    Ok(queue)
}

/// Persist List 1 / List 2 code queue and `initialBatch` snapshot.
#[tauri::command]
fn save_code_queue_state(
    app: AppHandle,
    state: State<'_, AppState>,
    queue: CodeQueueState,
) -> Result<(), String> {
    if state.playback.status() == PlaybackStatus::Running {
        return Err("Không thể chỉnh sửa trực tiếp List mã khi macro đang chạy.".to_string());
    }
    if let Ok(mut guard) = state.code_queue.lock() {
        *guard = queue.clone();
    }
    storage::save_code_queue(&app, &queue)
}

/// Move the last processed code from List 2 back to the head of List 1 ("Lùi 1 mã").
#[tauri::command]
fn queue_step_back_one(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CodeQueueState, String> {
    if state.playback.status() == PlaybackStatus::Running {
        return Err("Hãy Tạm dừng hoặc Dừng trước khi lùi mã.".to_string());
    }
    let snapshot = {
        let mut guard = state
            .code_queue
            .lock()
            .map_err(|_| "Code queue lock poisoned".to_string())?;
        if !storage::step_back_one_code(&mut guard) {
            return Ok(guard.clone());
        }
        guard.clone()
    };
    storage::save_code_queue(&app, &snapshot)?;
    emit_queue_snapshot(&app, &snapshot, None);
    logger::append_log(&app, "INFO", "Queue step back 1 code from List 2 to List 1");
    Ok(snapshot)
}

/// Move codes from `selected_index` to end of List 2 back to head of List 1 ("Đặt lại từ mã đã chọn").
#[tauri::command]
fn queue_reset_from_index(
    app: AppHandle,
    state: State<'_, AppState>,
    selected_index: usize,
) -> Result<CodeQueueState, String> {
    if state.playback.status() == PlaybackStatus::Running {
        return Err("Hãy Tạm dừng hoặc Dừng trước khi đặt lại mốc mã.".to_string());
    }
    let snapshot = {
        let mut guard = state
            .code_queue
            .lock()
            .map_err(|_| "Code queue lock poisoned".to_string())?;
        storage::reset_from_list2_index(&mut guard, selected_index)?;
        guard.clone()
    };
    storage::save_code_queue(&app, &snapshot)?;
    emit_queue_snapshot(&app, &snapshot, None);
    logger::append_log(
        &app,
        "INFO",
        &format!("Queue reset from List 2 index {selected_index}"),
    );
    Ok(snapshot)
}

/// Restore the entire batch back to List 1 and clear List 2 ("Reset toàn bộ lô").
#[tauri::command]
fn queue_reset_batch(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<CodeQueueState, String> {
    if state.playback.status() == PlaybackStatus::Running {
        return Err("Hãy Tạm dừng hoặc Dừng trước khi reset toàn bộ lô.".to_string());
    }
    let snapshot = {
        let mut guard = state
            .code_queue
            .lock()
            .map_err(|_| "Code queue lock poisoned".to_string())?;
        storage::reset_full_batch(&mut guard);
        guard.clone()
    };
    storage::save_code_queue(&app, &snapshot)?;
    emit_queue_snapshot(&app, &snapshot, None);
    logger::append_log(
        &app,
        "INFO",
        &format!("Queue full batch reset ({} codes restored)", snapshot.list1.len()),
    );
    Ok(snapshot)
}

/// Enable recording mode and allow the overlay to capture global clicks.
#[tauri::command]
fn start_recording(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    if state.playback.status() != PlaybackStatus::Idle {
        return Ok(false);
    }
    state.is_recording.store(true, Ordering::SeqCst);
    set_window_click_through(&window, false)?;
    logger::append_log(&app, "INFO", "Recording started");
    Ok(true)
}

/// Disable recording mode and restore click-through overlay behavior.
#[tauri::command]
fn stop_recording(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    state.is_recording.store(false, Ordering::SeqCst);
    set_window_click_through(&window, true)?;
    logger::append_log(&app, "INFO", "Recording stopped");
    Ok(true)
}

/// Record a click, pass the click through to the OS underneath, and restore recording capture.
#[tauri::command]
async fn record_click(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    fallback_x: i32,
    fallback_y: i32,
) -> Result<Option<MacroStep>, String> {
    if !state.is_recording.load(Ordering::SeqCst) {
        return Ok(None);
    }

    let (x, y) = match window.cursor_position() {
        Ok(pos) => (pos.x.round() as i32, pos.y.round() as i32),
        Err(_) => (fallback_x, fallback_y),
    };

    set_window_click_through(&window, true)?;

    let click_result = tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(Duration::from_millis(input::timing::RECORD_CLICK_PRE_MS));
        let res = input::click_at(x, y);
        std::thread::sleep(Duration::from_millis(input::timing::RECORD_CLICK_POST_MS));
        res
    })
    .await
    .map_err(|err| format!("Click task failed: {err}"))?;

    if state.is_recording.load(Ordering::SeqCst) {
        set_window_click_through(&window, false)?;
    }

    if let Err(err) = click_result {
        logger::append_log(
            &app,
            "ERROR",
            &format!("record_click({x}, {y}) failed: {err}"),
        );
        return Err(err);
    }

    logger::append_log(&app, "INFO", &format!("Recorded click at ({x}, {y})"));

    Ok(Some(MacroStep {
        x,
        y,
        ..MacroStep::default()
    }))
}

/// Pop the next code from List 1, copy or type/paste using the chosen mode,
/// optionally press `after_paste_key`, and move the code to List 2.
#[tauri::command]
async fn paste_next_from_queue(
    app: AppHandle,
    state: State<'_, AppState>,
    send_ctrl_v: bool,
    paste_mode: Option<String>,
    after_paste_key: Option<String>,
) -> Result<CodeQueueUpdate, String> {
    if state.playback.status() == PlaybackStatus::Running {
        return Err("Không thể dán thủ công khi macro đang chạy.".to_string());
    }

    let popped_code: Option<String>;
    let pre_snapshot: CodeQueueState;

    {
        let mut guard = state
            .code_queue
            .lock()
            .map_err(|_| "Code queue lock poisoned".to_string())?;
        storage::snapshot_initial_batch(&mut guard, true);
        if guard.list1.is_empty() {
            cycle_queue_if_needed(&mut guard);
        }
        popped_code = if guard.list1.is_empty() {
            None
        } else {
            Some(guard.list1.remove(0))
        };
        if let Some(ref code) = popped_code {
            guard.list2.push(code.clone());
            if guard.list1.is_empty() {
                cycle_queue_if_needed(&mut guard);
            }
        }
        pre_snapshot = guard.clone();
    }

    let Some(code) = popped_code else {
        return Ok(CodeQueueUpdate {
            list1: pre_snapshot.list1,
            list2: pre_snapshot.list2,
            initial_batch: pre_snapshot.initial_batch,
            active_code: None,
        });
    };

    let mode = paste_mode.unwrap_or_else(|| "ctrl_v_safe".to_string());
    let after_key = after_paste_key.unwrap_or_else(|| "None".to_string());

    if !send_ctrl_v || mode != "type_text" {
        app.clipboard()
            .write_text(code.clone())
            .map_err(|err| format!("Failed to write clipboard: {err}"))?;
    }

    if send_ctrl_v {
        if let Some(window) = app.get_webview_window("main") {
            let _ = set_window_click_through(&window, true);
        }
        let code_for_type = code.clone();
        let mode_clone = mode.clone();
        let after_key_clone = after_key.clone();
        tauri::async_runtime::spawn_blocking(move || -> Result<(), String> {
            let _ = input::restore_external_foreground_window();
            let mut never_cancel = |ms: u64| -> bool {
                if ms > 0 {
                    std::thread::sleep(Duration::from_millis(ms));
                }
                true
            };

            if mode_clone == "type_text" {
                let _ = input::type_text_interruptible(&code_for_type, &mut never_cancel)?;
            } else {
                std::thread::sleep(Duration::from_millis(input::timing::CLIPBOARD_SETTLE_MS));
                let _ = input::send_paste_ctrl_v_safe(&mut never_cancel)?;
            }

            if !input::is_none_key_combo(&after_key_clone) {
                std::thread::sleep(Duration::from_millis(input::timing::AFTER_PASTE_KEY_DELAY_MS));
                let _ = input::send_key_combo(
                    &after_key_clone,
                    input::timing::AFTER_PASTE_KEY_DELAY_MS,
                    &mut never_cancel,
                )?;
            }
            Ok(())
        })
        .await
        .map_err(|err| format!("Paste task failed: {err}"))??;
    }

    let _ = storage::save_code_queue(&app, &pre_snapshot);
    logger::append_log(
        &app,
        "INFO",
        &format!(
            "Manual paste ({mode}) code {code} (List1: {}, List2: {})",
            pre_snapshot.list1.len(),
            pre_snapshot.list2.len()
        ),
    );

    Ok(CodeQueueUpdate {
        list1: pre_snapshot.list1,
        list2: pre_snapshot.list2,
        initial_batch: pre_snapshot.initial_batch,
        active_code: Some(code),
    })
}

/// Execute the provided macro step sequence on a worker thread with progress events.
#[tauri::command]
fn execute_sequence(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    sequence: Vec<MacroStep>,
    run_mode: String,
    code_queue: CodeQueueState,
    repeat_after_cycle: bool,
) -> Result<bool, String> {
    spawn_playback_worker(
        app,
        window,
        Arc::clone(&state.playback),
        Arc::clone(&state.code_queue),
        Arc::clone(&state.is_recording),
        sequence,
        run_mode,
        code_queue,
        repeat_after_cycle,
    )
}

/// Pause the running playback worker.
#[tauri::command]
fn pause_playback(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    let Some(run_id) = state.playback.pause_run() else {
        return Ok(false);
    };
    let _ = app.emit(
        "playback-state",
        PlaybackStateEvent {
            status: PlaybackStatus::Paused,
            run_id,
        },
    );
    logger::append_log(&app, "INFO", &format!("Playback paused by user (runId={run_id})"));
    Ok(true)
}

/// Resume a paused playback worker, optionally applying edits made while paused.
#[tauri::command]
fn resume_playback(
    app: AppHandle,
    state: State<'_, AppState>,
    updated_sequence: Option<Vec<MacroStep>>,
    updated_queue: Option<CodeQueueState>,
    updated_repeat: Option<bool>,
) -> Result<bool, String> {
    if let Some(queue) = updated_queue {
        if let Ok(mut guard) = state.code_queue.lock() {
            *guard = queue.clone();
            let _ = storage::save_code_queue(&app, &guard);
        }
    }
    let Some(run_id) = state.playback.resume_run(updated_sequence, updated_repeat) else {
        return Ok(false);
    };
    let _ = app.emit(
        "playback-state",
        PlaybackStateEvent {
            status: PlaybackStatus::Running,
            run_id,
        },
    );
    logger::append_log(&app, "INFO", &format!("Playback resumed by user (runId={run_id})"));
    Ok(true)
}

/// Immediately stop the active playback worker and release modifier keys.
#[tauri::command]
fn stop_playback(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    let (was_active, old_run_id) = state.playback.stop_run();
    input::release_all_modifiers();
    let _ = set_window_click_through(&window, true);
    if was_active {
        let _ = app.emit(
            "playback-state",
            PlaybackStateEvent {
                status: PlaybackStatus::Idle,
                run_id: old_run_id,
            },
        );
        let _ = app.emit(
            "playback-done",
            PlaybackDoneEvent { run_id: old_run_id },
        );
        logger::append_log(&app, "INFO", &format!("Playback stopped immediately (runId={old_run_id})"));
    }
    Ok(was_active)
}

/// Freeze the current overlay monitor pixels into RAM for Spotlight, Annotation, OCR, and Pin.
/// When triggered while minimized or hidden, captures the active monitor cleanly BEFORE unminimizing.
#[tauri::command]
async fn begin_ocr_snapshot(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<ocr::OcrSnapshotMeta, String> {
    let is_minimized = window.is_minimized().unwrap_or(false);
    let is_visible = window.is_visible().unwrap_or(true);
    let raw_origin = window.inner_position().or_else(|_| window.outer_position()).ok();
    let raw_size = window.inner_size().or_else(|_| window.outer_size()).ok();
    let raw_scale = window.scale_factor().unwrap_or(1.0);

    let offscreen_or_tiny = match (raw_origin, raw_size) {
        (Some(o), Some(s)) => {
            o.x <= -10_000 || o.y <= -10_000 || s.width < 200 || s.height < 200
        }
        _ => true,
    };

    let (phys_x, phys_y, phys_w, phys_h, safe_scale) = if is_minimized || !is_visible || offscreen_or_tiny {
        if let Some(bounds) = resolve_target_monitor_rect(&window) {
            bounds
        } else {
            #[cfg(target_os = "windows")]
            {
                let (vx, vy, vw, vh) = ocr::virtual_screen_bounds();
                (vx, vy, vw.max(4), vh.max(4), if raw_scale > 0.0 { raw_scale } else { 1.0 })
            }
            #[cfg(not(target_os = "windows"))]
            {
                return Err("Không thể xác định kích thước màn hình khi cửa sổ đang thu nhỏ.".to_string());
            }
        }
    } else {
        let origin = raw_origin.ok_or_else(|| "Failed to read window position".to_string())?;
        let size = raw_size.ok_or_else(|| "Failed to read window size".to_string())?;
        (
            origin.x,
            origin.y,
            (size.width as i32).max(4),
            (size.height as i32).max(4),
            if raw_scale > 0.0 { raw_scale } else { 1.0 },
        )
    };

    let snapshot_cache = Arc::clone(&state.ocr_snapshot);

    let captured = tauri::async_runtime::spawn_blocking(move || {
        ocr::capture_screen_region_bgra(phys_x, phys_y, phys_w, phys_h)
    })
    .await
    .map_err(|err| format!("Snapshot capture task failed: {err}"))??;

    let width = captured.width;
    let height = captured.height;
    let snapshot_id = snapshot_cache.store(captured);
    let was_minimized = is_minimized || !is_visible;
    logger::append_log(
        &app,
        "INFO",
        &format!(
            "OCR snapshot captured in RAM ({width}x{height} @ {phys_x},{phys_y}, minimized={was_minimized}, id={snapshot_id})"
        ),
    );

    Ok(ocr::OcrSnapshotMeta {
        snapshot_id,
        width,
        height,
        origin_x: phys_x,
        origin_y: phys_y,
        scale_factor: safe_scale,
        logical_width: (width as f64) / safe_scale,
        logical_height: (height as f64) / safe_scale,
        was_minimized,
    })
}

/// Install a missing Windows OCR language pack (e.g. `vi-VN`) and refresh available recognizers.
#[tauri::command]
async fn install_windows_ocr_pack(
    app: AppHandle,
    language_tag: String,
) -> Result<Vec<String>, String> {
    logger::append_log(
        &app,
        "INFO",
        &format!("User requested Windows OCR pack install for {language_tag}"),
    );
    let tag_clone = language_tag.clone();
    let data_dir = app.path().app_data_dir().ok();
    let result = tauri::async_runtime::spawn_blocking(move || {
        ocr::install_windows_ocr_pack(&tag_clone, data_dir.as_ref())
    })
    .await
    .map_err(|err| format!("Tác vụ cài gói OCR thất bại: {err}"))?;

    match &result {
        Ok(langs) => logger::append_log(
            &app,
            "INFO",
            &format!("Installed Windows OCR pack {language_tag}; available={langs:?}"),
        ),
        Err(err) => logger::append_log(
            &app,
            "ERROR",
            &format!("Failed to install Windows OCR pack {language_tag}: {err}"),
        ),
    }

    result
}

/// Stream the frozen RAM snapshot as binary 24-bit BMP (zero temp disk files, zero base64 bloat).
#[tauri::command]
fn get_ocr_snapshot_bytes(
    state: State<'_, AppState>,
    snapshot_id: Option<String>,
) -> Result<tauri::ipc::Response, String> {
    let bmp = state
        .ocr_snapshot
        .encode_snapshot_bmp(snapshot_id.as_deref())?;
    Ok(tauri::ipc::Response::new(bmp))
}

/// Free the in-memory freeze-frame snapshot once snipping closes.
#[tauri::command]
fn clear_ocr_snapshot(state: State<'_, AppState>) -> Result<(), String> {
    state.ocr_snapshot.clear();
    Ok(())
}

/// Immediately cancel an active (or queued) OCR run by `runId` and kill its worker process.
#[tauri::command]
fn cancel_ocr_run(
    app: AppHandle,
    state: State<'_, AppState>,
    run_id: String,
) -> Result<bool, String> {
    let was_active = state.ocr_registry.cancel_run(&run_id);
    logger::append_log(
        &app,
        "INFO",
        &format!("OCR cancel requested (runId={run_id}, wasActive={was_active})"),
    );
    Ok(was_active)
}

/// Write raw binary RGBA8 pixels (`[width u32 LE][height u32 LE][rgba bytes...]`)
/// directly to the OS clipboard — zero JSON array / zero Base64 overhead.
#[tauri::command]
fn copy_image_bytes(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let raw = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes,
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("copy_image_bytes yêu cầu dữ liệu nhị phân (InvokeBody::Raw).".to_string());
        }
    };
    let (width, height, rgba) = pin::decode_raw_rgba_payload(raw)?;
    let image = tauri::image::Image::new_owned(rgba, width, height);
    app.clipboard()
        .write_image(&image)
        .map_err(|err| format!("Không thể copy ảnh vào clipboard: {err}"))?;
    logger::append_log(
        &app,
        "INFO",
        &format!("Copied raw image ({width}x{height}) to clipboard"),
    );
    Ok(())
}

/// Atomically create a standalone always-on-top Pin window from raw binary payload
/// `[header_len u32 LE][UTF-8 JSON header][optional PNG bytes...]` (zero Base64 IPC).
#[tauri::command]
fn create_pin(
    app: AppHandle,
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<pin::PinItem, String> {
    let raw = match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => bytes,
        tauri::ipc::InvokeBody::Json(_) => {
            return Err("create_pin yêu cầu dữ liệu nhị phân (InvokeBody::Raw).".to_string());
        }
    };
    let (header, image_png) = pin::decode_create_pin_payload(raw)?;
    let item = pin::PinItem {
        id: String::new(),
        has_image: image_png.is_some(),
        text: header.text,
        width: header.width,
        height: header.height,
        x: header.x,
        y: header.y,
        always_on_top: header.always_on_top,
        initial_view: header.initial_view,
        native_window: false,
        created_at: 0,
    };
    let created = pin::create_pin_window(&app, Arc::clone(&state.pin_store), item, image_png)?;
    logger::append_log(
        &app,
        "INFO",
        &format!(
            "Created pin (id={}, hasImage={}, native={})",
            created.id, created.has_image, created.native_window
        ),
    );
    Ok(created)
}

/// Stream raw binary PNG bytes for a pinned window (zero Base64 / JSON bloat).
#[tauri::command]
fn get_pin_image_bytes(
    state: State<'_, AppState>,
    id: String,
) -> Result<tauri::ipc::Response, String> {
    let png = state
        .pin_store
        .get_image_png(&id)
        .ok_or_else(|| "Không có ảnh nhị phân cho cửa sổ ghim này.".to_string())?;
    Ok(tauri::ipc::Response::new(png))
}

#[tauri::command]
fn get_pin_item(state: State<'_, AppState>, id: String) -> Result<Option<pin::PinItem>, String> {
    Ok(state.pin_store.get(&id))
}

#[tauri::command]
fn update_pin_always_on_top(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
    always_on_top: bool,
) -> Result<(), String> {
    pin::set_pin_always_on_top(&app, &state.pin_store, &id, always_on_top)
}

#[tauri::command]
fn close_pin(app: AppHandle, state: State<'_, AppState>, id: String) -> Result<(), String> {
    pin::close_pin_window(&app, &state.pin_store, &id)
}

/// Relay codes extracted in a standalone Pin window back to the `main` overlay's List 1.
#[tauri::command]
fn pin_append_codes_to_list1(app: AppHandle, codes: Vec<String>) -> Result<(), String> {
    if codes.is_empty() {
        return Ok(());
    }
    app.emit_to("main", "pin-append-codes", codes)
        .map_err(|err| format!("Không thể gửi mã từ Pin về List 1: {err}"))
}

/// Capture a logical viewport rectangle (from frozen RAM snapshot when available, or live screen)
/// and run cancellable strip-based OCR emitting `ocr-progress` events.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn capture_screen_text(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    language: Option<String>,
    run_id: Option<String>,
    use_snapshot: Option<bool>,
) -> Result<ocr::OcrCaptureResult, String> {
    let origin = window
        .inner_position()
        .or_else(|_| window.outer_position())
        .map_err(|err| format!("Failed to read window position: {err}"))?;
    let scale = window
        .scale_factor()
        .map_err(|err| format!("Failed to read window scale factor: {err}"))?;
    let safe_scale = if scale > 0.0 { scale } else { 1.0 };

    let phys_x = (origin.x as f64 + x * safe_scale).round() as i32;
    let phys_y = (origin.y as f64 + y * safe_scale).round() as i32;
    let phys_w = (width * safe_scale).round().max(1.0) as i32;
    let phys_h = (height * safe_scale).round().max(1.0) as i32;
    let lang_for_task = language.clone();
    let effective_run_id = run_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            let ts = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis())
                .unwrap_or(0);
            format!("ocr_{ts}")
        });
    let prefer_snapshot = use_snapshot.unwrap_or(true);
    let cache_dir = app.path().app_data_dir().ok().map(|d| d.join("cache"));
    let registry = Arc::clone(&state.ocr_registry);
    let snapshot_cache = Arc::clone(&state.ocr_snapshot);
    let app_for_task = app.clone();
    let run_id_for_task = effective_run_id.clone();

    logger::append_log(
        &app,
        "INFO",
        &format!(
            "OCR requested (runId={effective_run_id}, rect={phys_x},{phys_y},{phys_w}x{phys_h}, lang={}, snapshot={prefer_snapshot})",
            language.as_deref().unwrap_or("auto")
        ),
    );

    let result = tauri::async_runtime::spawn_blocking(move || {
        let _ = app_for_task.emit(
            "ocr-progress",
            ocr::OcrProgressEvent {
                run_id: run_id_for_task.clone(),
                phase: ocr::OcrProgressPhase::Capturing,
                current_strip: 0,
                total_strips: 0,
                percent: 8,
                message: "Đang cắt vùng ảnh trên RAM...".to_string(),
                partial_lines: Vec::new(),
                language: None,
            },
        );

        let crop = if prefer_snapshot {
            match snapshot_cache.crop(phys_x, phys_y, phys_w as u32, phys_h as u32) {
                Some(Ok(img)) => img,
                Some(Err(_)) | None => {
                    ocr::capture_screen_region_bgra(phys_x, phys_y, phys_w, phys_h)?
                }
            }
        } else {
            ocr::capture_screen_region_bgra(phys_x, phys_y, phys_w, phys_h)?
        };

        let transform = ocr::ViewportTransform {
            origin_x: origin.x,
            origin_y: origin.y,
            scale_factor: safe_scale,
            region_phys_x: crop.origin_x,
            region_phys_y: crop.origin_y,
        };

        ocr::run_ocr_with_progress(
            crop,
            transform,
            lang_for_task.as_deref(),
            run_id_for_task,
            cache_dir.as_ref(),
            registry,
            |progress| {
                let _ = app_for_task.emit("ocr-progress", progress);
            },
        )
    })
    .await
    .map_err(|err| format!("OCR task failed: {err}"))?;

    match &result {
        Ok(res) => logger::append_log(
            &app,
            "INFO",
            &format!(
                "OCR succeeded (runId={effective_run_id}, chars={}, lines={}, words={}, strips={}, lang={}, status={:?}, {}ms)",
                res.text.chars().count(),
                res.lines.len(),
                res.words.len(),
                res.strip_count,
                res.language,
                res.engine_status,
                res.elapsed_ms
            ),
        ),
        Err(err) if err == "CANCELLED" => logger::append_log(
            &app,
            "INFO",
            &format!("OCR cancelled (runId={effective_run_id})"),
        ),
        Err(err) => logger::append_log(
            &app,
            "ERROR",
            &format!("OCR failed (runId={effective_run_id}): {err}"),
        ),
    }

    result
}

/// Prompt the user to save a macro sequence as formatted JSON.
#[tauri::command]
async fn save_macro(app: AppHandle, steps: Vec<MacroStep>) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let macros_dir = macros_directory(&app)?;
        let selected = app
            .dialog()
            .file()
            .set_title("Lưu Macro")
            .set_directory(&macros_dir)
            .set_file_name("macro.json")
            .add_filter("JSON Files", &["json"])
            .blocking_save_file();

        let Some(file_path) = selected else {
            return Ok(None);
        };

        let path = file_path
            .into_path()
            .map_err(|err| format!("Invalid save path: {err}"))?;
        let content = serde_json::to_string_pretty(&steps)
            .map_err(|err| format!("Failed to serialize macro steps: {err}"))?;
        std::fs::write(&path, content)
            .map_err(|err| format!("Failed to write macro file: {err}"))?;
        let saved = path.to_string_lossy().into_owned();
        logger::append_log(
            &app,
            "INFO",
            &format!("Saved macro ({} steps) to {saved}", steps.len()),
        );

        Ok(Some(saved))
    })
    .await
    .map_err(|err| format!("Save macro task failed: {err}"))?
}

/// Prompt the user to load a macro sequence from a JSON file.
#[tauri::command]
async fn load_macro(app: AppHandle) -> Result<Option<Vec<MacroStep>>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let macros_dir = macros_directory(&app)?;
        let selected = app
            .dialog()
            .file()
            .set_title("Tải Macro")
            .set_directory(&macros_dir)
            .add_filter("JSON Files", &["json"])
            .blocking_pick_file();

        let Some(file_path) = selected else {
            return Ok(None);
        };

        let path = file_path
            .into_path()
            .map_err(|err| format!("Invalid file path: {err}"))?;
        let data = std::fs::read_to_string(&path)
            .map_err(|err| format!("Failed to read macro file: {err}"))?;
        let steps: Vec<MacroStep> = serde_json::from_str(&data)
            .map_err(|err| format!("Invalid macro JSON format: {err}"))?;
        logger::append_log(
            &app,
            "INFO",
            &format!("Loaded macro ({} steps) from {}", steps.len(), path.display()),
        );

        Ok(Some(steps))
    })
    .await
    .map_err(|err| format!("Load macro task failed: {err}"))?
}

/// Build and run the Tauri v2 application.
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .manage(AppState::default())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_os::init())
        .setup(|app| {
            logger::append_log(app.handle(), "INFO", "Application started");
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_ignore_cursor_events(true);
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            set_click_through,
            begin_text_snip,
            minimize_main_window,
            begin_ocr_snapshot,
            install_windows_ocr_pack,
            get_ocr_snapshot_bytes,
            clear_ocr_snapshot,
            cancel_ocr_run,
            copy_image_bytes,
            create_pin,
            get_pin_item,
            get_pin_image_bytes,
            update_pin_always_on_top,
            close_pin,
            pin_append_codes_to_list1,
            get_cursor_viewport_pos,
            get_log_file_path,
            get_elevation_status,
            relaunch_as_admin,
            load_app_settings,
            save_app_settings,
            load_layout_config,
            save_layout_config,
            get_macro_history_path,
            load_macro_history,
            save_macro_history,
            export_macro_history,
            import_macro_history,
            load_code_queue_state,
            save_code_queue_state,
            queue_step_back_one,
            queue_reset_from_index,
            queue_reset_batch,
            start_recording,
            stop_recording,
            record_click,
            paste_next_from_queue,
            execute_sequence,
            pause_playback,
            resume_playback,
            stop_playback,
            capture_screen_text,
            save_macro,
            load_macro
        ]);

    match builder.build(tauri::generate_context!()) {
        Ok(app) => {
            app.run(|_handle, event| {
                if matches!(event, tauri::RunEvent::Exit) {
                    ocr::shutdown_warm_worker();
                }
            });
        }
        Err(err) => {
            eprintln!("Error running Coordinate Auto-Clicker: {err}");
        }
    }
}
