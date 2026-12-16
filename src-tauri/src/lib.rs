mod input;
mod logger;
mod storage;

use input::ClickKind;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use storage::{AppSettings, CodeQueueState};
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;

fn default_action() -> String {
    "single_click".to_string()
}

fn default_delay() -> u64 {
    500
}

fn default_press_duration() -> u64 {
    60
}

/// A single step in a recorded or edited macro sequence.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct MacroStep {
    pub step: usize,
    pub name: String,
    #[serde(default = "default_action")]
    pub action: String,
    pub x: i32,
    pub y: i32,
    #[serde(default = "default_delay")]
    pub delay: u64,
    #[serde(default = "default_press_duration")]
    pub press_duration: u64,
}

impl Default for MacroStep {
    fn default() -> Self {
        Self {
            step: 0,
            name: String::new(),
            action: default_action(),
            x: 0,
            y: 0,
            delay: default_delay(),
            press_duration: default_press_duration(),
        }
    }
}

/// Playback progress payload emitted to the frontend.
#[derive(Debug, Clone, Serialize)]
pub struct PlaybackProgress {
    pub current: usize,
    pub total: usize,
}

/// Live code-queue update payload emitted during Code Paste mode.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeQueueUpdate {
    pub list1: Vec<String>,
    pub list2: Vec<String>,
    pub active_code: Option<String>,
}

/// Cursor coordinates in logical viewport pixels relative to the overlay window.
#[derive(Debug, Clone, Serialize)]
pub struct ViewportPoint {
    pub x: f64,
    pub y: f64,
}

/// Shared runtime flags and queue state for recording and playback lifecycle.
pub struct AppState {
    is_recording: Arc<AtomicBool>,
    is_playing: Arc<AtomicBool>,
    is_paused: Arc<AtomicBool>,
    stop_requested: Arc<AtomicBool>,
    code_queue: Arc<Mutex<CodeQueueState>>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            is_recording: Arc::new(AtomicBool::new(false)),
            is_playing: Arc::new(AtomicBool::new(false)),
            is_paused: Arc::new(AtomicBool::new(false)),
            stop_requested: Arc::new(AtomicBool::new(false)),
            code_queue: Arc::new(Mutex::new(CodeQueueState::default())),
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

fn wait_while_paused(stop_requested: &AtomicBool, is_paused: &AtomicBool) -> bool {
    while is_paused.load(Ordering::SeqCst) {
        if stop_requested.load(Ordering::SeqCst) {
            return false;
        }
        std::thread::sleep(Duration::from_millis(40));
    }
    !stop_requested.load(Ordering::SeqCst)
}

fn sleep_interruptible(
    total_ms: u64,
    stop_requested: &AtomicBool,
    is_paused: &AtomicBool,
) -> bool {
    let slice = Duration::from_millis(20);
    let mut remaining = Duration::from_millis(total_ms);

    while !remaining.is_zero() {
        if stop_requested.load(Ordering::SeqCst) {
            return false;
        }
        if !wait_while_paused(stop_requested, is_paused) {
            return false;
        }
        let step = remaining.min(slice);
        std::thread::sleep(step);
        remaining = remaining.saturating_sub(step);
    }

    !stop_requested.load(Ordering::SeqCst)
}

fn cycle_queue_if_needed(queue: &mut CodeQueueState) -> bool {
    if queue.list1.is_empty() && !queue.list2.is_empty() {
        queue.list1 = std::mem::take(&mut queue.list2);
        return true;
    }
    false
}

/// Toggle cursor click-through for the overlay window.
#[tauri::command]
fn set_click_through(window: WebviewWindow, ignore: bool) -> Result<(), String> {
    set_window_click_through(&window, ignore)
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

/// Load persisted List 1 / List 2 code queue from `app_data_dir()/code_queue.json`.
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

/// Persist List 1 / List 2 code queue into `app_data_dir()/code_queue.json`.
#[tauri::command]
fn save_code_queue_state(
    app: AppHandle,
    state: State<'_, AppState>,
    queue: CodeQueueState,
) -> Result<(), String> {
    if let Ok(mut guard) = state.code_queue.lock() {
        *guard = queue.clone();
    }
    storage::save_code_queue(&app, &queue)
}

/// Enable recording mode and allow the overlay to capture global clicks.
#[tauri::command]
fn start_recording(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
) -> Result<bool, String> {
    if state.is_playing.load(Ordering::SeqCst) {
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
        std::thread::sleep(Duration::from_millis(30));
        let res = input::click_at(x, y);
        std::thread::sleep(Duration::from_millis(50));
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
        step: 0,
        name: String::new(),
        action: default_action(),
        x,
        y,
        delay: 500,
        press_duration: 60,
    }))
}

/// Pop the next code from List 1, copy to OS clipboard, optionally paste via Ctrl+V,
/// move it to List 2, and cycle List 2 back to List 1 when List 1 empties.
#[tauri::command]
async fn paste_next_from_queue(
    app: AppHandle,
    state: State<'_, AppState>,
    send_ctrl_v: bool,
) -> Result<CodeQueueUpdate, String> {
    let popped_code: Option<String>;
    let snapshot: CodeQueueState;

    {
        let mut guard = state
            .code_queue
            .lock()
            .map_err(|_| "Code queue lock poisoned".to_string())?;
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
        snapshot = guard.clone();
    }

    let Some(code) = popped_code else {
        return Ok(CodeQueueUpdate {
            list1: snapshot.list1,
            list2: snapshot.list2,
            active_code: None,
        });
    };

    app.clipboard()
        .write_text(code.clone())
        .map_err(|err| format!("Failed to write clipboard: {err}"))?;

    if send_ctrl_v {
        tauri::async_runtime::spawn_blocking(|| {
            std::thread::sleep(Duration::from_millis(40));
            input::send_paste_shortcut()
        })
        .await
        .map_err(|err| format!("Paste task failed: {err}"))??;
    }

    let _ = storage::save_code_queue(&app, &snapshot);
    logger::append_log(
        &app,
        "INFO",
        &format!(
            "Manual copy{} code {} (List1: {}, List2: {})",
            if send_ctrl_v { "+paste" } else { "" },
            code,
            snapshot.list1.len(),
            snapshot.list2.len()
        ),
    );

    Ok(CodeQueueUpdate {
        list1: snapshot.list1,
        list2: snapshot.list2,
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
    if sequence.is_empty() || state.is_recording.load(Ordering::SeqCst) {
        return Ok(false);
    }

    if state
        .is_playing
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok(false);
    }

    state.stop_requested.store(false, Ordering::SeqCst);
    state.is_paused.store(false, Ordering::SeqCst);

    if let Ok(mut guard) = state.code_queue.lock() {
        *guard = code_queue;
    }

    if let Err(err) = set_window_click_through(&window, true) {
        state.is_playing.store(false, Ordering::SeqCst);
        return Err(err);
    }

    let is_playing = Arc::clone(&state.is_playing);
    let is_paused = Arc::clone(&state.is_paused);
    let stop_requested = Arc::clone(&state.stop_requested);
    let shared_queue = Arc::clone(&state.code_queue);
    let total = sequence.len();
    let is_code_mode = run_mode == "code_paste";

    logger::append_log(
        &app,
        "INFO",
        &format!("Playback started (mode={run_mode}, steps={total})"),
    );
    let _ = app.emit("playback-state", "running");

    std::thread::spawn(move || {
        'cycle: loop {
            if stop_requested.load(Ordering::SeqCst) {
                break;
            }

            let mut consumed_code_in_pass = false;

            for (idx, step) in sequence.iter().enumerate() {
                if stop_requested.load(Ordering::SeqCst) {
                    break 'cycle;
                }
                if !wait_while_paused(&stop_requested, &is_paused) {
                    break 'cycle;
                }

                let _ = app.emit(
                    "playback-step",
                    PlaybackProgress {
                        current: idx + 1,
                        total,
                    },
                );

                if idx > 0 && !sleep_interruptible(step.delay, &stop_requested, &is_paused) {
                    break 'cycle;
                }

                if stop_requested.load(Ordering::SeqCst) {
                    break 'cycle;
                }

                match step.action.as_str() {
                    "pause_macro" => {
                        is_paused.store(true, Ordering::SeqCst);
                        let _ = app.emit("playback-state", "paused");
                        logger::append_log(
                            &app,
                            "INFO",
                            &format!("Playback paused at step {}", idx + 1),
                        );
                        if !wait_while_paused(&stop_requested, &is_paused) {
                            break 'cycle;
                        }
                        let _ = app.emit("playback-state", "running");
                    }
                    "paste_next_code" => {
                        if !is_code_mode {
                            continue;
                        }

                        let next_code = match shared_queue.lock() {
                            Ok(mut guard) => {
                                if guard.list1.is_empty() {
                                    None
                                } else {
                                    Some(guard.list1.remove(0))
                                }
                            }
                            Err(_) => None,
                        };

                        let Some(code) = next_code else {
                            break;
                        };

                        if let Err(err) = app.clipboard().write_text(code.clone()) {
                            let err_msg = err.to_string();
                            logger::append_log(
                                &app,
                                "ERROR",
                                &format!("Clipboard write failed at step {}: {err_msg}", idx + 1),
                            );
                            let _ = app.emit("playback-error", err_msg);
                            break 'cycle;
                        }

                        if !sleep_interruptible(40, &stop_requested, &is_paused) {
                            break 'cycle;
                        }

                        if let Err(err) = input::send_paste_shortcut() {
                            logger::append_log(
                                &app,
                                "ERROR",
                                &format!("Ctrl+V paste failed at step {}: {err}", idx + 1),
                            );
                            let _ = app.emit("playback-error", err);
                            break 'cycle;
                        }

                        consumed_code_in_pass = true;

                        if let Ok(mut guard) = shared_queue.lock() {
                            guard.list2.push(code.clone());
                            let _ = storage::save_code_queue(&app, &guard);
                            let _ = app.emit(
                                "code-queue-updated",
                                CodeQueueUpdate {
                                    list1: guard.list1.clone(),
                                    list2: guard.list2.clone(),
                                    active_code: Some(code),
                                },
                            );
                        }
                    }
                    other_action => {
                        let kind = ClickKind::from_action(other_action);
                        if let Err(err) =
                            input::perform_click(step.x, step.y, kind, step.press_duration)
                        {
                            logger::append_log(
                                &app,
                                "ERROR",
                                &format!("Playback click failed at step {}: {err}", idx + 1),
                            );
                            let _ = app.emit("playback-error", err);
                            break 'cycle;
                        }
                    }
                }
            }

            if !is_code_mode {
                break;
            }

            let mut should_continue = false;
            if let Ok(mut guard) = shared_queue.lock() {
                if !guard.list1.is_empty() && consumed_code_in_pass {
                    should_continue = true;
                } else if cycle_queue_if_needed(&mut guard) {
                    let count = guard.list1.len();
                    let _ = storage::save_code_queue(&app, &guard);
                    let _ = app.emit(
                        "code-queue-updated",
                        CodeQueueUpdate {
                            list1: guard.list1.clone(),
                            list2: guard.list2.clone(),
                            active_code: None,
                        },
                    );
                    logger::append_log(
                        &app,
                        "INFO",
                        &format!("Code cycle completed: moved {count} codes from List 2 to List 1"),
                    );
                    should_continue = repeat_after_cycle && consumed_code_in_pass;
                }
            }

            if !should_continue || !sleep_interruptible(250, &stop_requested, &is_paused) {
                break;
            }
        }

        is_playing.store(false, Ordering::SeqCst);
        is_paused.store(false, Ordering::SeqCst);
        stop_requested.store(false, Ordering::SeqCst);
        let _ = set_window_click_through(&window, true);
        logger::append_log(&app, "INFO", "Playback finished");
        let _ = app.emit("playback-state", "idle");
        let _ = app.emit("playback-done", ());
    });

    Ok(true)
}

/// Pause the running playback worker.
#[tauri::command]
fn pause_playback(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    if !state.is_playing.load(Ordering::SeqCst) {
        return Ok(false);
    }
    state.is_paused.store(true, Ordering::SeqCst);
    let _ = app.emit("playback-state", "paused");
    logger::append_log(&app, "INFO", "Playback paused by user");
    Ok(true)
}

/// Resume a paused playback worker.
#[tauri::command]
fn resume_playback(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    if !state.is_playing.load(Ordering::SeqCst) {
        return Ok(false);
    }
    state.is_paused.store(false, Ordering::SeqCst);
    let _ = app.emit("playback-state", "running");
    logger::append_log(&app, "INFO", "Playback resumed by user");
    Ok(true)
}

/// Signal the running playback worker to stop.
#[tauri::command]
fn stop_playback(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
    state.is_paused.store(false, Ordering::SeqCst);
    state.stop_requested.store(true, Ordering::SeqCst);
    logger::append_log(&app, "INFO", "Playback stop requested");
    Ok(true)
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
            get_cursor_viewport_pos,
            get_log_file_path,
            load_app_settings,
            save_app_settings,
            load_code_queue_state,
            save_code_queue_state,
            start_recording,
            stop_recording,
            record_click,
            paste_next_from_queue,
            execute_sequence,
            pause_playback,
            resume_playback,
            stop_playback,
            save_macro,
            load_macro
        ]);

    if let Err(err) = builder.run(tauri::generate_context!()) {
        eprintln!("Error running Coordinate Auto-Clicker: {err}");
    }
}
