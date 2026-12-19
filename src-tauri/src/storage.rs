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
#[serde(default, rename_all = "camelCase")]
pub struct HotkeyBindings {
    pub play_pause: String,
    pub emergency_stop: String,
    pub toggle_record: String,
    pub toggle_mode: String,
    pub paste_next: String,
    pub toggle_ghost: String,
    pub snip_text: String,
}

impl Default for HotkeyBindings {
    fn default() -> Self {
        Self {
            play_pause: "F8".to_string(),
            emergency_stop: "F9".to_string(),
            toggle_record: "F7".to_string(),
            toggle_mode: "F6".to_string(),
            paste_next: "F10".to_string(),
            toggle_ghost: "Ctrl+Shift+G".to_string(),
            snip_text: "Ctrl+Shift+X".to_string(),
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
            code_list_pos: Point2D { x: 472.0, y: 76.0 },
            repeat_after_cycle: false,
            hotkeys: HotkeyBindings::default(),
        }
    }
}

pub fn default_toolbar_order() -> Vec<String> {
    vec![
        "mode".to_string(),
        "play".to_string(),
        "record".to_string(),
        "list".to_string(),
        "snip".to_string(),
        "reset".to_string(),
    ]
}

/// Persisted floating layout, toolbar order, visibility, orientation, and snap settings
/// stored under `app_data_dir()/layout.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct LayoutConfig {
    pub fab_pos: Point2D,
    pub fab_compact: bool,
    pub fab_orientation: String, // "horizontal" | "vertical"
    pub toolbar_order: Vec<String>,
    pub hidden_buttons: Vec<String>,
    pub panel_pos: Point2D,
    pub panel_open: bool,
    pub panel_collapsed: bool,
    pub code_list_pos: Point2D,
    pub code_list_open: bool,
    pub snap_enabled: bool,
    pub ui_size: String, // "standard" | "minimal"
    pub ghost_mode: bool,
}

impl Default for LayoutConfig {
    fn default() -> Self {
        Self {
            fab_pos: Point2D { x: 16.0, y: 16.0 },
            fab_compact: false,
            fab_orientation: "horizontal".to_string(),
            toolbar_order: default_toolbar_order(),
            hidden_buttons: Vec::new(),
            panel_pos: Point2D { x: 16.0, y: 76.0 },
            panel_open: true,
            panel_collapsed: false,
            code_list_pos: Point2D { x: 472.0, y: 76.0 },
            code_list_open: false,
            snap_enabled: true,
            ui_size: "standard".to_string(),
            ghost_mode: false,
        }
    }
}

/// A single saved macro history preset persisted under `app_data_dir()/macro_history.json`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MacroHistoryItem {
    pub id: String,
    pub name: String,
    pub steps: Vec<serde_json::Value>,
    #[serde(default)]
    pub hotkeys: HotkeyBindings,
    #[serde(default)]
    pub updated_at: u64,
}

/// Dual-list 12-digit code queue + original batch snapshot persisted under `app_data_dir()/code_queue.json`.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct CodeQueueState {
    pub list1: Vec<String>,
    pub list2: Vec<String>,
    pub initial_batch: Vec<String>,
}

/// Capture an `initial_batch` snapshot if none exists yet or when starting fresh with an empty `list2`.
pub fn snapshot_initial_batch(queue: &mut CodeQueueState, force_if_list2_empty: bool) {
    if force_if_list2_empty && queue.list2.is_empty() && !queue.list1.is_empty() {
        queue.initial_batch = queue.list1.clone();
        return;
    }

    if queue.initial_batch.is_empty() && (!queue.list1.is_empty() || !queue.list2.is_empty()) {
        let mut combined = queue.list2.clone();
        combined.extend(queue.list1.iter().cloned());
        queue.initial_batch = combined;
    }
}

/// Move the most recently processed code from the end of `list2` back to the front of `list1`.
pub fn step_back_one_code(queue: &mut CodeQueueState) -> bool {
    let Some(last_code) = queue.list2.pop() else {
        return false;
    };
    queue.list1.insert(0, last_code);
    true
}

/// Move codes from `selected_index` through the end of `list2` back to the front of `list1`,
/// preserving earlier completed codes in `list2`.
pub fn reset_from_list2_index(
    queue: &mut CodeQueueState,
    selected_index: usize,
) -> Result<(), String> {
    if selected_index >= queue.list2.len() {
        return Err(format!(
            "Vị trí mã #{} không hợp lệ trong List 2 ({} mã).",
            selected_index + 1,
            queue.list2.len()
        ));
    }

    let mut restored: Vec<String> = queue.list2.drain(selected_index..).collect();
    let existing_list1 = std::mem::take(&mut queue.list1);
    restored.extend(existing_list1);
    queue.list1 = restored;
    Ok(())
}

/// Restore the full code batch back to `list1` and clear `list2`.
pub fn reset_full_batch(queue: &mut CodeQueueState) {
    if !queue.initial_batch.is_empty() {
        queue.list1 = queue.initial_batch.clone();
        queue.list2.clear();
        return;
    }

    let mut combined = std::mem::take(&mut queue.list2);
    combined.extend(std::mem::take(&mut queue.list1));
    queue.initial_batch = combined.clone();
    queue.list1 = combined;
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

pub fn load_layout(app: &AppHandle) -> Result<LayoutConfig, String> {
    let path = ensure_app_data_dir(app)?.join("layout.json");
    if path.exists() {
        let content =
            read_to_string(&path).map_err(|err| format!("Failed to read layout.json: {err}"))?;
        let mut config = serde_json::from_str::<LayoutConfig>(&content)
            .map_err(|err| format!("Invalid JSON in layout.json: {err}"))?;
        normalize_layout(&mut config);
        return Ok(config);
    }

    // Seed initial layout from legacy settings.json fields when upgrading.
    let mut seeded = LayoutConfig::default();
    if let Ok(legacy) = load_settings(app) {
        seeded.fab_pos = legacy.fab_pos;
        seeded.fab_compact = legacy.fab_compact;
        seeded.panel_open = legacy.panel_open;
        seeded.code_list_pos = legacy.code_list_pos;
        seeded.code_list_open = legacy.run_mode == "code_paste";
    }
    normalize_layout(&mut seeded);
    Ok(seeded)
}

pub fn save_layout(app: &AppHandle, layout: &LayoutConfig) -> Result<(), String> {
    let mut normalized = layout.clone();
    normalize_layout(&mut normalized);
    save_json(app, "layout.json", &normalized)
}

fn normalize_layout(layout: &mut LayoutConfig) {
    let valid_ids = default_toolbar_order();
    let mut seen = Vec::with_capacity(valid_ids.len());
    for id in &layout.toolbar_order {
        if valid_ids.contains(id) && !seen.contains(id) {
            seen.push(id.clone());
        }
    }
    for id in valid_ids {
        if !seen.contains(&id) {
            seen.push(id);
        }
    }
    layout.toolbar_order = seen;

    if layout.fab_orientation != "vertical" {
        layout.fab_orientation = "horizontal".to_string();
    }
    if layout.ui_size != "minimal" {
        layout.ui_size = "standard".to_string();
    }
}

pub fn load_code_queue(app: &AppHandle) -> Result<CodeQueueState, String> {
    load_json_or_default(app, "code_queue.json")
}

pub fn save_code_queue(app: &AppHandle, queue: &CodeQueueState) -> Result<(), String> {
    save_json(app, "code_queue.json", queue)
}

pub fn macro_history_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(ensure_app_data_dir(app)?.join("macro_history.json"))
}

pub fn load_macro_history(app: &AppHandle) -> Result<Vec<MacroHistoryItem>, String> {
    load_json_or_default(app, "macro_history.json")
}

pub fn save_macro_history(app: &AppHandle, items: &[MacroHistoryItem]) -> Result<(), String> {
    save_json(app, "macro_history.json", &items)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn step_back_and_reset_from_index_preserve_batch_order() {
        let mut queue = CodeQueueState {
            list1: vec!["004".into(), "005".into()],
            list2: vec!["001".into(), "002".into(), "003".into()],
            initial_batch: vec![
                "001".into(),
                "002".into(),
                "003".into(),
                "004".into(),
                "005".into(),
            ],
        };

        assert!(step_back_one_code(&mut queue));
        assert_eq!(queue.list2, vec!["001", "002"]);
        assert_eq!(queue.list1, vec!["003", "004", "005"]);

        // Select index 0 ("001") in list2 -> moves "001", "002" before list1
        reset_from_list2_index(&mut queue, 0).expect("index 0 should succeed");
        assert!(queue.list2.is_empty());
        assert_eq!(queue.list1, vec!["001", "002", "003", "004", "005"]);
    }

    #[test]
    fn reset_from_middle_keeps_completed_prefix_and_full_reset_restores_initial_batch() {
        let mut queue = CodeQueueState {
            list1: vec!["005".into()],
            list2: vec!["001".into(), "002".into(), "003".into(), "004".into()],
            initial_batch: vec![
                "001".into(),
                "002".into(),
                "003".into(),
                "004".into(),
                "005".into(),
            ],
        };

        reset_from_list2_index(&mut queue, 2).expect("index 2 should succeed");
        assert_eq!(queue.list2, vec!["001", "002"]);
        assert_eq!(queue.list1, vec!["003", "004", "005"]);

        reset_full_batch(&mut queue);
        assert!(queue.list2.is_empty());
        assert_eq!(queue.list1, vec!["001", "002", "003", "004", "005"]);
    }
}
