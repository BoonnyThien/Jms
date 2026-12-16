use serde::{Deserialize, Serialize};
use std::fs::{create_dir_all, read_to_string, write};
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

/// Floating widget screen coordinates.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Point2D {
    pub x: f64,
    pub y: f64,
}

/// Configurable global keyboard shortcuts.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HotkeyBindings {
    pub play_pause: String,
    pub emergency_stop: String,
    pub toggle_record: String,
    pub toggle_mode: String,
    pub paste_next: String,
}

impl Default for HotkeyBindings {
    fn default() -> Self {
        Self {
            play_pause: "F8".to_string(),
            emergency_stop: "F9".to_string(),
            toggle_record: "F7".to_string(),
            toggle_mode: "F6".to_string(),
            paste_next: "F10".to_string(),
        }
    }
}

/// Persisted user preferences stored under `app_data_dir()/settings.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct AppSettings {
    pub run_mode: String, // "click" | "code_paste"
    pub fab_compact: bool,
    pub fab_pos: Point2D,
    pub panel_open: bool,
    pub code_list_pos: Point2D,
    pub repeat_after_cycle: bool,
    pub hotkeys: HotkeyBindings,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            run_mode: "click".to_string(),
            fab_compact: false,
            fab_pos: Point2D { x: 16.0, y: 16.0 },
            panel_open: true,
            code_list_pos: Point2D { x: 452.0, y: 76.0 },
            repeat_after_cycle: false,
            hotkeys: HotkeyBindings::default(),
        }
    }
}

/// Dual-list 12-digit code queue persisted under `app_data_dir()/code_queue.json`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CodeQueueState {
    pub list1: Vec<String>,
    pub list2: Vec<String>,
}

fn ensure_app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("Failed to resolve app data directory: {err}"))?;
    create_dir_all(&dir)
        .map_err(|err| format!("Failed to create app data directory: {err}"))?;
    Ok(dir)
}

fn load_json_or_default<T: for<'de> Deserialize<'de> + Default>(
    app: &AppHandle,
    filename: &str,
) -> Result<T, String> {
    let path = ensure_app_data_dir(app)?.join(filename);
    if !path.exists() {
        return Ok(T::default());
    }
    let content =
        read_to_string(&path).map_err(|err| format!("Failed to read {filename}: {err}"))?;
    serde_json::from_str::<T>(&content)
        .map_err(|err| format!("Invalid JSON in {filename}: {err}"))
}

fn save_json<T: Serialize>(app: &AppHandle, filename: &str, value: &T) -> Result<(), String> {
    let path = ensure_app_data_dir(app)?.join(filename);
    let content = serde_json::to_string_pretty(value)
        .map_err(|err| format!("Failed to serialize {filename}: {err}"))?;
    write(&path, content).map_err(|err| format!("Failed to write {filename}: {err}"))
}

pub fn load_settings(app: &AppHandle) -> Result<AppSettings, String> {
    load_json_or_default(app, "settings.json")
}

pub fn save_settings(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    save_json(app, "settings.json", settings)
}

pub fn load_code_queue(app: &AppHandle) -> Result<CodeQueueState, String> {
    load_json_or_default(app, "code_queue.json")
}

pub fn save_code_queue(app: &AppHandle, queue: &CodeQueueState) -> Result<(), String> {
    save_json(app, "code_queue.json", queue)
}
