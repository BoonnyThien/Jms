use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const MAX_ACTIVE_PINS: usize = 8;

/// Payload representing a pinned screenshot crop and/or extracted OCR text.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinItem {
    pub id: String,
    pub image_data_url: Option<String>,
    pub text: String,
    pub width: f64,
    pub height: f64,
    pub x: f64,
    pub y: f64,
    pub always_on_top: bool,
    pub initial_view: String, // "image" | "text"
    #[serde(default)]
    pub native_window: bool,
    pub created_at: u64,
}

/// Bounded in-memory registry for pinned floating windows (`pin-*`).
#[derive(Default)]
pub struct PinStore {
    next_seq: AtomicU64,
    items: Mutex<HashMap<String, PinItem>>,
}

impl PinStore {
    pub fn insert(&self, mut item: PinItem) -> Result<PinItem, String> {
        let mut guard = self
            .items
            .lock()
            .map_err(|_| "Pin store lock poisoned".to_string())?;
        if guard.len() >= MAX_ACTIVE_PINS {
            return Err(format!(
                "Đã đạt giới hạn {MAX_ACTIVE_PINS} cửa sổ Ghim (Pin). Hãy đóng bớt 1 cửa sổ rồi thử lại."
            ));
        }
        let seq = self.next_seq.fetch_add(1, Ordering::Relaxed);
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        item.id = format!("pin-{ts}-{seq}");
        item.created_at = ts;
        guard.insert(item.id.clone(), item.clone());
        Ok(item)
    }

    pub fn get(&self, id: &str) -> Option<PinItem> {
        self.items.lock().ok()?.get(id).cloned()
    }

    pub fn update_native_flag(&self, id: &str, native_window: bool) {
        if let Ok(mut guard) = self.items.lock() {
            if let Some(item) = guard.get_mut(id) {
                item.native_window = native_window;
            }
        }
    }

    pub fn update_always_on_top(&self, id: &str, always_on_top: bool) {
        if let Ok(mut guard) = self.items.lock() {
            if let Some(item) = guard.get_mut(id) {
                item.always_on_top = always_on_top;
            }
        }
    }

    pub fn remove(&self, id: &str) -> Option<PinItem> {
        self.items.lock().ok()?.remove(id)
    }
}

/// Create a lightweight native always-on-top `pin-*` WebviewWindow backed by `PinStore`.
/// If native window creation fails (e.g., restricted Linux Wayland compositor), returns the item
/// with `native_window = false` so the React UI gracefully falls back to an in-overlay `PinnedCard`.
pub fn create_pin_window(
    app: &AppHandle,
    store: Arc<PinStore>,
    item: PinItem,
) -> Result<PinItem, String> {
    let mut stored = store.insert(item)?;
    let win_w = stored.width.clamp(220.0, 960.0) + 24.0;
    let win_h = stored.height.clamp(120.0, 720.0) + 78.0;

    let build_res = WebviewWindowBuilder::new(
        app,
        &stored.id,
        WebviewUrl::App("index.html".into()),
    )
    .title("Jms Pin")
    .decorations(false)
    .transparent(true)
    .always_on_top(stored.always_on_top)
    .skip_taskbar(true)
    .resizable(true)
    .shadow(true)
    .inner_size(win_w, win_h)
    .position(stored.x.max(12.0), stored.y.max(12.0))
    .build();

    match build_res {
        Ok(win) => {
            stored.native_window = true;
            store.update_native_flag(&stored.id, true);
            let cleanup_id = stored.id.clone();
            let cleanup_store = Arc::clone(&store);
            win.on_window_event(move |event| {
                if matches!(event, WindowEvent::Destroyed) {
                    cleanup_store.remove(&cleanup_id);
                }
            });
            Ok(stored)
        }
        Err(_) => {
            // Leave stored item marked non-native so frontend renders PinnedCard fallback inside main overlay.
            stored.native_window = false;
            store.update_native_flag(&stored.id, false);
            Ok(stored)
        }
    }
}

pub fn set_pin_always_on_top(
    app: &AppHandle,
    store: &PinStore,
    id: &str,
    always_on_top: bool,
) -> Result<(), String> {
    store.update_always_on_top(id, always_on_top);
    if let Some(win) = app.get_webview_window(id) {
        win.set_always_on_top(always_on_top)
            .map_err(|err| format!("Không thể cập nhật trạng thái ghim luôn trên cùng: {err}"))?;
    }
    Ok(())
}

pub fn close_pin_window(app: &AppHandle, store: &PinStore, id: &str) -> Result<(), String> {
    store.remove(id);
    if let Some(win) = app.get_webview_window(id) {
        let _ = win.close();
    }
    Ok(())
}
