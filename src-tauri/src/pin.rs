use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

const MAX_ACTIVE_PINS: usize = 8;
const MAX_IMAGE_DIM: u32 = 16_384;

/// Metadata representing a pinned screenshot crop and/or extracted OCR text.
/// Binary PNG image bytes live separately inside `PinStore` to avoid Base64/JSON IPC bloat.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PinItem {
    pub id: String,
    #[serde(default)]
    pub has_image: bool,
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

/// JSON metadata header embedded at the front of raw binary `create_pin` requests.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePinHeader {
    #[serde(default)]
    pub text: String,
    pub width: f64,
    pub height: f64,
    pub x: f64,
    pub y: f64,
    #[serde(default = "default_true")]
    pub always_on_top: bool,
    #[serde(default = "default_initial_view")]
    pub initial_view: String,
}

fn default_true() -> bool {
    true
}

fn default_initial_view() -> String {
    "image".to_string()
}

/// Decode a packed raw binary RGBA8 payload: `[width u32 LE][height u32 LE][rgba bytes...]`.
pub fn decode_raw_rgba_payload(bytes: &[u8]) -> Result<(u32, u32, Vec<u8>), String> {
    if bytes.len() < 8 {
        return Err("Dữ liệu ảnh nhị phân quá ngắn (thiếu header width/height).".to_string());
    }
    let width = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
    let height = u32::from_le_bytes([bytes[4], bytes[5], bytes[6], bytes[7]]);
    if width == 0 || height == 0 || width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM {
        return Err(format!("Kích thước ảnh không hợp lệ ({width}×{height})."));
    }
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|v| v.checked_mul(4))
        .ok_or_else(|| "Kích thước ảnh copy vượt quá giới hạn bộ nhớ.".to_string())?;
    let payload = &bytes[8..];
    if payload.len() != expected {
        return Err(format!(
            "Dữ liệu ảnh RGBA không khớp kích thước ({} != {}).",
            payload.len(),
            expected
        ));
    }
    Ok((width, height, payload.to_vec()))
}

/// Decode a packed raw binary Pin creation payload: `[header_len u32 LE][UTF-8 JSON header][optional PNG bytes...]`.
pub fn decode_create_pin_payload(bytes: &[u8]) -> Result<(CreatePinHeader, Option<Vec<u8>>), String> {
    if bytes.len() < 4 {
        return Err("Dữ liệu tạo Pin quá ngắn.".to_string());
    }
    let header_len = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as usize;
    let header_end = 4usize
        .checked_add(header_len)
        .ok_or_else(|| "Độ dài header Pin tràn số.".to_string())?;
    let header_bytes = bytes
        .get(4..header_end)
        .ok_or_else(|| "Header Pin bị cắt cụt.".to_string())?;
    let header: CreatePinHeader = serde_json::from_slice(header_bytes)
        .map_err(|err| format!("Header JSON tạo Pin không hợp lệ: {err}"))?;
    let image_slice = bytes.get(header_end..).unwrap_or(&[]);
    let image_png = if image_slice.is_empty() {
        None
    } else {
        Some(image_slice.to_vec())
    };
    Ok((header, image_png))
}

struct StoredPin {
    meta: PinItem,
    image_png: Option<Vec<u8>>,
}

/// Bounded in-memory registry for pinned floating windows (`pin-*`) holding binary PNG bytes.
#[derive(Default)]
pub struct PinStore {
    next_seq: AtomicU64,
    items: Mutex<HashMap<String, StoredPin>>,
}

impl PinStore {
    pub fn insert(&self, mut item: PinItem, image_png: Option<Vec<u8>>) -> Result<PinItem, String> {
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
        item.has_image = image_png.is_some();
        let meta = item.clone();
        guard.insert(item.id.clone(), StoredPin { meta: item, image_png });
        Ok(meta)
    }

    pub fn get(&self, id: &str) -> Option<PinItem> {
        self.items.lock().ok()?.get(id).map(|p| p.meta.clone())
    }

    pub fn get_image_png(&self, id: &str) -> Option<Vec<u8>> {
        self.items.lock().ok()?.get(id)?.image_png.clone()
    }

    pub fn update_native_flag(&self, id: &str, native_window: bool) {
        if let Ok(mut guard) = self.items.lock() {
            if let Some(entry) = guard.get_mut(id) {
                entry.meta.native_window = native_window;
            }
        }
    }

    pub fn update_always_on_top(&self, id: &str, always_on_top: bool) {
        if let Ok(mut guard) = self.items.lock() {
            if let Some(entry) = guard.get_mut(id) {
                entry.meta.always_on_top = always_on_top;
            }
        }
    }

    pub fn remove(&self, id: &str) -> Option<PinItem> {
        self.items.lock().ok()?.remove(id).map(|p| p.meta)
    }
}

/// Create a lightweight native always-on-top `pin-*` WebviewWindow backed by binary `PinStore`.
/// If native window creation fails (e.g., restricted Linux Wayland compositor), returns the item
/// with `native_window = false` so the React UI gracefully falls back to an in-overlay `PinnedCard`.
pub fn create_pin_window(
    app: &AppHandle,
    store: Arc<PinStore>,
    item: PinItem,
    image_png: Option<Vec<u8>>,
) -> Result<PinItem, String> {
    let mut stored = store.insert(item, image_png)?;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decode_raw_rgba_payload_validates_header_and_length() {
        assert!(decode_raw_rgba_payload(&[1, 2, 3]).is_err());

        let mut bad_zero = Vec::new();
        bad_zero.extend_from_slice(&0u32.to_le_bytes());
        bad_zero.extend_from_slice(&2u32.to_le_bytes());
        assert!(decode_raw_rgba_payload(&bad_zero).is_err());

        let mut mismatch = Vec::new();
        mismatch.extend_from_slice(&2u32.to_le_bytes());
        mismatch.extend_from_slice(&2u32.to_le_bytes());
        mismatch.extend_from_slice(&[0u8; 8]); // expected 16
        assert!(decode_raw_rgba_payload(&mismatch).is_err());

        let mut valid = Vec::new();
        valid.extend_from_slice(&2u32.to_le_bytes());
        valid.extend_from_slice(&1u32.to_le_bytes());
        valid.extend_from_slice(&[255, 0, 0, 255, 0, 255, 0, 255]);
        let (w, h, rgba) = decode_raw_rgba_payload(&valid).expect("valid payload should decode");
        assert_eq!((w, h), (2, 1));
        assert_eq!(rgba.len(), 8);
    }

    #[test]
    fn pin_store_stores_binary_png_and_enforces_cap() {
        let store = PinStore::default();
        let make_item = || PinItem {
            id: String::new(),
            has_image: false,
            text: "812345678901".to_string(),
            width: 300.0,
            height: 200.0,
            x: 10.0,
            y: 10.0,
            always_on_top: true,
            initial_view: "image".to_string(),
            native_window: false,
            created_at: 0,
        };

        let mut ids = Vec::new();
        for _ in 0..MAX_ACTIVE_PINS {
            let created = store
                .insert(make_item(), Some(vec![137, 80, 78, 71]))
                .expect("should insert within cap");
            assert!(created.has_image);
            assert_eq!(store.get_image_png(&created.id), Some(vec![137, 80, 78, 71]));
            ids.push(created.id);
        }

        assert!(store.insert(make_item(), None).is_err(), "9th pin must fail");
        let removed_id = ids[0].clone();
        assert!(store.remove(&removed_id).is_some());
        assert!(store.get_image_png(&removed_id).is_none());
        assert!(store.insert(make_item(), None).is_ok());
    }

    #[test]
    fn decode_create_pin_payload_splits_header_and_png() {
        let header_json = br#"{"text":"hello","width":320,"height":180,"x":20,"y":30,"alwaysOnTop":true,"initialView":"image"}"#;
        let png = [137u8, 80, 78, 71, 13, 10, 26, 10];
        let mut packet = Vec::new();
        packet.extend_from_slice(&(header_json.len() as u32).to_le_bytes());
        packet.extend_from_slice(header_json);
        packet.extend_from_slice(&png);
        let (hdr, img) = decode_create_pin_payload(&packet).expect("valid pin packet");
        assert_eq!(hdr.text, "hello");
        assert_eq!(hdr.width, 320.0);
        assert_eq!(img.as_deref(), Some(&png[..]));
    }
}
