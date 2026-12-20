use serde::{Deserialize, Serialize};
use std::fs::{copy, create_dir_all, read_to_string, remove_file, rename, File};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Manager};

static STORAGE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();
static TMP_SEQ: AtomicU64 = AtomicU64::new(0);

fn storage_mutex() -> &'static Mutex<()> {
    STORAGE_LOCK.get_or_init(|| Mutex::new(()))
}

struct TempFileGuard(PathBuf);
impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if self.0.exists() {
            let _ = remove_file(&self.0);
        }
    }
}

fn backup_path_for(path: &Path) -> PathBuf {
    let mut name = path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_default();
    name.push(".bak");
    path.with_file_name(name)
}

fn temp_path_for(path: &Path) -> PathBuf {
    let pid = std::process::id();
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let mut name = path
        .file_name()
        .map(|n| n.to_os_string())
        .unwrap_or_default();
    name.push(format!(".tmp.{pid}.{seq}"));
    path.with_file_name(name)
}

/// Atomically persist JSON via sibling temp file -> `sync_all` -> `.bak` backup -> `rename`.
pub fn write_json_atomic<T: Serialize>(
    path: &Path,
    value: &T,
    pretty: bool,
) -> Result<(), String> {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data.json");
    let content = if pretty {
        serde_json::to_vec_pretty(value)
    } else {
        serde_json::to_vec(value)
    }
    .map_err(|err| format!("Failed to serialize {name}: {err}"))?;

    let _guard = storage_mutex()
        .lock()
        .map_err(|_| "Storage write lock poisoned".to_string())?;

    if let Some(parent) = path.parent() {
        create_dir_all(parent)
            .map_err(|err| format!("Failed to create storage directory: {err}"))?;
    }

    let tmp_path = temp_path_for(path);
    let tmp_guard = TempFileGuard(tmp_path.clone());
    {
        let mut file = File::create(&tmp_path)
            .map_err(|err| format!("Failed to create temp file for {name}: {err}"))?;
        file.write_all(&content)
            .map_err(|err| format!("Failed to write temp file for {name}: {err}"))?;
        file.sync_all()
            .map_err(|err| format!("Failed to sync temp file for {name}: {err}"))?;
    }

    // Keep last valid version as `<file>.bak` for crash/corruption recovery.
    if path.exists() {
        if let Ok(existing) = read_to_string(path) {
            if serde_json::from_str::<serde_json::Value>(&existing).is_ok() {
                let _ = copy(path, backup_path_for(path));
            }
        }
    }

    let mut last_err = None;
    for attempt in 0..3 {
        match rename(&tmp_path, path) {
            Ok(()) => {
                std::mem::forget(tmp_guard);
                return Ok(());
            }
            Err(err) => {
                let retryable = matches!(err.raw_os_error(), Some(5) | Some(32));
                last_err = Some(err);
                if retryable && attempt < 2 {
                    std::thread::sleep(std::time::Duration::from_millis(15));
                    continue;
                }
                break;
            }
        }
    }

    Err(format!(
        "Failed to finalize atomic write for {name}: {}",
        last_err
            .map(|e| e.to_string())
            .unwrap_or_else(|| "unknown error".to_string())
    ))
}

/// Read JSON from `path`, falling back to `<file>.bak` when primary file is corrupted.
/// Returns `Ok(Some((value, recovered_from_backup)))` or `Ok(None)` when missing.
pub fn read_json_with_backup<T: for<'de> Deserialize<'de>>(
    path: &Path,
) -> Result<Option<(T, bool)>, String> {
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("data.json");

    let primary_err = if path.exists() {
        match read_to_string(path) {
            Ok(content) => match serde_json::from_str::<T>(&content) {
                Ok(parsed) => return Ok(Some((parsed, false))),
                Err(err) => Some(format!("Invalid JSON in {name}: {err}")),
            },
            Err(err) => Some(format!("Failed to read {name}: {err}")),
        }
    } else {
        None
    };

    let bak = backup_path_for(path);
    if bak.exists() {
        if let Ok(content) = read_to_string(&bak) {
            if let Ok(parsed) = serde_json::from_str::<T>(&content) {
                return Ok(Some((parsed, true)));
            }
        }
    }

    match primary_err {
        Some(err) => Err(err),
        None => Ok(None),
    }
}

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
    match read_json_with_backup::<T>(&path)? {
        Some((value, recovered)) => {
            if recovered {
                crate::logger::append_log(
                    app,
                    "WARN",
                    &format!("Recovered {filename} from .bak backup after primary read/parse error"),
                );
            }
            Ok(value)
        }
        None => Ok(T::default()),
    }
}

fn save_json<T: Serialize>(
    app: &AppHandle,
    filename: &str,
    value: &T,
    pretty: bool,
) -> Result<(), String> {
    let path = ensure_app_data_dir(app)?.join(filename);
    write_json_atomic(&path, value, pretty)
}

pub fn load_settings(app: &AppHandle) -> Result<AppSettings, String> {
    load_json_or_default(app, "settings.json")
}

pub fn save_settings(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    save_json(app, "settings.json", settings, true)
}

pub fn load_layout(app: &AppHandle) -> Result<LayoutConfig, String> {
    let path = ensure_app_data_dir(app)?.join("layout.json");
    if let Some((mut config, recovered)) = read_json_with_backup::<LayoutConfig>(&path)? {
        if recovered {
            crate::logger::append_log(
                app,
                "WARN",
                "Recovered layout.json from .bak backup after primary read/parse error",
            );
        }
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
    save_json(app, "layout.json", &normalized, true)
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
    let pretty = queue.list1.len() + queue.list2.len() <= 50;
    save_json(app, "code_queue.json", queue, pretty)
}

pub fn macro_history_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(ensure_app_data_dir(app)?.join("macro_history.json"))
}

pub fn load_macro_history(app: &AppHandle) -> Result<Vec<MacroHistoryItem>, String> {
    load_json_or_default(app, "macro_history.json")
}

pub fn save_macro_history(app: &AppHandle, items: &[MacroHistoryItem]) -> Result<(), String> {
    let pretty = items.len() <= 20;
    save_json(app, "macro_history.json", &items, pretty)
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

    fn make_temp_test_dir(tag: &str) -> PathBuf {
        let ts = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("jms_storage_test_{tag}_{ts}"));
        create_dir_all(&dir).expect("temp dir should be created");
        dir
    }

    #[test]
    fn write_json_atomic_roundtrip_and_no_leftover_tmp() {
        let dir = make_temp_test_dir("atomic");
        let path = dir.join("queue.json");
        let q1 = CodeQueueState {
            list1: vec!["111111111111".into()],
            list2: vec![],
            initial_batch: vec!["111111111111".into()],
        };
        write_json_atomic(&path, &q1, true).expect("first atomic write succeeds");

        let q2 = CodeQueueState {
            list1: vec!["222222222222".into()],
            list2: vec!["111111111111".into()],
            initial_batch: vec!["111111111111".into(), "222222222222".into()],
        };
        write_json_atomic(&path, &q2, false).expect("overwrite atomic write succeeds");

        let (loaded, recovered) = read_json_with_backup::<CodeQueueState>(&path)
            .expect("read succeeds")
            .expect("value exists");
        assert!(!recovered);
        assert_eq!(loaded.list1, vec!["222222222222"]);
        assert!(backup_path_for(&path).exists());

        let has_tmp = std::fs::read_dir(&dir)
            .expect("read_dir ok")
            .filter_map(|e| e.ok())
            .any(|e| e.file_name().to_string_lossy().contains(".tmp."));
        assert!(!has_tmp, "no .tmp.* file should remain after atomic rename");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn read_json_recovers_from_backup_when_primary_corrupted() {
        let dir = make_temp_test_dir("bak");
        let path = dir.join("settings.json");
        let s1 = AppSettings {
            run_mode: "code_paste".to_string(),
            ..AppSettings::default()
        };
        let s2 = AppSettings {
            run_mode: "click".to_string(),
            ..AppSettings::default()
        };
        write_json_atomic(&path, &s1, true).expect("s1 write");
        write_json_atomic(&path, &s2, true).expect("s2 write (creates .bak with s1)");

        std::fs::write(&path, "{corrupted-json").expect("corrupt primary");

        let (loaded, recovered) = read_json_with_backup::<AppSettings>(&path)
            .expect("should recover from .bak")
            .expect("value exists");
        assert!(recovered);
        assert_eq!(loaded.run_mode, "code_paste");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
