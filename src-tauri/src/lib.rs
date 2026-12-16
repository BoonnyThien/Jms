mod input;
mod logger;

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

/// A single click step in a recorded or edited macro sequence.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MacroStep {
    pub step: usize,
    pub x: i32,
    pub y: i32,
    pub delay: u64,
}

/// Playback progress payload emitted to the frontend.
#[derive(Debug, Clone, Serialize)]
pub struct PlaybackProgress {
    pub current: usize,
    pub total: usize,
}

/// Cursor coordinates in logical viewport pixels relative to the overlay window.
#[derive(Debug, Clone, Serialize)]
pub struct ViewportPoint {
    pub x: f64,
    pub y: f64,
}

/// Shared runtime flags for recording and playback lifecycle.
pub struct AppState {
    is_recording: Arc<AtomicBool>,
    is_playing: Arc<AtomicBool>,
    stop_requested: Arc<AtomicBool>,
}

impl Default for AppState {
    fn default() -> Self {
        Self {
            is_recording: Arc::new(AtomicBool::new(false)),
            is_playing: Arc::new(AtomicBool::new(false)),
            stop_requested: Arc::new(AtomicBool::new(false)),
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

fn sleep_interruptible(total_ms: u64, stop_requested: &AtomicBool) -> bool {
    let slice = Duration::from_millis(20);
    let mut remaining = Duration::from_millis(total_ms);

    while !remaining.is_zero() {
        if stop_requested.load(Ordering::SeqCst) {
            return false;
        }
        let step = remaining.min(slice);
        std::thread::sleep(step);
        remaining = remaining.saturating_sub(step);
    }

    !stop_requested.load(Ordering::SeqCst)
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
        logger::append_log(&app, "ERROR", &format!("record_click({x}, {y}) failed: {err}"));
        return Err(err);
    }

    logger::append_log(&app, "INFO", &format!("Recorded click at ({x}, {y})"));

    Ok(Some(MacroStep {
        step: 0,
        x,
        y,
        delay: 500,
    }))
}

/// Execute the provided macro step sequence on a worker thread with progress events.
#[tauri::command]
fn execute_sequence(
    app: AppHandle,
    window: WebviewWindow,
    state: State<'_, AppState>,
    sequence: Vec<MacroStep>,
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

    if let Err(err) = set_window_click_through(&window, true) {
        state.is_playing.store(false, Ordering::SeqCst);
        return Err(err);
    }

    let is_playing = Arc::clone(&state.is_playing);
    let stop_requested = Arc::clone(&state.stop_requested);
    let total = sequence.len();
    logger::append_log(&app, "INFO", &format!("Playback started ({total} steps)"));

    std::thread::spawn(move || {
        for (idx, step) in sequence.iter().enumerate() {
            if stop_requested.load(Ordering::SeqCst) {
                break;
            }

            let _ = app.emit(
                "playback-step",
                PlaybackProgress {
                    current: idx + 1,
                    total,
                },
            );

            if idx > 0 && !sleep_interruptible(step.delay, &stop_requested) {
                break;
            }

            if stop_requested.load(Ordering::SeqCst) {
                break;
            }

            if let Err(err) = input::click_at(step.x, step.y) {
                logger::append_log(
                    &app,
                    "ERROR",
                    &format!("Playback click failed at step {}: {err}", idx + 1),
                );
                let _ = app.emit("playback-error", err);
                break;
            }
        }

        is_playing.store(false, Ordering::SeqCst);
        stop_requested.store(false, Ordering::SeqCst);
        let _ = set_window_click_through(&window, true);
        logger::append_log(&app, "INFO", "Playback finished");
        let _ = app.emit("playback-done", ());
    });

    Ok(true)
}

/// Signal the running playback worker to stop.
#[tauri::command]
fn stop_playback(app: AppHandle, state: State<'_, AppState>) -> Result<bool, String> {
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
        logger::append_log(&app, "INFO", &format!("Saved macro ({} steps) to {saved}", steps.len()));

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
        .plugin(tauri_plugin_dialog::init())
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
            start_recording,
            stop_recording,
            record_click,
            execute_sequence,
            stop_playback,
            save_macro,
            load_macro
        ]);

    if let Err(err) = builder.run(tauri::generate_context!()) {
        eprintln!("Error running Coordinate Auto-Clicker: {err}");
    }
}
