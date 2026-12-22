use serde::{Deserialize, Serialize};
use std::collections::VecDeque;
use std::path::PathBuf;
use std::process::Child;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const WARM_WORKER_TTL: Duration = Duration::from_secs(60);

/// Pure-Rust check determining whether a cached warm OCR worker exceeded its idle TTL.
#[allow(dead_code)]
pub fn is_worker_expired(last_used: Instant, now: Instant, ttl: Duration) -> bool {
    now.saturating_duration_since(last_used) >= ttl
}

/// Fast pure-Rust grayscale contrast stretch (1%–99% percentile bounds) + optional inversion
/// for Dark Mode / low-contrast strips. Preserves delicate Vietnamese stacked diacritics.
#[allow(dead_code)]
pub fn to_high_contrast_bgra(src: &CapturedImage, invert: bool) -> CapturedImage {
    let len = src.pixels.len();
    let mut dst = vec![0u8; len];
    let mut hist = [0u32; 256];
    let mut total: u32 = 0;

    for px in src.pixels.as_chunks::<4>().0 {
        let l = (((29 * (px[0] as u32)) + (150 * (px[1] as u32)) + (77 * (px[2] as u32))) >> 8) as usize;
        hist[l.min(255)] += 1;
        total += 1;
    }

    let lo_target = if total >= 100 { total / 100 } else { 0 };
    let hi_target = if total >= 100 {
        total.saturating_sub(total / 100).max(1)
    } else {
        total.max(1)
    };

    let mut acc = 0u32;
    let mut min_l: u8 = 0;
    for (v, &c) in hist.iter().enumerate() {
        acc += c;
        if acc > lo_target {
            min_l = v as u8;
            break;
        }
    }

    let mut acc_hi = 0u32;
    let mut max_l: u8 = 255;
    for (v, &c) in hist.iter().enumerate() {
        acc_hi += c;
        if acc_hi >= hi_target {
            max_l = v as u8;
            break;
        }
    }

    if max_l <= min_l {
        min_l = 0;
        max_l = 255;
    }

    let span = (max_l.saturating_sub(min_l)).max(1) as f32;
    let min_f = min_l as f32;

    for (sp, dp) in src
        .pixels
        .as_chunks::<4>()
        .0
        .iter()
        .zip(dst.as_chunks_mut::<4>().0.iter_mut())
    {
        let l = (((29 * (sp[0] as u32)) + (150 * (sp[1] as u32)) + (77 * (sp[2] as u32))) >> 8) as f32;
        let mut norm = ((l - min_f) / span).clamp(0.0, 1.0);
        if invert {
            norm = 1.0 - norm;
        }
        norm = ((norm - 0.5) * 1.24 + 0.5).clamp(0.0, 1.0);
        let v = (norm * 255.0).round() as u8;
        dp[0] = v;
        dp[1] = v;
        dp[2] = v;
        dp[3] = 255;
    }

    CapturedImage {
        width: src.width,
        height: src.height,
        origin_x: src.origin_x,
        origin_y: src.origin_y,
        pixels: dst,
    }
}

/// Fast pure-Rust 3×3 unsharp mask to keep small Vietnamese tone marks (`ệ`, `ắ`, `ữ`, `ở`)
/// crisp after bilinear upscaling without halo artifacts.
#[allow(dead_code)]
pub fn sharpen_bgra_for_ocr(src: &CapturedImage, amount: f32) -> CapturedImage {
    let w = src.width as usize;
    let h = src.height as usize;
    if w < 3 || h < 3 || amount <= 0.0 {
        return src.clone();
    }

    let mut dst = src.pixels.clone();
    let stride = w * 4;
    let k = amount.clamp(0.0, 1.5);

    for y in 1..(h - 1) {
        let row = y * stride;
        let up = (y - 1) * stride;
        let down = (y + 1) * stride;
        for x in 1..(w - 1) {
            let i = row + x * 4;
            let left = i - 4;
            let right = i + 4;
            let top = up + x * 4;
            let bot = down + x * 4;
            for c in 0..3 {
                let center = src.pixels[i + c] as f32;
                let avg = (src.pixels[left + c] as f32
                    + src.pixels[right + c] as f32
                    + src.pixels[top + c] as f32
                    + src.pixels[bot + c] as f32)
                    * 0.25;
                let sharp = (center + (center - avg) * k).round().clamp(0.0, 255.0) as u8;
                dst[i + c] = sharp;
            }
            dst[i + 3] = 255;
        }
    }

    CapturedImage {
        width: src.width,
        height: src.height,
        origin_x: src.origin_x,
        origin_y: src.origin_y,
        pixels: dst,
    }
}

#[cfg(not(target_os = "windows"))]
const DEFAULT_MAX_OCR_DIM: u32 = 3200;
const STRIP_TARGET_SCALED_H: u32 = 1120;
const STRIP_MAX_SCALED_H: u32 = 1480;
const STRIP_PAD: u32 = 24;
const MAX_CANCELLED_HISTORY: usize = 64;

type StripBatchOutput = (Vec<String>, Vec<(PlannedStrip, Vec<RawLine>)>, String);

fn strip_progress_percent(done: usize, total: usize) -> u8 {
    (done.saturating_mul(65))
        .checked_div(total)
        .map(|v| 25 + v.min(65) as u8)
        .unwrap_or(90)
}

/// Raw BGRA8 top-down screenshot or crop stored strictly in RAM.
#[derive(Debug, Clone)]
pub struct CapturedImage {
    pub width: u32,
    pub height: u32,
    pub origin_x: i32,
    pub origin_y: i32,
    pub pixels: Vec<u8>, // BGRA8, length == width * height * 4
}

impl CapturedImage {
    pub fn crop(&self, rel_x: i32, rel_y: i32, width: u32, height: u32) -> Result<Self, String> {
        if self.width == 0 || self.height == 0 {
            return Err("Ảnh chụp trong RAM trống.".to_string());
        }
        let x0 = rel_x.max(0) as u32;
        let y0 = rel_y.max(0) as u32;
        if x0 >= self.width || y0 >= self.height {
            return Err("Vùng chọn nằm ngoài phạm vi màn hình đã chụp.".to_string());
        }
        let x1 = x0.saturating_add(width).min(self.width);
        let y1 = y0.saturating_add(height).min(self.height);
        let cw = x1.saturating_sub(x0);
        let ch = y1.saturating_sub(y0);
        if cw < 4 || ch < 4 {
            return Err("Vùng chọn quá nhỏ để nhận diện chữ (tối thiểu 4×4 px).".to_string());
        }

        let total = (cw as usize)
            .checked_mul(ch as usize)
            .and_then(|v| v.checked_mul(4))
            .ok_or_else(|| "Kích thước vùng cắt vượt quá giới hạn bộ nhớ.".to_string())?;
        let mut out = Vec::with_capacity(total);
        let src_stride = (self.width as usize) * 4;
        let copy_len = (cw as usize) * 4;

        for row in y0..y1 {
            let start = (row as usize) * src_stride + (x0 as usize) * 4;
            let end = start + copy_len;
            if let Some(slice) = self.pixels.get(start..end) {
                out.extend_from_slice(slice);
            }
        }

        Ok(Self {
            width: cw,
            height: ch,
            origin_x: self.origin_x.saturating_add(x0 as i32),
            origin_y: self.origin_y.saturating_add(y0 as i32),
            pixels: out,
        })
    }

    pub fn crop_rows(&self, y0: u32, y1: u32) -> Result<Self, String> {
        let clamped_y0 = y0.min(self.height);
        let clamped_y1 = y1.min(self.height);
        if clamped_y1 <= clamped_y0 {
            return Err("Dải ảnh rỗng khi chia OCR.".to_string());
        }
        self.crop(0, clamped_y0 as i32, self.width, clamped_y1 - clamped_y0)
    }

    /// Encode BGRA8 buffer into a universally compatible bottom-up 24-bit BMP in RAM.
    pub fn encode_bmp_24(&self) -> Result<Vec<u8>, String> {
        let w = self.width as usize;
        let h = self.height as usize;
        let row_bytes = w
            .checked_mul(3)
            .ok_or_else(|| "Chiều rộng ảnh vượt quá giới hạn.".to_string())?;
        let pad_bytes = (4 - (row_bytes % 4)) % 4;
        let stride = row_bytes
            .checked_add(pad_bytes)
            .ok_or_else(|| "Stride BMP vượt quá giới hạn.".to_string())?;
        let pixel_data_len = stride
            .checked_mul(h)
            .ok_or_else(|| "Kích thước BMP vượt quá giới hạn.".to_string())?;
        let file_size = 54usize
            .checked_add(pixel_data_len)
            .ok_or_else(|| "Tệp BMP vượt quá u32.".to_string())?;
        let file_size_u32 =
            u32::try_from(file_size).map_err(|_| "Ảnh quá lớn để mã hóa BMP.".to_string())?;
        let pixel_len_u32 = u32::try_from(pixel_data_len)
            .map_err(|_| "Dữ liệu ảnh quá lớn để mã hóa BMP.".to_string())?;

        let mut buf = Vec::with_capacity(file_size);
        // BITMAPFILEHEADER (14 bytes)
        buf.extend_from_slice(b"BM");
        buf.extend_from_slice(&file_size_u32.to_le_bytes());
        buf.extend_from_slice(&0u16.to_le_bytes());
        buf.extend_from_slice(&0u16.to_le_bytes());
        buf.extend_from_slice(&54u32.to_le_bytes());
        // BITMAPINFOHEADER (40 bytes)
        buf.extend_from_slice(&40u32.to_le_bytes());
        buf.extend_from_slice(&(self.width as i32).to_le_bytes());
        buf.extend_from_slice(&(self.height as i32).to_le_bytes()); // positive = bottom-up
        buf.extend_from_slice(&1u16.to_le_bytes()); // planes
        buf.extend_from_slice(&24u16.to_le_bytes()); // bpp
        buf.extend_from_slice(&0u32.to_le_bytes()); // BI_RGB
        buf.extend_from_slice(&pixel_len_u32.to_le_bytes());
        buf.extend_from_slice(&2835u32.to_le_bytes()); // ~72 dpi X
        buf.extend_from_slice(&2835u32.to_le_bytes()); // ~72 dpi Y
        buf.extend_from_slice(&0u32.to_le_bytes());
        buf.extend_from_slice(&0u32.to_le_bytes());

        let src_stride = w * 4;
        let pad = [0u8; 3];
        for y in (0..h).rev() {
            let row_start = y * src_stride;
            for x in 0..w {
                let idx = row_start + x * 4;
                if let Some(px) = self.pixels.get(idx..idx + 3) {
                    buf.extend_from_slice(px); // B, G, R
                } else {
                    buf.extend_from_slice(&[0, 0, 0]);
                }
            }
            if pad_bytes > 0 {
                buf.extend_from_slice(&pad[..pad_bytes]);
            }
        }
        Ok(buf)
    }
}

/// Metadata returned when freezing a screen snapshot into RAM.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrSnapshotMeta {
    pub snapshot_id: String,
    pub width: u32,
    pub height: u32,
    pub origin_x: i32,
    pub origin_y: i32,
    pub scale_factor: f64,
    pub logical_width: f64,
    pub logical_height: f64,
    #[serde(default)]
    pub was_minimized: bool,
}

/// In-memory freeze-frame snapshot holder cleared when snipping ends.
#[derive(Default)]
pub struct OcrSessionCache {
    inner: Mutex<Option<(String, CapturedImage)>>,
}

impl OcrSessionCache {
    pub fn store(&self, image: CapturedImage) -> String {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let id = format!("snap_{ts}");
        if let Ok(mut guard) = self.inner.lock() {
            *guard = Some((id.clone(), image));
        }
        id
    }

    pub fn crop(&self, origin_x: i32, origin_y: i32, width: u32, height: u32) -> Option<Result<CapturedImage, String>> {
        let guard = self.inner.lock().ok()?;
        let (_, img) = guard.as_ref()?;
        let rel_x = origin_x.saturating_sub(img.origin_x);
        let rel_y = origin_y.saturating_sub(img.origin_y);
        Some(img.crop(rel_x, rel_y, width, height))
    }

    pub fn encode_snapshot_bmp(&self, snapshot_id: Option<&str>) -> Result<Vec<u8>, String> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| "Snapshot cache lock poisoned".to_string())?;
        let Some((stored_id, img)) = guard.as_ref() else {
            return Err("Không có ảnh chụp freeze-frame trong RAM.".to_string());
        };
        if let Some(expected) = snapshot_id {
            if !expected.is_empty() && stored_id != expected {
                return Err("Ảnh chụp freeze-frame đã được thay thế.".to_string());
            }
        }
        img.encode_bmp_24()
    }

    pub fn origin(&self) -> Option<(i32, i32)> {
        let guard = self.inner.lock().ok()?;
        let (_, img) = guard.as_ref()?;
        Some((img.origin_x, img.origin_y))
    }

    pub fn clear(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            *guard = None;
        }
    }
}

/// Word bounding box in logical viewport coordinates relative to the overlay window.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OcrWordBox {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub line_index: usize,
}

/// Line bounding box + child words in logical viewport coordinates.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OcrLineBox {
    pub text: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub words: Vec<OcrWordBox>,
}

/// Health status of OS OCR language packs (used to surface Windows 10 LTSC warnings).
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum OcrEngineStatus {
    #[default]
    Ok,
    PartialPacks,
    NoPacks,
    Unavailable,
}

/// Structured text extraction output returned by screen region OCR.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OcrCaptureResult {
    pub text: String,
    pub lines: Vec<String>,
    pub language: String,
    #[serde(default)]
    pub available_languages: Vec<String>,
    #[serde(default)]
    pub line_boxes: Vec<OcrLineBox>,
    #[serde(default)]
    pub words: Vec<OcrWordBox>,
    #[serde(default)]
    pub engine_status: OcrEngineStatus,
    #[serde(default)]
    pub missing_recommended_packs: Vec<String>,
    #[serde(default)]
    pub warnings: Vec<String>,
    #[serde(default)]
    pub strip_count: usize,
    #[serde(default)]
    pub elapsed_ms: u64,
    #[serde(default)]
    pub run_id: String,
}

/// Incremental OCR progress stage emitted over the `ocr-progress` event channel.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum OcrProgressPhase {
    Capturing,
    Splitting,
    Recognizing,
    Merging,
    Done,
    Cancelled,
    Error,
}

/// Payload for Tauri event `ocr-progress`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OcrProgressEvent {
    pub run_id: String,
    pub phase: OcrProgressPhase,
    pub current_strip: usize,
    pub total_strips: usize,
    pub percent: u8,
    pub message: String,
    #[serde(default)]
    pub partial_lines: Vec<String>,
    #[serde(default)]
    pub language: Option<String>,
}

#[derive(Default)]
struct OcrRegistryInner {
    active_run_id: Option<String>,
    cancelled_ids: VecDeque<String>,
    active_child: Option<(String, Arc<Mutex<Option<Child>>>)>,
}

impl OcrRegistryInner {
    fn mark_cancelled(&mut self, run_id: &str) {
        if !self.cancelled_ids.iter().any(|id| id == run_id) {
            if self.cancelled_ids.len() >= MAX_CANCELLED_HISTORY {
                self.cancelled_ids.pop_front();
            }
            self.cancelled_ids.push_back(run_id.to_string());
        }
    }

    fn is_cancelled(&self, run_id: &str) -> bool {
        self.cancelled_ids.iter().any(|id| id == run_id)
    }
}

/// Tracks active OCR run IDs, supports early cancellation, and kills child workers immediately.
#[derive(Default)]
pub struct OcrRunRegistry {
    inner: Mutex<OcrRegistryInner>,
}

impl OcrRunRegistry {
    /// Register a new run as active and immediately cancel/kill any previous in-flight run.
    /// Returns `false` if this `run_id` was already cancelled before startup.
    pub fn begin_run(&self, run_id: &str) -> bool {
        let prev_child = {
            let Ok(mut guard) = self.inner.lock() else {
                return false;
            };
            if guard.is_cancelled(run_id) {
                return false;
            }
            let mut to_kill = None;
            if let Some(prev_id) = guard.active_run_id.take() {
                if prev_id != run_id {
                    guard.mark_cancelled(&prev_id);
                    if let Some((cid, handle)) = guard.active_child.take() {
                        if cid == prev_id {
                            to_kill = Some(handle);
                        }
                    }
                }
            }
            guard.active_run_id = Some(run_id.to_string());
            to_kill
        };

        if let Some(child_handle) = prev_child {
            kill_child_handle(&child_handle);
        }
        true
    }

    pub fn attach_child(&self, run_id: &str, child_handle: Arc<Mutex<Option<Child>>>) -> bool {
        let should_kill_now = {
            let Ok(mut guard) = self.inner.lock() else {
                return false;
            };
            if guard.is_cancelled(run_id)
                || guard.active_run_id.as_deref() != Some(run_id)
            {
                true
            } else {
                guard.active_child = Some((run_id.to_string(), Arc::clone(&child_handle)));
                false
            }
        };

        if should_kill_now {
            kill_child_handle(&child_handle);
            return false;
        }
        true
    }

    pub fn detach_child(&self, run_id: &str) {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some((cid, _)) = guard.active_child.as_ref() {
                if cid == run_id {
                    guard.active_child = None;
                }
            }
        }
    }

    pub fn finish_run(&self, run_id: &str) {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some((cid, _)) = guard.active_child.as_ref() {
                if cid == run_id {
                    guard.active_child = None;
                }
            }
            if guard.active_run_id.as_deref() == Some(run_id) {
                guard.active_run_id = None;
            }
        }
    }

    pub fn is_cancelled(&self, run_id: &str) -> bool {
        self.inner
            .lock()
            .map(|guard| guard.is_cancelled(run_id))
            .unwrap_or(true)
    }

    /// Cancel a specific run (works even before `begin_run` executes).
    pub fn cancel_run(&self, run_id: &str) -> bool {
        let (was_active, to_kill) = {
            let Ok(mut guard) = self.inner.lock() else {
                return false;
            };
            guard.mark_cancelled(run_id);
            let active = guard.active_run_id.as_deref() == Some(run_id);
            let kill = if let Some((cid, _)) = guard.active_child.as_ref() {
                if cid == run_id {
                    guard.active_child.take().map(|(_, h)| h)
                } else {
                    None
                }
            } else {
                None
            };
            if active {
                guard.active_run_id = None;
            }
            (active, kill)
        };

        if let Some(child_handle) = to_kill {
            kill_child_handle(&child_handle);
        }
        was_active
    }
}

fn kill_child_handle(handle: &Arc<Mutex<Option<Child>>>) {
    if let Ok(mut guard) = handle.lock() {
        if let Some(child) = guard.as_mut() {
            let _ = child.kill();
        }
    }
}

/// RAII guard cleaning up active run registration and child handle on exit.
struct OcrRunGuard {
    registry: Arc<OcrRunRegistry>,
    run_id: String,
    child_slot: Arc<Mutex<Option<Child>>>,
}

impl Drop for OcrRunGuard {
    fn drop(&mut self) {
        self.registry.finish_run(&self.run_id);
        if let Ok(mut guard) = self.child_slot.lock() {
            if let Some(mut child) = guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}

/// Coordinate mapping transform from physical capture coordinates to logical viewport coordinates.
#[derive(Debug, Clone, Copy)]
pub struct ViewportTransform {
    pub origin_x: i32,
    pub origin_y: i32,
    pub scale_factor: f64,
    pub region_phys_x: i32,
    pub region_phys_y: i32,
}

impl ViewportTransform {
    fn phys_to_logical(&self, px_in_region: f64, py_in_region: f64) -> (f64, f64) {
        let safe_scale = if self.scale_factor > 0.0 {
            self.scale_factor
        } else {
            1.0
        };
        let lx = ((self.region_phys_x as f64 + px_in_region) - self.origin_x as f64) / safe_scale;
        let ly = ((self.region_phys_y as f64 + py_in_region) - self.origin_y as f64) / safe_scale;
        (lx, ly)
    }

    fn size_to_logical(&self, pw: f64, ph: f64) -> (f64, f64) {
        let safe_scale = if self.scale_factor > 0.0 {
            self.scale_factor
        } else {
            1.0
        };
        (pw / safe_scale, ph / safe_scale)
    }
}

/// Planned horizontal strip coordinates in source crop pixels.
#[derive(Debug, Clone, PartialEq)]
pub struct PlannedStrip {
    pub index: usize,
    pub src_y_start: u32,
    pub src_y_end: u32,
    pub overlap_from_prev: u32,
    pub scale: f32,
    pub pad: u32,
    pub used_fallback_cut: bool,
}

/// Raw OCR word returned by a single strip recognizer (in padded, scaled strip pixels).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawWord {
    text: String,
    #[serde(default)]
    x: f64,
    #[serde(default)]
    y: f64,
    #[serde(default)]
    w: f64,
    #[serde(default)]
    h: f64,
}

/// Raw OCR line returned by a single strip recognizer (in padded, scaled strip pixels).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawLine {
    text: String,
    #[serde(default)]
    x: f64,
    #[serde(default)]
    y: f64,
    #[serde(default)]
    w: f64,
    #[serde(default)]
    h: f64,
    #[serde(default)]
    words: Vec<RawWord>,
}

/// Inspect installed OCR language tags and report Windows 10 LTSC recommendations.
pub fn evaluate_language_packs(
    available_languages: &[String],
) -> (OcrEngineStatus, Vec<String>, Vec<String>) {
    if available_languages.is_empty() {
        return (
            OcrEngineStatus::NoPacks,
            vec!["vi-VN".to_string(), "zh-Hans-CN".to_string()],
            vec![
                "Chưa có gói ngôn ngữ OCR nào được cài trên máy. Trên Windows 10 LTSC/Enterprise, cài bằng PowerShell Admin: Add-WindowsCapability -Online -Name \"Language.OCR~~~en-US~0.0.1.0\" (hoặc nguồn ISO FoD qua DISM)."
                    .to_string(),
            ],
        );
    }

    let has_vi = available_languages
        .iter()
        .any(|t| {
            let lower = t.to_ascii_lowercase();
            lower.starts_with("vi") || lower == "vie"
        });
    let has_zh_hans = available_languages
        .iter()
        .any(|t| {
            let lower = t.to_ascii_lowercase();
            lower.starts_with("zh-hans")
                || lower.starts_with("zh-cn")
                || lower == "chi_sim"
                || lower == "zh"
        });

    let mut missing = Vec::new();
    if !has_vi {
        missing.push("vi-VN".to_string());
    }
    if !has_zh_hans {
        missing.push("zh-Hans-CN".to_string());
    }

    if missing.is_empty() {
        return (OcrEngineStatus::Ok, missing, Vec::new());
    }

    let warning = format!(
        "Hệ thống đang thiếu gói OCR khuyến nghị: {}. Mã 12 số vẫn quét bình thường bằng gói hiện có; trên Windows 10 LTSC nếu cần đọc tiếng Việt có dấu / tiếng Trung, cài thêm Feature on Demand (Add-WindowsCapability -Online -Name \"Language.OCR~~~vi-VN~0.0.1.0\" / \"Language.OCR~~~zh-Hans~0.0.1.0\" hoặc qua ISO FoD).",
        missing.join(", ")
    );
    (OcrEngineStatus::PartialPacks, missing, vec![warning])
}

/// Compute adaptive upscale factor for OCR strips while honoring `max_ocr_dim`.
/// Upscaling small/medium UI text keeps Vietnamese stacked diacritics (`ệ`, `ắ`, `ữ`) legible.
pub fn compute_adaptive_scale(width: u32, height: u32, pad: u32, max_ocr_dim: u32) -> f32 {
    let base_scale: f32 = if height < 96 || width < 320 {
        3.0
    } else if width < 1500 && height < 1000 {
        2.0
    } else {
        1.5
    };

    let safe_max = max_ocr_dim.max(512).saturating_sub(pad.saturating_mul(2)) as f32;
    let width_limit_scale = if width > 0 {
        safe_max / width as f32
    } else {
        1.0
    };
    base_scale.min(width_limit_scale).max(0.5)
}

#[inline]
fn pixel_luma(bgra: &[u8], idx: usize) -> u8 {
    let b = bgra.get(idx).copied().unwrap_or(0) as u32;
    let g = bgra.get(idx + 1).copied().unwrap_or(0) as u32;
    let r = bgra.get(idx + 2).copied().unwrap_or(0) as u32;
    ((77 * r + 150 * g + 29 * b) >> 8) as u8
}

/// Compute row-wise `(ink_ratio, edge_energy)` using adaptive per-row background estimation.
/// Optionally ignores columns flagged as continuous vertical borders (`ignore_cols`).
fn analyze_rows(
    img: &CapturedImage,
    ignore_cols: Option<&[bool]>,
) -> (Vec<f32>, Vec<f32>, u32) {
    let w = img.width as usize;
    let h = img.height as usize;
    if w == 0 || h == 0 {
        return (Vec::new(), Vec::new(), 16);
    }

    // Exclude outermost 2% horizontally to reduce noise from window borders/scrollbars.
    let margin = (w / 50).min(12);
    let x_start = margin.min(w.saturating_sub(1));
    let x_end = w.saturating_sub(margin).max(x_start + 1);
    let stride = w * 4;

    let mut ink_ratios = Vec::with_capacity(h);
    let mut edge_energies = Vec::with_capacity(h);
    let mut samples: Vec<u8> = Vec::with_capacity(64);

    for y in 0..h {
        let row_off = y * stride;
        samples.clear();
        let sample_step = ((x_end - x_start) / 48).max(1);
        let mut sx = x_start;
        while sx < x_end {
            if ignore_cols.and_then(|c| c.get(sx)).copied().unwrap_or(false) {
                sx += sample_step;
                continue;
            }
            samples.push(pixel_luma(&img.pixels, row_off + sx * 4));
            sx += sample_step;
        }
        if samples.is_empty() {
            ink_ratios.push(0.0);
            edge_energies.push(0.0);
            continue;
        }
        samples.sort_unstable();
        let row_bg = samples[samples.len() / 2] as i32;
        let min_l = samples[0] as i32;
        let max_l = samples[samples.len() - 1] as i32;
        let dyn_range = (max_l - min_l).max(0);
        let delta = (dyn_range / 4).max(18);

        let mut ink_count: u32 = 0;
        let mut active_count: u32 = 0;
        let mut edge_sum: u32 = 0;
        let mut edge_pairs: u32 = 0;
        let mut prev_luma: Option<i32> = None;

        let px_step = ((x_end - x_start) / 640).max(1);
        let mut x = x_start;
        while x < x_end {
            if ignore_cols.and_then(|c| c.get(x)).copied().unwrap_or(false) {
                prev_luma = None;
                x += px_step;
                continue;
            }
            let l = pixel_luma(&img.pixels, row_off + x * 4) as i32;
            if (l - row_bg).abs() > delta {
                ink_count += 1;
            }
            if let Some(prev) = prev_luma {
                edge_sum += (l - prev).unsigned_abs();
                edge_pairs += 1;
            }
            prev_luma = Some(l);
            active_count += 1;
            x += px_step;
        }

        let ink = if active_count > 0 {
            ink_count as f32 / active_count as f32
        } else {
            0.0
        };
        let edge = if edge_pairs > 0 {
            edge_sum as f32 / edge_pairs as f32
        } else {
            0.0
        };
        ink_ratios.push(ink);
        edge_energies.push(edge);
    }

    // Estimate median text-line height from contiguous inked bands.
    let mut band_heights: Vec<u32> = Vec::new();
    let mut run: u32 = 0;
    for y in 0..h {
        let is_blank = ink_ratios[y] <= 0.008 && edge_energies[y] <= 2.0;
        if !is_blank {
            run += 1;
        } else if run > 0 {
            if (6..=120).contains(&run) {
                band_heights.push(run);
            }
            run = 0;
        }
    }
    if (6..=120).contains(&run) {
        band_heights.push(run);
    }
    let est_line_h = if band_heights.is_empty() {
        16
    } else {
        band_heights.sort_unstable();
        band_heights[band_heights.len() / 2]
    };

    (ink_ratios, edge_energies, est_line_h)
}

/// Detect columns that act like persistent vertical grid lines across >80% of a vertical span.
fn detect_vertical_grid_columns(img: &CapturedImage, y_start: u32, y_end: u32) -> Vec<bool> {
    let w = img.width as usize;
    let mut ignore = vec![false; w];
    let span = y_end.saturating_sub(y_start) as usize;
    if w < 16 || span < 20 {
        return ignore;
    }

    let stride = w * 4;
    let step_y = (span / 48).max(1);
    let mut total_rows = 0u32;
    let mut col_hits = vec![0u32; w];

    let mut y = y_start as usize;
    while y < y_end as usize {
        let row_off = y * stride;
        let mut samples = [0u8; 32];
        for (i, slot) in samples.iter_mut().enumerate() {
            let sx = (i * w) / 32;
            *slot = pixel_luma(&img.pixels, row_off + sx * 4);
        }
        samples.sort_unstable();
        let bg = samples[16] as i32;

        for (x, hit) in col_hits.iter_mut().enumerate() {
            let l = pixel_luma(&img.pixels, row_off + x * 4) as i32;
            if (l - bg).abs() > 24 {
                *hit += 1;
            }
        }
        total_rows += 1;
        y += step_y;
    }

    if total_rows == 0 {
        return ignore;
    }
    let threshold = ((total_rows as f32) * 0.80).ceil() as u32;
    for x in 0..w {
        if col_hits[x] >= threshold {
            // Avoid masking thick solid shapes; mark narrow vertical strokes only.
            let left_hit = x > 0 && col_hits[x - 1] >= threshold;
            let right_hit = x + 1 < w && col_hits[x + 1] >= threshold;
            let left2_hit = x > 1 && col_hits[x - 2] >= threshold;
            let right2_hit = x + 2 < w && col_hits[x + 2] >= threshold;
            let wide_block = left_hit && right_hit && (left2_hit || right2_hit);
            if !wide_block {
                ignore[x] = true;
            }
        }
    }
    ignore
}

/// Find the best blank gap center inside `[win_start, win_end]`.
fn find_best_blank_gap(
    ink_ratios: &[f32],
    edge_energies: &[f32],
    win_start: usize,
    win_end: usize,
    target_y: usize,
    min_gap_h: usize,
) -> Option<usize> {
    let mut best: Option<(usize, usize, usize)> = None; // (gap_len, dist_to_target, center)
    let mut gap_start: Option<usize> = None;

    for y in win_start..=win_end {
        let is_blank = ink_ratios.get(y).copied().unwrap_or(1.0) <= 0.008
            && edge_energies.get(y).copied().unwrap_or(99.0) <= 2.0;
        if is_blank {
            if gap_start.is_none() {
                gap_start = Some(y);
            }
        } else if let Some(gs) = gap_start.take() {
            let gl = y - gs;
            if gl >= min_gap_h {
                let center = gs + gl / 2;
                let dist = center.abs_diff(target_y);
                let replace = match best {
                    None => true,
                    Some((bl, bd, _)) => gl > bl || (gl == bl && dist < bd),
                };
                if replace {
                    best = Some((gl, dist, center));
                }
            }
        }
    }
    if let Some(gs) = gap_start {
        let gl = win_end.saturating_add(1).saturating_sub(gs);
        if gl >= min_gap_h {
            let center = gs + gl / 2;
            let dist = center.abs_diff(target_y);
            let replace = match best {
                None => true,
                Some((bl, bd, _)) => gl > bl || (gl == bl && dist < bd),
            };
            if replace {
                best = Some((gl, dist, center));
            }
        }
    }
    best.map(|(_, _, center)| center)
}

/// Split a tall screenshot crop into OCR-safe horizontal strips at whitespace valleys
/// so text lines and Vietnamese stacked diacritics are never sliced horizontally.
pub fn compute_scale_and_strips(img: &CapturedImage, max_ocr_dim: u32) -> (f32, Vec<PlannedStrip>) {
    let clamped_max = max_ocr_dim.clamp(512, 4096);
    let scale = compute_adaptive_scale(img.width, img.height, STRIP_PAD, clamped_max);
    let effective_budget = STRIP_TARGET_SCALED_H
        .min(clamped_max.saturating_sub(STRIP_PAD * 2))
        .max(240);
    let effective_max_budget = STRIP_MAX_SCALED_H
        .min(clamped_max.saturating_sub(STRIP_PAD * 2))
        .max(effective_budget);

    let target_src_h = ((effective_budget as f32) / scale).floor().max(64.0) as u32;
    let max_src_h = ((effective_max_budget as f32) / scale)
        .floor()
        .max(target_src_h as f32) as u32;

    if img.height <= max_src_h {
        return (
            scale,
            vec![PlannedStrip {
                index: 0,
                src_y_start: 0,
                src_y_end: img.height,
                overlap_from_prev: 0,
                scale,
                pad: STRIP_PAD,
                used_fallback_cut: false,
            }],
        );
    }

    let (ink_ratios, edge_energies, est_line_h) = analyze_rows(img, None);
    let min_gap_h = ((est_line_h as f32) * 0.18).round().max(4.0) as usize;
    let fallback_overlap = est_line_h.max(24).min(target_src_h / 4);

    let mut strips = Vec::new();
    let mut cur_y: u32 = 0;
    let mut overlap_from_prev: u32 = 0;

    while cur_y < img.height {
        let remaining = img.height - cur_y;
        if remaining <= max_src_h {
            strips.push(PlannedStrip {
                index: strips.len(),
                src_y_start: cur_y,
                src_y_end: img.height,
                overlap_from_prev,
                scale,
                pad: STRIP_PAD,
                used_fallback_cut: false,
            });
            break;
        }

        let win_start = (cur_y + ((target_src_h as f32) * 0.65).round() as u32)
            .min(img.height.saturating_sub(1)) as usize;
        let win_end = (cur_y + max_src_h).min(img.height.saturating_sub(1)) as usize;
        let target_y = (cur_y + target_src_h).min(img.height.saturating_sub(1)) as usize;

        // Pass 1: clean whitespace valley wide enough to preserve Vietnamese accents / CJK strokes.
        let mut cut = find_best_blank_gap(
            &ink_ratios,
            &edge_energies,
            win_start,
            win_end,
            target_y,
            min_gap_h,
        );
        let mut used_fallback = false;

        // Pass 2: ignore vertical table/grid border lines and retry whitespace detection.
        if cut.is_none() {
            let ignore_cols = detect_vertical_grid_columns(img, cur_y, win_end as u32);
            if ignore_cols.iter().any(|&v| v) {
                let (ink2, edge2, _) = analyze_rows(img, Some(&ignore_cols));
                cut = find_best_blank_gap(
                    &ink2,
                    &edge2,
                    win_start,
                    win_end,
                    target_y,
                    min_gap_h.clamp(2, 3),
                );
            }
        }

        // Pass 3: dense photo/background fallback — lowest (ink_ratio, edge_energy) + overlap.
        let cut_y = if let Some(found) = cut {
            found as u32
        } else {
            used_fallback = true;
            let dense_start = (cur_y + ((target_src_h as f32) * 0.75).round() as u32)
                .min(win_end as u32) as usize;
            let mut min_y = dense_start;
            let mut min_ink = f32::INFINITY;
            let mut min_edge = f32::INFINITY;
            for y in dense_start..=win_end {
                let ink = ink_ratios.get(y).copied().unwrap_or(1.0);
                let edge = edge_energies.get(y).copied().unwrap_or(99.0);
                if ink < min_ink || ((ink - min_ink).abs() < 1e-4 && edge < min_edge) {
                    min_ink = ink;
                    min_edge = edge;
                    min_y = y;
                }
            }
            min_y as u32
        };

        let safe_end = if used_fallback {
            cut_y.saturating_add(fallback_overlap / 2).min(img.height)
        } else {
            cut_y.max(cur_y + 1).min(img.height)
        };

        strips.push(PlannedStrip {
            index: strips.len(),
            src_y_start: cur_y,
            src_y_end: safe_end,
            overlap_from_prev,
            scale,
            pad: STRIP_PAD,
            used_fallback_cut: used_fallback,
        });

        if used_fallback {
            let next_start = safe_end.saturating_sub(fallback_overlap).max(cur_y + 1);
            overlap_from_prev = safe_end.saturating_sub(next_start);
            cur_y = next_start;
        } else {
            overlap_from_prev = 0;
            cur_y = safe_end;
        }
    }

    (scale, strips)
}

/// Measure average luminance (0..255) and edge background color of a BGRA strip.
pub fn sample_luminance_and_edge(img: &CapturedImage) -> (f32, [u8; 4]) {
    let w = img.width as usize;
    let h = img.height as usize;
    if w == 0 || h == 0 {
        return (255.0, [255, 255, 255, 255]);
    }
    let step_y = (h / 32).max(1);
    let step_x = (w / 32).max(1);
    let stride = w * 4;
    let mut sum = 0f64;
    let mut count = 0u64;
    let mut y = 0;
    while y < h {
        let mut x = 0;
        while x < w {
            sum += pixel_luma(&img.pixels, y * stride + x * 4) as f64;
            count += 1;
            x += step_x;
        }
        y += step_y;
    }
    let avg = if count > 0 { (sum / count as f64) as f32 } else { 255.0 };

    let corners = [
        0usize,
        (w - 1) * 4,
        (h - 1) * stride,
        (h - 1) * stride + (w - 1) * 4,
    ];
    let mut acc = [0u32; 3];
    for idx in corners {
        acc[0] += img.pixels.get(idx).copied().unwrap_or(255) as u32;
        acc[1] += img.pixels.get(idx + 1).copied().unwrap_or(255) as u32;
        acc[2] += img.pixels.get(idx + 2).copied().unwrap_or(255) as u32;
    }
    let edge = [
        (acc[0] / 4) as u8,
        (acc[1] / 4) as u8,
        (acc[2] / 4) as u8,
        255,
    ];
    (avg, edge)
}

/// Bilinear upscale + uniform edge padding strictly in RAM (BGRA8).
pub fn scale_and_pad_bgra(src: &CapturedImage, scale: f32, pad: u32, bg: [u8; 4]) -> CapturedImage {
    let dst_w = ((src.width as f32) * scale).round().max(1.0) as u32;
    let dst_h = ((src.height as f32) * scale).round().max(1.0) as u32;
    let out_w = dst_w.saturating_add(pad.saturating_mul(2));
    let out_h = dst_h.saturating_add(pad.saturating_mul(2));
    let total = (out_w as usize) * (out_h as usize) * 4;
    let mut out = vec![0u8; total];

    for chunk in out.as_chunks_mut::<4>().0 {
        chunk.copy_from_slice(&bg);
    }

    let sw = src.width as f32;
    let sh = src.height as f32;
    let src_stride = (src.width as usize) * 4;
    let out_stride = (out_w as usize) * 4;

    for dy in 0..dst_h {
        let sy = ((dy as f32 + 0.5) * (sh / dst_h as f32) - 0.5).clamp(0.0, (sh - 1.0).max(0.0));
        let y0 = sy.floor() as usize;
        let y1 = (y0 + 1).min(src.height.saturating_sub(1) as usize);
        let fy = sy - y0 as f32;

        let out_row = ((dy + pad) as usize) * out_stride;
        for dx in 0..dst_w {
            let sx =
                ((dx as f32 + 0.5) * (sw / dst_w as f32) - 0.5).clamp(0.0, (sw - 1.0).max(0.0));
            let x0 = sx.floor() as usize;
            let x1 = (x0 + 1).min(src.width.saturating_sub(1) as usize);
            let fx = sx - x0 as f32;

            let i00 = y0 * src_stride + x0 * 4;
            let i10 = y0 * src_stride + x1 * 4;
            let i01 = y1 * src_stride + x0 * 4;
            let i11 = y1 * src_stride + x1 * 4;
            let di = out_row + ((dx + pad) as usize) * 4;

            for c in 0..3 {
                let p00 = src.pixels.get(i00 + c).copied().unwrap_or(0) as f32;
                let p10 = src.pixels.get(i10 + c).copied().unwrap_or(0) as f32;
                let p01 = src.pixels.get(i01 + c).copied().unwrap_or(0) as f32;
                let p11 = src.pixels.get(i11 + c).copied().unwrap_or(0) as f32;
                let top = p00 + (p10 - p00) * fx;
                let bot = p01 + (p11 - p01) * fx;
                let val = (top + (bot - top) * fy).round().clamp(0.0, 255.0) as u8;
                if let Some(slot) = out.get_mut(di + c) {
                    *slot = val;
                }
            }
            if let Some(a) = out.get_mut(di + 3) {
                *a = 255;
            }
        }
    }

    CapturedImage {
        width: out_w,
        height: out_h,
        origin_x: src.origin_x,
        origin_y: src.origin_y,
        pixels: out,
    }
}

/// Remove spurious spaces inserted between adjacent CJK ideographs by Windows.Media.Ocr.
fn normalize_cjk_spacing(input: &str) -> String {
    fn is_cjk(ch: char) -> bool {
        matches!(ch as u32,
            0x3000..=0x303F |
            0x3400..=0x4DBF |
            0x4E00..=0x9FFF |
            0xF900..=0xFAFF |
            0xFF00..=0xFFEF
        )
    }

    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    for (i, &ch) in chars.iter().enumerate() {
        if ch == ' ' && i > 0 && i + 1 < chars.len() && is_cjk(chars[i - 1]) && is_cjk(chars[i + 1])
        {
            continue;
        }
        out.push(ch);
    }
    out
}

fn normalized_tokens(text: &str) -> Vec<String> {
    text.to_lowercase()
        .split_whitespace()
        .map(|s| s.to_string())
        .collect()
}

fn text_similarity(a: &str, b: &str) -> f64 {
    let na = normalize_cjk_spacing(a).trim().to_lowercase();
    let nb = normalize_cjk_spacing(b).trim().to_lowercase();
    if na == nb {
        return 1.0;
    }
    if na.is_empty() || nb.is_empty() {
        return 0.0;
    }
    let ta = normalized_tokens(&na);
    let tb = normalized_tokens(&nb);
    if ta.is_empty() || tb.is_empty() {
        return 0.0;
    }
    let mut matched = 0usize;
    let mut used = vec![false; tb.len()];
    for tok in &ta {
        if let Some(pos) = tb.iter().enumerate().position(|(i, t)| !used[i] && t == tok) {
            used[pos] = true;
            matched += 1;
        }
    }
    let union = ta.len() + tb.len() - matched;
    if union == 0 {
        0.0
    } else {
        matched as f64 / union as f64
    }
}

/// Convert raw per-strip lines/words into viewport-space boxes and deduplicate overlap zones.
fn merge_strip_results(
    strip_outputs: &[(PlannedStrip, Vec<RawLine>)],
    transform: ViewportTransform,
) -> (Vec<OcrLineBox>, Vec<OcrWordBox>) {
    let mut merged: Vec<OcrLineBox> = Vec::new();

    for (strip, raw_lines) in strip_outputs {
        let scale = strip.scale as f64;
        let pad = strip.pad as f64;

        for raw in raw_lines {
            let clean_text = normalize_cjk_spacing(raw.text.trim());
            if clean_text.is_empty() {
                continue;
            }

            let reg_x = (raw.x - pad) / scale;
            let reg_y = strip.src_y_start as f64 + (raw.y - pad) / scale;
            let reg_w = (raw.w / scale).max(1.0);
            let reg_h = (raw.h / scale).max(1.0);

            let (lx, ly) = transform.phys_to_logical(reg_x, reg_y);
            let (lw, lh) = transform.size_to_logical(reg_w, reg_h);

            let mut candidate_words: Vec<OcrWordBox> = raw
                .words
                .iter()
                .filter_map(|rw| {
                    let wt = rw.text.trim();
                    if wt.is_empty() {
                        return None;
                    }
                    let wx_r = (rw.x - pad) / scale;
                    let wy_r = strip.src_y_start as f64 + (rw.y - pad) / scale;
                    let ww_r = (rw.w / scale).max(1.0);
                    let wh_r = (rw.h / scale).max(1.0);
                    let (wlx, wly) = transform.phys_to_logical(wx_r, wy_r);
                    let (wlw, wlh) = transform.size_to_logical(ww_r, wh_r);
                    Some(OcrWordBox {
                        text: wt.to_string(),
                        x: wlx,
                        y: wly,
                        width: wlw,
                        height: wlh,
                        line_index: 0,
                    })
                })
                .collect();

            // Check overlap dedup only when the current strip overlaps the previous one.
            let mut duplicate_idx: Option<usize> = None;
            if strip.overlap_from_prev > 0 {
                let y_center = ly + lh * 0.5;
                for (idx, existing) in merged.iter().enumerate().rev().take(24) {
                    let ex_center = existing.y + existing.height * 0.5;
                    let tol = existing.height.max(lh).max(10.0) * 0.6;
                    if (y_center - ex_center).abs() <= tol
                        && text_similarity(&existing.text, &clean_text) >= 0.80
                    {
                        duplicate_idx = Some(idx);
                        break;
                    }
                }
            }

            if let Some(dup_idx) = duplicate_idx {
                let new_score = clean_text.chars().filter(|c| !c.is_whitespace()).count();
                let old_score = merged[dup_idx]
                    .text
                    .chars()
                    .filter(|c| !c.is_whitespace())
                    .count();
                let replace = new_score > old_score
                    || (new_score == old_score
                        && candidate_words.len() > merged[dup_idx].words.len());
                if replace {
                    for w in &mut candidate_words {
                        w.line_index = dup_idx;
                    }
                    merged[dup_idx] = OcrLineBox {
                        text: clean_text,
                        x: lx,
                        y: ly,
                        width: lw,
                        height: lh,
                        words: candidate_words,
                    };
                }
                continue;
            }

            let line_index = merged.len();
            for w in &mut candidate_words {
                w.line_index = line_index;
            }
            merged.push(OcrLineBox {
                text: clean_text,
                x: lx,
                y: ly,
                width: lw,
                height: lh,
                words: candidate_words,
            });
        }
    }

    let mut all_words = Vec::new();
    for line in &merged {
        all_words.extend(line.words.iter().cloned());
    }
    (merged, all_words)
}

#[cfg_attr(target_os = "windows", allow(dead_code))]
const MAX_PPM_DIM: u32 = 16_384;
#[cfg_attr(target_os = "windows", allow(dead_code))]
const MAX_PPM_PIXELS: usize = 64_000_000;

/// Parse binary PPM (`P6`) bytes (8-bit and 16-bit, `maxval` `1..=65535`)
/// emitted by `grim -t ppm -` / `magick` / `import ... ppm:-`.
#[cfg_attr(target_os = "windows", allow(dead_code))]
pub fn parse_ppm_p6(bytes: &[u8]) -> Result<CapturedImage, String> {
    let mut i = 0usize;
    let mut tokens: Vec<&[u8]> = Vec::with_capacity(4);

    while tokens.len() < 4 && i < bytes.len() {
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i < bytes.len() && bytes[i] == b'#' {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        let start = i;
        while i < bytes.len() && !bytes[i].is_ascii_whitespace() && bytes[i] != b'#' {
            i += 1;
        }
        if i > start {
            tokens.push(&bytes[start..i]);
        }
    }

    if tokens.len() < 4 || tokens[0] != b"P6" {
        return Err("Dữ liệu PPM P6 không hợp lệ từ công cụ chụp màn hình Linux.".to_string());
    }
    let width: u32 = std::str::from_utf8(tokens[1])
        .map_err(|_| "Chiều rộng PPM không hợp lệ.".to_string())?
        .parse()
        .map_err(|_| "Chiều rộng PPM không phải số.".to_string())?;
    let height: u32 = std::str::from_utf8(tokens[2])
        .map_err(|_| "Chiều cao PPM không hợp lệ.".to_string())?
        .parse()
        .map_err(|_| "Chiều cao PPM không phải số.".to_string())?;
    let maxval: u32 = std::str::from_utf8(tokens[3])
        .map_err(|_| "Maxval PPM không hợp lệ.".to_string())?
        .parse()
        .map_err(|_| "Maxval PPM không phải số.".to_string())?;
    if width == 0 || height == 0 {
        return Err("Kích thước ảnh PPM phải lớn hơn 0.".to_string());
    }
    if width > MAX_PPM_DIM || height > MAX_PPM_DIM {
        return Err(format!(
            "Kích thước ảnh PPM vượt giới hạn an toàn ({width}×{height} > {MAX_PPM_DIM})."
        ));
    }
    if maxval == 0 || maxval > 65_535 {
        return Err(format!(
            "Giá trị maxval PPM không hợp lệ ({maxval}); chỉ hỗ trợ 1..=65535."
        ));
    }

    let bytes_per_sample: usize = if maxval > 255 { 2 } else { 1 };
    let pixel_count = (width as usize)
        .checked_mul(height as usize)
        .ok_or_else(|| "Số pixel PPM vượt giới hạn.".to_string())?;
    if pixel_count > MAX_PPM_PIXELS {
        return Err("Dung lượng ảnh PPM vượt quá ngưỡng an toàn 64M pixel.".to_string());
    }
    let sample_len = pixel_count
        .checked_mul(3)
        .and_then(|v| v.checked_mul(bytes_per_sample))
        .ok_or_else(|| "Kích thước byte RGB PPM vượt giới hạn.".to_string())?;
    let bgra_len = pixel_count
        .checked_mul(4)
        .ok_or_else(|| "Kích thước byte BGRA PPM vượt giới hạn.".to_string())?;

    // Skip optional header comments directly after maxval before the separator whitespace.
    let mut consumed_comment_eol = false;
    while i < bytes.len() && bytes[i] == b'#' {
        while i < bytes.len() && bytes[i] != b'\n' {
            i += 1;
        }
        if i < bytes.len() && bytes[i] == b'\n' {
            i += 1;
            consumed_comment_eol = true;
        }
    }

    // Consume the separator whitespace (handle CRLF only when remaining length matches `sample_len`
    // so a legitimate leading pixel byte 0x0A or post-comment 0x20/0x0A is never stripped).
    if i < bytes.len()
        && bytes[i].is_ascii_whitespace()
        && (!consumed_comment_eol || bytes.len().saturating_sub(i) > sample_len)
    {
        let is_crlf_sep = bytes.get(i..i.saturating_add(2)) == Some(b"\r\n")
            && bytes.len().saturating_sub(i.saturating_add(2)) == sample_len;
        i = i.saturating_add(if is_crlf_sep { 2 } else { 1 });
    }

    let end = i
        .checked_add(sample_len)
        .ok_or_else(|| "Vị trí kết thúc pixel PPM tràn số.".to_string())?;
    let payload = bytes
        .get(i..end)
        .ok_or_else(|| "Dữ liệu pixel PPM bị cắt cụt.".to_string())?;

    let mut bgra = Vec::with_capacity(bgra_len);
    if bytes_per_sample == 2 {
        let scale_u16 = |hi: u8, lo: u8| -> u8 {
            let v = u16::from_be_bytes([hi, lo]);
            if maxval == 65_535 {
                (v >> 8) as u8
            } else {
                ((v as u32 * 255 + maxval / 2) / maxval).min(255) as u8
            }
        };
        for px in payload.as_chunks::<6>().0 {
            let r = scale_u16(px[0], px[1]);
            let g = scale_u16(px[2], px[3]);
            let b = scale_u16(px[4], px[5]);
            bgra.push(b); // B
            bgra.push(g); // G
            bgra.push(r); // R
            bgra.push(255); // A
        }
    } else {
        let scale_u8 = |v: u8| -> u8 {
            if maxval == 255 {
                v
            } else {
                ((v as u32 * 255 + maxval / 2) / maxval).min(255) as u8
            }
        };
        for px in payload.as_chunks::<3>().0 {
            bgra.push(scale_u8(px[2])); // B
            bgra.push(scale_u8(px[1])); // G
            bgra.push(scale_u8(px[0])); // R
            bgra.push(255); // A
        }
    }

    Ok(CapturedImage {
        width,
        height,
        origin_x: 0,
        origin_y: 0,
        pixels: bgra,
    })
}

/// Encode a `CapturedImage` as binary PPM `P6` for piping to `tesseract stdin stdout`.
#[allow(dead_code)]
fn encode_ppm_p6(img: &CapturedImage) -> Vec<u8> {
    let header = format!("P6\n{} {}\n255\n", img.width, img.height);
    let mut out = Vec::with_capacity(header.len() + (img.width as usize) * (img.height as usize) * 3);
    out.extend_from_slice(header.as_bytes());
    for px in img.pixels.as_chunks::<4>().0 {
        out.push(px[2]); // R
        out.push(px[1]); // G
        out.push(px[0]); // B
    }
    out
}

/// Parse Tesseract TSV output into `RawLine` records with word bounding boxes.
#[allow(dead_code)]
fn parse_tesseract_tsv(tsv: &str) -> Vec<RawLine> {
    use std::collections::BTreeMap;
    struct LineAccum {
        words: Vec<RawWord>,
        min_x: f64,
        min_y: f64,
        max_x: f64,
        max_y: f64,
    }
    let mut grouped: BTreeMap<(i32, i32, i32), LineAccum> = BTreeMap::new();

    for (idx, line) in tsv.lines().enumerate() {
        if idx == 0 {
            continue; // header
        }
        let cols: Vec<&str> = line.split('\t').collect();
        if cols.len() < 12 {
            continue;
        }
        let level: i32 = cols[0].parse().unwrap_or(0);
        if level != 5 {
            continue;
        }
        let text = cols[11].trim();
        if text.is_empty() {
            continue;
        }
        let block: i32 = cols[2].parse().unwrap_or(0);
        let par: i32 = cols[3].parse().unwrap_or(0);
        let line_no: i32 = cols[4].parse().unwrap_or(0);
        let x: f64 = cols[6].parse().unwrap_or(0.0);
        let y: f64 = cols[7].parse().unwrap_or(0.0);
        let w: f64 = cols[8].parse().unwrap_or(1.0);
        let h: f64 = cols[9].parse().unwrap_or(1.0);

        let entry = grouped
            .entry((block, par, line_no))
            .or_insert_with(|| LineAccum {
                words: Vec::new(),
                min_x: x,
                min_y: y,
                max_x: x + w,
                max_y: y + h,
            });
        entry.min_x = entry.min_x.min(x);
        entry.min_y = entry.min_y.min(y);
        entry.max_x = entry.max_x.max(x + w);
        entry.max_y = entry.max_y.max(y + h);
        entry.words.push(RawWord {
            text: text.to_string(),
            x,
            y,
            w,
            h,
        });
    }

    grouped
        .into_values()
        .map(|acc| {
            let joined = acc
                .words
                .iter()
                .map(|w| w.text.as_str())
                .collect::<Vec<_>>()
                .join(" ");
            RawLine {
                text: joined,
                x: acc.min_x,
                y: acc.min_y,
                w: (acc.max_x - acc.min_x).max(1.0),
                h: (acc.max_y - acc.min_y).max(1.0),
                words: acc.words,
            }
        })
        .collect()
}

/// NDJSON messages emitted by the Windows PowerShell WinRT worker on `stdout`.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
#[allow(dead_code)]
enum WorkerMessage {
    Ready {
        #[serde(default, rename = "availableLanguages")]
        available_languages: Vec<String>,
        #[serde(default = "default_max_dim", rename = "maxImageDimension")]
        max_image_dimension: u32,
    },
    Strip {
        #[serde(default, rename = "stripIndex")]
        strip_index: usize,
        #[serde(default)]
        score: usize,
        #[serde(default)]
        language: String,
        #[serde(default)]
        lines: Vec<RawLine>,
    },
    Error {
        message: String,
    },
}

#[allow(dead_code)]
fn default_max_dim() -> u32 {
    4096
}

#[allow(dead_code)]
fn parse_worker_line(line: &str) -> Result<WorkerMessage, String> {
    let trimmed = line.trim().trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        return Err("Dòng NDJSON rỗng từ worker OCR.".to_string());
    }
    serde_json::from_str::<WorkerMessage>(trimmed)
        .map_err(|err| format!("Lỗi phân tích phản hồi worker OCR: {err}"))
}

#[cfg(target_os = "windows")]
mod win_impl {
    use super::{
        encode_ppm_p6, is_worker_expired, parse_tesseract_tsv, parse_worker_line,
        sample_luminance_and_edge, scale_and_pad_bgra, sharpen_bgra_for_ocr,
        to_high_contrast_bgra, CapturedImage, OcrRunRegistry, PlannedStrip, RawLine,
        WorkerMessage, WARM_WORKER_TTL,
    };
    use core::ffi::c_void;
    use std::collections::VecDeque;
    use std::fs;
    use std::io::{BufRead, BufReader, Write};
    use std::os::windows::process::CommandExt;
    use std::path::{Path, PathBuf};
    use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
    use std::sync::{Arc, Mutex, OnceLock};
    use std::time::Instant;

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    const SRCCOPY: u32 = 0x00CC_0020;
    const CAPTUREBLT: u32 = 0x4000_0000;
    const BI_RGB: u32 = 0;
    const DIB_RGB_COLORS: u32 = 0;
    const SM_XVIRTUALSCREEN: i32 = 76;
    const SM_YVIRTUALSCREEN: i32 = 77;
    const SM_CXVIRTUALSCREEN: i32 = 78;
    const SM_CYVIRTUALSCREEN: i32 = 79;

    #[repr(C)]
    struct BitmapInfoHeader {
        bi_size: u32,
        bi_width: i32,
        bi_height: i32,
        bi_planes: u16,
        bi_bit_count: u16,
        bi_compression: u32,
        bi_size_image: u32,
        bi_x_pels_per_meter: i32,
        bi_y_pels_per_meter: i32,
        bi_clr_used: u32,
        bi_clr_important: u32,
    }

    #[repr(C)]
    struct BitmapInfo {
        bmi_header: BitmapInfoHeader,
        bmi_colors: [u32; 1],
    }

    #[link(name = "user32")]
    extern "system" {
        fn GetDC(hwnd: *mut c_void) -> *mut c_void;
        fn ReleaseDC(hwnd: *mut c_void, hdc: *mut c_void) -> i32;
        fn GetSystemMetrics(n_index: i32) -> i32;
        fn SetProcessDPIAware() -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn GetModuleHandleW(lp_module_name: *const u16) -> *mut c_void;
        fn GetProcAddress(h_module: *mut c_void, lp_proc_name: *const u8) -> *mut c_void;
    }

    #[link(name = "gdi32")]
    extern "system" {
        fn CreateCompatibleDC(hdc: *mut c_void) -> *mut c_void;
        fn CreateCompatibleBitmap(hdc: *mut c_void, cx: i32, cy: i32) -> *mut c_void;
        fn SelectObject(hdc: *mut c_void, h: *mut c_void) -> *mut c_void;
        fn DeleteObject(ho: *mut c_void) -> i32;
        fn DeleteDC(hdc: *mut c_void) -> i32;
        fn BitBlt(
            hdc_dest: *mut c_void,
            x_dest: i32,
            y_dest: i32,
            cx: i32,
            cy: i32,
            hdc_src: *mut c_void,
            x_src: i32,
            y_src: i32,
            rop: u32,
        ) -> i32;
        fn GetDIBits(
            hdc: *mut c_void,
            hbm: *mut c_void,
            start: u32,
            c_lines: u32,
            lpv_bits: *mut c_void,
            lpbmi: *mut BitmapInfo,
            usage: u32,
        ) -> i32;
    }

    struct ScreenDcGuard(*mut c_void);
    impl Drop for ScreenDcGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    ReleaseDC(std::ptr::null_mut(), self.0);
                }
            }
        }
    }

    struct MemDcGuard(*mut c_void);
    impl Drop for MemDcGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    DeleteDC(self.0);
                }
            }
        }
    }

    struct BitmapGuard {
        hdc: *mut c_void,
        old: *mut c_void,
        hbm: *mut c_void,
    }
    impl Drop for BitmapGuard {
        fn drop(&mut self) {
            unsafe {
                if !self.hdc.is_null() && !self.old.is_null() {
                    SelectObject(self.hdc, self.old);
                }
                if !self.hbm.is_null() {
                    DeleteObject(self.hbm);
                }
            }
        }
    }

    /// Safely enable Per-Monitor DPI Awareness V2 on Win10 1703+, falling back to legacy DPI aware on older LTSC.
    fn ensure_dpi_awareness() {
        let user32: Vec<u16> = "user32.dll\0".encode_utf16().collect();
        unsafe {
            let hmod = GetModuleHandleW(user32.as_ptr());
            if !hmod.is_null() {
                let proc_ptr =
                    GetProcAddress(hmod, c"SetProcessDpiAwarenessContext".as_ptr().cast::<u8>());
                if !proc_ptr.is_null() {
                    type SetCtxFn = unsafe extern "system" fn(isize) -> i32;
                    let func: SetCtxFn = std::mem::transmute(proc_ptr);
                    // PER_MONITOR_AWARE_V2 == -4
                    if func(-4) != 0 {
                        return;
                    }
                }
            }
            let _ = SetProcessDPIAware();
        }
    }

    /// Capture a physical screen rectangle directly into a top-down BGRA8 RAM buffer.
    pub fn capture_region_bgra(x: i32, y: i32, width: i32, height: i32) -> Result<CapturedImage, String> {
        if width < 4 || height < 4 {
            return Err("Vùng chọn quá nhỏ để chụp (tối thiểu 4×4 px).".to_string());
        }
        ensure_dpi_awareness();

        let screen_dc = ScreenDcGuard(unsafe { GetDC(std::ptr::null_mut()) });
        if screen_dc.0.is_null() {
            return Err("Không thể lấy ngữ cảnh đồ họa màn hình (GetDC).".to_string());
        }
        let mem_dc = MemDcGuard(unsafe { CreateCompatibleDC(screen_dc.0) });
        if mem_dc.0.is_null() {
            return Err("Không thể tạo DC bộ nhớ (CreateCompatibleDC).".to_string());
        }
        let hbm = unsafe { CreateCompatibleBitmap(screen_dc.0, width, height) };
        if hbm.is_null() {
            return Err("Không thể tạo bitmap trên RAM (CreateCompatibleBitmap).".to_string());
        }
        let old = unsafe { SelectObject(mem_dc.0, hbm) };
        let _bm_guard = BitmapGuard {
            hdc: mem_dc.0,
            old,
            hbm,
        };

        let ok = unsafe {
            BitBlt(
                mem_dc.0,
                0,
                0,
                width,
                height,
                screen_dc.0,
                x,
                y,
                SRCCOPY | CAPTUREBLT,
            )
        };
        if ok == 0 {
            let fallback_ok = unsafe { BitBlt(mem_dc.0, 0, 0, width, height, screen_dc.0, x, y, SRCCOPY) };
            if fallback_ok == 0 {
                return Err("BitBlt thất bại khi chụp màn hình.".to_string());
            }
        }

        let buf_len = (width as usize)
            .checked_mul(height as usize)
            .and_then(|v| v.checked_mul(4))
            .ok_or_else(|| "Kích thước ảnh chụp vượt quá giới hạn RAM.".to_string())?;
        let mut pixels = vec![0u8; buf_len];

        let mut bi = BitmapInfo {
            bmi_header: BitmapInfoHeader {
                bi_size: std::mem::size_of::<BitmapInfoHeader>() as u32,
                bi_width: width,
                bi_height: -height, // negative => top-down DIB
                bi_planes: 1,
                bi_bit_count: 32,
                bi_compression: BI_RGB,
                bi_size_image: 0,
                bi_x_pels_per_meter: 0,
                bi_y_pels_per_meter: 0,
                bi_clr_used: 0,
                bi_clr_important: 0,
            },
            bmi_colors: [0],
        };

        let rows = unsafe {
            GetDIBits(
                mem_dc.0,
                hbm,
                0,
                height as u32,
                pixels.as_mut_ptr() as *mut c_void,
                &mut bi,
                DIB_RGB_COLORS,
            )
        };
        if rows == 0 {
            return Err("GetDIBits thất bại khi sao chép pixel vào RAM.".to_string());
        }

        Ok(CapturedImage {
            width: width as u32,
            height: height as u32,
            origin_x: x,
            origin_y: y,
            pixels,
        })
    }

    pub fn virtual_screen_bounds() -> (i32, i32, i32, i32) {
        ensure_dpi_awareness();
        unsafe {
            let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
            let w = GetSystemMetrics(SM_CXVIRTUALSCREEN);
            let h = GetSystemMetrics(SM_CYVIRTUALSCREEN);
            (x, y, w.max(1), h.max(1))
        }
    }

    const WINDOWS_OCR_WORKER_SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

Add-Type -AssemblyName System.Runtime.WindowsRuntime

$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and
    $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await-WinRt($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    return $netTask.Result
}

[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
[Windows.Graphics.Imaging.BitmapAlphaMode, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null

$availableObjs = @([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages)
$availableTags = @($availableObjs | ForEach-Object { [string]$_.LanguageTag })
$maxDim = 4096
try {
    $maxDim = [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension
} catch {}

function Emit-Json($obj) {
    $json = $obj | ConvertTo-Json -Compress -Depth 6
    [Console]::Out.WriteLine($json)
    [Console]::Out.Flush()
}

Emit-Json ([PSCustomObject]@{
    type = "ready"
    availableLanguages = $availableTags
    maxImageDimension = $maxDim
})

if ($availableObjs.Count -eq 0) {
    exit 0
}

function Create-EngineForTag($tag) {
    if (-not $tag -or $tag -eq "auto") {
        $eng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
        if ($eng) { return $eng }
        return [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($availableObjs[0])
    }
    $match = $availableObjs | Where-Object { $_.LanguageTag -ieq $tag } | Select-Object -First 1
    if ($match) {
        return [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($match)
    }
    return $null
}

function Run-OcrBgra([byte[]]$bytes, [int]$w, [int]$h, $engine) {
    $ibuf = [System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($bytes)
    $softBmp = [Windows.Graphics.Imaging.SoftwareBitmap]::CreateCopyFromBuffer(
        $ibuf,
        [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
        $w,
        $h,
        [Windows.Graphics.Imaging.BitmapAlphaMode]::Ignore
    )
    try {
        $ocrResult = Await-WinRt ($engine.RecognizeAsync($softBmp)) ([Windows.Media.Ocr.OcrResult])
    } finally {
        if ($softBmp) { $softBmp.Dispose() }
    }
    $linesOut = @()
    $score = 0
    if ($ocrResult -and $ocrResult.Lines) {
        foreach ($line in $ocrResult.Lines) {
            if (-not $line -or $null -eq $line.Text) { continue }
            $txt = ([string]$line.Text).Trim()
            if ($txt.Length -eq 0) { continue }
            $wordsOut = @()
            $minX = [double]::PositiveInfinity
            $minY = [double]::PositiveInfinity
            $maxX = 0.0
            $maxY = 0.0
            foreach ($word in $line.Words) {
                $wt = ([string]$word.Text).Trim()
                if ($wt.Length -eq 0) { continue }
                $r = $word.BoundingRect
                $wx = [double]$r.X
                $wy = [double]$r.Y
                $ww = [double]$r.Width
                $wh = [double]$r.Height
                if ($wx -lt $minX) { $minX = $wx }
                if ($wy -lt $minY) { $minY = $wy }
                if (($wx + $ww) -gt $maxX) { $maxX = $wx + $ww }
                if (($wy + $wh) -gt $maxY) { $maxY = $wy + $wh }
                $wordsOut += [PSCustomObject]@{ text = $wt; x = $wx; y = $wy; w = $ww; h = $wh }
            }
            if ([double]::IsInfinity($minX)) {
                $minX = 0.0; $minY = 0.0; $maxX = 1.0; $maxY = 1.0
            }
            $score += ($txt -replace '\s+', '').Length
            $linesOut += [PSCustomObject]@{
                text = $txt
                x = $minX
                y = $minY
                w = [Math]::Max(1.0, $maxX - $minX)
                h = [Math]::Max(1.0, $maxY - $minY)
                words = @($wordsOut)
            }
        }
    }
    $langTag = if ($engine.RecognizerLanguage) { [string]$engine.RecognizerLanguage.LanguageTag } else { "unknown" }
    $joinedAll = ($linesOut | ForEach-Object { $_.text }) -join "`n"
    $viChars = ([regex]::Matches($joinedAll, '[\u00C0-\u024F\u1E00-\u1EFF]')).Count
    $cjkChars = ([regex]::Matches($joinedAll, '[\u3400-\u9FFF]')).Count
    $noiseChars = ([regex]::Matches($joinedAll, "(?<=[A-Za-z])['`^~]|['`^~](?=[A-Za-z])")).Count
    $quality = $score + ($viChars * 4) + ($cjkChars * 2) - ($noiseChars * 2)
    return [PSCustomObject]@{
        lines = $linesOut
        score = $score
        viChars = $viChars
        quality = $quality
        language = $langTag
    }
}

$inStream = [Console]::OpenStandardInput()
$reader = New-Object System.IO.BinaryReader($inStream)

function Read-Exact([int]$count) {
    [byte[]]$buf = New-Object byte[] $count
    [int]$offset = 0
    while ($offset -lt $count) {
        $read = $inStream.Read($buf, $offset, $count - $offset)
        if ($read -le 0) { throw "Unexpected EOF from parent process" }
        $offset += $read
    }
    return ,$buf
}

try {
    while ($true) {
        $magicBytes = $null
        try {
            $magicBytes = Read-Exact 4
        } catch {
            break
        }
        $magic = [System.Text.Encoding]::ASCII.GetString($magicBytes)
        if ($magic -eq "END0") {
            break
        }
        if ($magic -ne "JMS1") {
            Emit-Json ([PSCustomObject]@{ type = "error"; message = "Giao thức khung OCR không hợp lệ." })
            break
        }

        [int]$stripIdx = [int]$reader.ReadUInt32()
        [int]$w = [int]$reader.ReadUInt32()
        [int]$h = [int]$reader.ReadUInt32()
        [int]$langLen = [int]$reader.ReadUInt16()
        $lang = "auto"
        if ($langLen -gt 0) {
            $langBytes = Read-Exact $langLen
            $lang = [System.Text.Encoding]::UTF8.GetString($langBytes)
        }
        [int]$byteLen = [int]$reader.ReadUInt32()
        $bgraBytes = Read-Exact $byteLen

        $engines = @()
        if ($lang -and $lang -ne "auto") {
            $chosen = Create-EngineForTag $lang
            if ($chosen) { $engines += $chosen }
        }
        if ($engines.Count -eq 0) {
            # Prefer Vietnamese OCR engine first in Auto mode when installed:
            # vi-VN accurately reads Vietnamese diacritics, ASCII English, and 12-digit codes.
            $addedTags = @()
            foreach ($lo in $availableObjs) {
                $t = [string]$lo.LanguageTag
                if ($t -like "vi*") {
                    $viEng = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lo)
                    if ($viEng) {
                        $engines += $viEng
                        $addedTags += $t.ToLowerInvariant()
                    }
                }
            }
            $primary = Create-EngineForTag "auto"
            if ($primary) {
                $pTag = if ($primary.RecognizerLanguage) { ([string]$primary.RecognizerLanguage.LanguageTag).ToLowerInvariant() } else { "" }
                if (-not ($addedTags -contains $pTag)) {
                    $engines += $primary
                    $addedTags += $pTag
                }
            }
            foreach ($lo in $availableObjs) {
                $t = [string]$lo.LanguageTag
                $tl = $t.ToLowerInvariant()
                if (-not ($addedTags -contains $tl) -and $t -like "zh*") {
                    $alt = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($lo)
                    if ($alt) {
                        $engines += $alt
                        $addedTags += $tl
                    }
                }
            }
        }

        if ($engines.Count -eq 0) {
            Emit-Json ([PSCustomObject]@{ type = "error"; message = "Không thể khởi tạo bộ OCR cho ngôn ngữ đã chọn." })
            continue
        }

        $best = Run-OcrBgra $bgraBytes $w $h $engines[0]
        if ($engines.Count -gt 1) {
            for ($i = 1; $i -lt $engines.Count; $i++) {
                $candTag = if ($engines[$i].RecognizerLanguage) { [string]$engines[$i].RecognizerLanguage.LanguageTag } else { "" }
                # If Vietnamese engine already found clear Vietnamese diacritics, skip English fallback
                if ($best.language -like "vi*" -and $best.viChars -ge 2 -and $candTag -like "en*") {
                    continue
                }
                $altRes = Run-OcrBgra $bgraBytes $w $h $engines[$i]
                $preferAlt = $false
                if ($altRes.quality -gt $best.quality) {
                    $preferAlt = $true
                } elseif ($altRes.viChars -gt $best.viChars -and $altRes.score -ge [Math]::Max(1, $best.score - 4)) {
                    $preferAlt = $true
                }
                if ($preferAlt) {
                    $best = $altRes
                }
            }
        }

        Emit-Json ([PSCustomObject]@{
            type = "strip"
            stripIndex = $stripIdx
            score = [int]$best.score
            language = $best.language
            lines = @($best.lines)
        })
    }
} catch {
    Emit-Json ([PSCustomObject]@{ type = "error"; message = [string]$_.Exception.Message })
    exit 1
}
"#;

    static SCRIPT_PATH_CACHE: OnceLock<PathBuf> = OnceLock::new();
    static WARM_WORKER: OnceLock<Mutex<Option<WarmWinWorker>>> = OnceLock::new();
    static WINRT_LANGS_CACHE: OnceLock<Mutex<Option<Vec<String>>>> = OnceLock::new();

    struct WarmWinWorker {
        child_slot: Arc<Mutex<Option<Child>>>,
        stdin: ChildStdin,
        reader: BufReader<ChildStdout>,
        stderr_tail: Arc<Mutex<VecDeque<String>>>,
        available_languages: Vec<String>,
        max_image_dimension: u32,
        last_used: Instant,
    }

    impl WarmWinWorker {
        fn is_alive(&self) -> bool {
            let Ok(mut slot) = self.child_slot.lock() else {
                return false;
            };
            match slot.as_mut() {
                Some(child) => matches!(child.try_wait(), Ok(None)),
                None => false,
            }
        }

        fn shutdown(mut self) {
            let _ = self.stdin.write_all(b"END0");
            let _ = self.stdin.flush();
            drop(self.stdin);
            if let Ok(mut slot) = self.child_slot.lock() {
                if let Some(mut c) = slot.take() {
                    let _ = c.kill();
                    let _ = c.wait();
                }
            }
        }

        fn format_stderr_hint(&self) -> String {
            let Ok(guard) = self.stderr_tail.lock() else {
                return String::new();
            };
            if guard.is_empty() {
                return String::new();
            }
            let joined = guard.iter().cloned().collect::<Vec<_>>().join(" | ");
            format!(" [stderr: {joined}]")
        }
    }

    fn warm_pool() -> &'static Mutex<Option<WarmWinWorker>> {
        WARM_WORKER.get_or_init(|| Mutex::new(None))
    }

    pub fn shutdown_warm_worker() {
        let taken = warm_pool().lock().ok().and_then(|mut g| g.take());
        if let Some(worker) = taken {
            worker.shutdown();
        }
        if let Ok(mut cached) = WINRT_LANGS_CACHE.get_or_init(|| Mutex::new(None)).lock() {
            *cached = None;
        }
    }

    fn resolve_app_data_dir(cache_dir: Option<&PathBuf>) -> Option<PathBuf> {
        if let Some(dir) = cache_dir {
            if let Some(parent) = dir.parent() {
                return Some(parent.to_path_buf());
            }
        }
        std::env::var_os("APPDATA").map(|base| PathBuf::from(base).join("com.autoclicker.app"))
    }

    fn find_tesseract_exe(app_data_dir: Option<&PathBuf>) -> Option<PathBuf> {
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Some(data_dir) = app_data_dir {
            candidates.push(data_dir.join("ocr").join("tesseract").join("tesseract.exe"));
        }
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            candidates.push(
                PathBuf::from(local)
                    .join("Programs")
                    .join("Tesseract-OCR")
                    .join("tesseract.exe"),
            );
        }
        if let Some(pf) = std::env::var_os("ProgramFiles") {
            candidates.push(PathBuf::from(pf).join("Tesseract-OCR").join("tesseract.exe"));
        }
        if let Some(pf86) = std::env::var_os("ProgramFiles(x86)") {
            candidates.push(
                PathBuf::from(pf86)
                    .join("Tesseract-OCR")
                    .join("tesseract.exe"),
            );
        }
        for path in candidates {
            if path.is_file() {
                return Some(path);
            }
        }
        if let Some(path_var) = std::env::var_os("PATH") {
            for entry in std::env::split_paths(&path_var) {
                let candidate = entry.join("tesseract.exe");
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        None
    }

    fn find_vietnamese_tessdata(
        app_data_dir: Option<&PathBuf>,
        exe_path: &Path,
    ) -> Option<PathBuf> {
        if let Some(data_dir) = app_data_dir {
            let app_tessdata = data_dir.join("ocr").join("tessdata");
            if app_tessdata.join("vie.traineddata").is_file() {
                return Some(app_tessdata);
            }
        }
        if let Some(parent) = exe_path.parent() {
            let sys_tessdata = parent.join("tessdata");
            if sys_tessdata.join("vie.traineddata").is_file() {
                return Some(sys_tessdata);
            }
        }
        None
    }

    pub fn find_tesseract_vietnamese(cache_dir: Option<&PathBuf>) -> Option<(PathBuf, PathBuf)> {
        let app_data_dir = resolve_app_data_dir(cache_dir);
        let exe = find_tesseract_exe(app_data_dir.as_ref())?;
        let tessdata = find_vietnamese_tessdata(app_data_dir.as_ref(), &exe)?;
        Some((exe, tessdata))
    }

    fn cached_winrt_languages() -> Vec<String> {
        let slot = WINRT_LANGS_CACHE.get_or_init(|| Mutex::new(None));
        if let Ok(guard) = slot.lock() {
            if let Some(langs) = guard.as_ref() {
                return langs.clone();
            }
        }
        let fresh = list_available_languages();
        if let Ok(mut guard) = slot.lock() {
            *guard = Some(fresh.clone());
        }
        fresh
    }

    fn merge_available_langs(mut base: Vec<String>, has_vi: bool) -> Vec<String> {
        if has_vi
            && !base
                .iter()
                .any(|l| l.to_ascii_lowercase().starts_with("vi"))
        {
            base.insert(0, "vi-VN".to_string());
        }
        base
    }

    #[allow(clippy::too_many_arguments)]
    fn run_single_tesseract_pass(
        exe: &Path,
        tessdata_dir: &Path,
        img: &CapturedImage,
        lang_arg: &str,
        psm: &str,
        run_id: &str,
        registry: &Arc<OcrRunRegistry>,
        child_slot: &Arc<Mutex<Option<Child>>>,
    ) -> Result<Vec<RawLine>, String> {
        let ppm_bytes = encode_ppm_p6(img);
        let tessdata_str = tessdata_dir.to_string_lossy().into_owned();

        let mut cmd = Command::new(exe);
        cmd.args([
            "stdin",
            "stdout",
            "--tessdata-dir",
            &tessdata_str,
            "--dpi",
            "300",
            "--psm",
            psm,
            "-l",
            lang_arg,
            "-c",
            "tessedit_create_tsv=1",
            "-c",
            "tessedit_create_txt=0",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

        let mut child = cmd
            .spawn()
            .map_err(|err| format!("Không thể khởi chạy Tesseract OCR tiếng Việt: {err}"))?;

        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Không thể mở stdin Tesseract OCR.".to_string())?;
        if let Ok(mut slot) = child_slot.lock() {
            *slot = Some(child);
        }
        if !registry.attach_child(run_id, Arc::clone(child_slot)) {
            return Err("CANCELLED".to_string());
        }

        let writer_handle = std::thread::spawn(move || {
            let _ = stdin.write_all(&ppm_bytes);
            let _ = stdin.flush();
            drop(stdin);
        });

        let output = {
            let maybe_child = child_slot.lock().ok().and_then(|mut s| s.take());
            registry.detach_child(run_id);
            let Some(c) = maybe_child else {
                let _ = writer_handle.join();
                return Err("CANCELLED".to_string());
            };
            let res = c
                .wait_with_output()
                .map_err(|err| format!("Lỗi chờ Tesseract OCR hoàn tất: {err}"));
            let _ = writer_handle.join();
            res?
        };

        if registry.is_cancelled(run_id) {
            return Err("CANCELLED".to_string());
        }
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(format!("Tesseract OCR tiếng Việt thất bại: {stderr}"));
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        Ok(parse_tesseract_tsv(&stdout))
    }

    #[allow(clippy::too_many_arguments)]
    pub fn run_tesseract_strips_win<F>(
        exe: &Path,
        tessdata_dir: &Path,
        crop: &CapturedImage,
        planned_strips: Vec<PlannedStrip>,
        run_id: &str,
        registry: &Arc<OcrRunRegistry>,
        child_slot: &Arc<Mutex<Option<Child>>>,
        mut on_strip_done: F,
    ) -> Result<super::StripBatchOutput, String>
    where
        F: FnMut(usize, usize, &[String], &str),
    {
        let has_eng = tessdata_dir.join("eng.traineddata").is_file();
        let lang_arg = if has_eng { "vie+eng" } else { "vie" };
        let total_strips = planned_strips.len();
        let mut results: Vec<(PlannedStrip, Vec<RawLine>)> = Vec::with_capacity(total_strips);

        for strip in planned_strips {
            if registry.is_cancelled(run_id) {
                return Err("CANCELLED".to_string());
            }
            let raw_strip = crop.crop_rows(strip.src_y_start, strip.src_y_end)?;
            let (avg_lum, edge_bg) = sample_luminance_and_edge(&raw_strip);
            let scaled = scale_and_pad_bgra(&raw_strip, strip.scale, strip.pad, edge_bg);
            let prep = if strip.scale > 1.05 {
                sharpen_bgra_for_ocr(&scaled, 0.45)
            } else {
                scaled
            };
            let is_dark = avg_lum < 140.0;
            let primary_alt;
            let primary_img = if is_dark {
                primary_alt = to_high_contrast_bgra(&prep, true);
                &primary_alt
            } else {
                &prep
            };

            let mut lines = run_single_tesseract_pass(
                exe,
                tessdata_dir,
                primary_img,
                lang_arg,
                "6",
                run_id,
                registry,
                child_slot,
            )?;

            if lines.is_empty() && !registry.is_cancelled(run_id) {
                let fallback_img = if is_dark {
                    prep.clone()
                } else {
                    to_high_contrast_bgra(&prep, false)
                };
                if let Ok(alt) = run_single_tesseract_pass(
                    exe,
                    tessdata_dir,
                    &fallback_img,
                    lang_arg,
                    if raw_strip.height < 80 { "7" } else { "6" },
                    run_id,
                    registry,
                    child_slot,
                ) {
                    if !alt.is_empty() {
                        lines = alt;
                    }
                }
            }

            let partial: Vec<String> = lines.iter().map(|l| l.text.clone()).collect();
            on_strip_done(strip.index + 1, total_strips, &partial, "vi-VN");
            results.push((strip, lines));
        }

        let available = merge_available_langs(cached_winrt_languages(), true);
        Ok((available, results, "vi-VN".to_string()))
    }

    fn ensure_worker_script_file(cache_dir: Option<&PathBuf>) -> Result<PathBuf, String> {
        if let Some(cached) = SCRIPT_PATH_CACHE.get() {
            if cached.exists() {
                return Ok(cached.clone());
            }
        }

        let dir = match cache_dir {
            Some(d) => {
                let _ = fs::create_dir_all(d);
                d.clone()
            }
            None => std::env::temp_dir(),
        };
        let script_path = dir.join("jms_ocr_worker_v4.ps1");
        let mut expected = Vec::with_capacity(WINDOWS_OCR_WORKER_SCRIPT.len() + 3);
        expected.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
        expected.extend_from_slice(WINDOWS_OCR_WORKER_SCRIPT.as_bytes());
        let needs_write = match fs::read(&script_path) {
            Ok(existing) => existing != expected,
            Err(_) => true,
        };
        if needs_write {
            fs::write(&script_path, &expected)
                .map_err(|err| format!("Không thể ghi script worker OCR Windows: {err}"))?;
        }
        let _ = SCRIPT_PATH_CACHE.set(script_path.clone());
        Ok(script_path)
    }

    fn spawn_warm_worker(cache_dir: Option<&PathBuf>) -> Result<WarmWinWorker, String> {
        let script_path = ensure_worker_script_file(cache_dir)?;
        let mut child = Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
            ])
            .arg(&script_path)
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|err| format!("Không thể khởi chạy worker OCR Windows: {err}"))?;

        let stdin = child
            .stdin
            .take()
            .ok_or_else(|| "Không thể mở stdin worker OCR.".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Không thể mở stdout worker OCR.".to_string())?;
        let stderr = child.stderr.take();
        let stderr_tail = Arc::new(Mutex::new(VecDeque::<String>::with_capacity(20)));
        if let Some(err_stream) = stderr {
            let tail_clone = Arc::clone(&stderr_tail);
            std::thread::spawn(move || {
                let err_reader = BufReader::new(err_stream);
                for line in err_reader.lines().map_while(Result::ok) {
                    let trimmed = line.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    if let Ok(mut buf) = tail_clone.lock() {
                        if buf.len() >= 20 {
                            buf.pop_front();
                        }
                        buf.push_back(trimmed.chars().take(180).collect());
                    }
                }
            });
        }

        let mut reader = BufReader::new(stdout);
        let mut line_buf = String::new();
        reader
            .read_line(&mut line_buf)
            .map_err(|err| format!("Worker OCR không phản hồi khởi tạo: {err}"))?;

        let (available_languages, max_image_dimension) = match parse_worker_line(&line_buf)? {
            WorkerMessage::Ready {
                available_languages,
                max_image_dimension,
            } => (available_languages, max_image_dimension),
            WorkerMessage::Error { message } => return Err(message),
            _ => return Err("Phản hồi khởi tạo worker OCR không đúng định dạng.".to_string()),
        };

        Ok(WarmWinWorker {
            child_slot: Arc::new(Mutex::new(Some(child))),
            stdin,
            reader,
            stderr_tail,
            available_languages,
            max_image_dimension,
            last_used: Instant::now(),
        })
    }

    fn send_frame_and_read(
        worker: &mut WarmWinWorker,
        strip_index: usize,
        img: &CapturedImage,
        lang_bytes: &[u8],
        run_id: &str,
        registry: &Arc<OcrRunRegistry>,
    ) -> Result<(usize, String, Vec<RawLine>), String> {
        let lang_len = u16::try_from(lang_bytes.len()).unwrap_or(0);
        let byte_len = u32::try_from(img.pixels.len())
            .map_err(|_| "Kích thước dải ảnh OCR vượt quá giới hạn.".to_string())?;

        worker
            .stdin
            .write_all(b"JMS1")
            .and_then(|_| worker.stdin.write_all(&(strip_index as u32).to_le_bytes()))
            .and_then(|_| worker.stdin.write_all(&img.width.to_le_bytes()))
            .and_then(|_| worker.stdin.write_all(&img.height.to_le_bytes()))
            .and_then(|_| worker.stdin.write_all(&lang_len.to_le_bytes()))
            .and_then(|_| {
                if lang_len > 0 {
                    worker.stdin.write_all(&lang_bytes[..lang_len as usize])
                } else {
                    Ok(())
                }
            })
            .and_then(|_| worker.stdin.write_all(&byte_len.to_le_bytes()))
            .and_then(|_| worker.stdin.write_all(&img.pixels))
            .and_then(|_| worker.stdin.flush())
            .map_err(|err| {
                if registry.is_cancelled(run_id) {
                    "CANCELLED".to_string()
                } else {
                    format!(
                        "Lỗi gửi dữ liệu ảnh tới worker OCR: {err}{}",
                        worker.format_stderr_hint()
                    )
                }
            })?;

        let mut line_buf = String::new();
        let read_res = worker.reader.read_line(&mut line_buf);
        if registry.is_cancelled(run_id) {
            return Err("CANCELLED".to_string());
        }
        read_res.map_err(|err| {
            format!(
                "Lỗi đọc kết quả dải OCR: {err}{}",
                worker.format_stderr_hint()
            )
        })?;
        if line_buf.trim().is_empty() {
            return Err(format!(
                "Worker OCR dừng đột ngột khi đang nhận diện.{}",
                worker.format_stderr_hint()
            ));
        }

        match parse_worker_line(&line_buf)? {
            WorkerMessage::Strip {
                score,
                language,
                lines,
                ..
            } => Ok((score, language, lines)),
            WorkerMessage::Error { message } => Err(message),
            _ => Err("Phản hồi dải OCR không hợp lệ.".to_string()),
        }
    }

    pub fn spawn_and_run_worker<F>(
        cache_dir: Option<&PathBuf>,
        crop: &CapturedImage,
        strips_fn: impl FnOnce(u32) -> (f32, Vec<PlannedStrip>),
        preferred_language: &str,
        run_id: &str,
        registry: &Arc<OcrRunRegistry>,
        mut on_strip_done: F,
    ) -> Result<super::StripBatchOutput, String>
    where
        F: FnMut(usize, usize, &[String], &str),
    {
        // Reuse warm worker when alive and within idle TTL; otherwise recycle cleanly.
        let mut worker = {
            let existing = warm_pool().lock().ok().and_then(|mut g| g.take());
            match existing {
                Some(w)
                    if !is_worker_expired(w.last_used, Instant::now(), WARM_WORKER_TTL)
                        && w.is_alive() =>
                {
                    w
                }
                Some(stale) => {
                    stale.shutdown();
                    spawn_warm_worker(cache_dir)?
                }
                None => spawn_warm_worker(cache_dir)?,
            }
        };

        if !registry.attach_child(run_id, Arc::clone(&worker.child_slot)) {
            worker.shutdown();
            return Err("CANCELLED".to_string());
        }

        let available_langs = merge_available_langs(
            worker.available_languages.clone(),
            find_tesseract_vietnamese(cache_dir).is_some(),
        );
        if let Ok(mut cached) = WINRT_LANGS_CACHE.get_or_init(|| Mutex::new(None)).lock() {
            *cached = Some(worker.available_languages.clone());
        }
        if available_langs.is_empty() {
            registry.detach_child(run_id);
            worker.shutdown();
            return Ok((available_langs, Vec::new(), String::new()));
        }

        let (_scale, planned_strips) = strips_fn(worker.max_image_dimension);
        let total_strips = planned_strips.len();
        let mut results: Vec<(PlannedStrip, Vec<RawLine>)> = Vec::with_capacity(total_strips);
        let mut chosen_lang = String::new();
        let lang_bytes = preferred_language.as_bytes();

        for strip in planned_strips {
            if registry.is_cancelled(run_id) {
                registry.detach_child(run_id);
                worker.shutdown();
                return Err("CANCELLED".to_string());
            }

            let raw_strip = match crop.crop_rows(strip.src_y_start, strip.src_y_end) {
                Ok(v) => v,
                Err(err) => {
                    registry.detach_child(run_id);
                    worker.last_used = Instant::now();
                    if let Ok(mut pool) = warm_pool().lock() {
                        *pool = Some(worker);
                    }
                    return Err(err);
                }
            };
            let (avg_lum, edge_bg) = sample_luminance_and_edge(&raw_strip);
            let scaled = scale_and_pad_bgra(&raw_strip, strip.scale, strip.pad, edge_bg);
            let prep = if strip.scale > 1.05 {
                sharpen_bgra_for_ocr(&scaled, 0.45)
            } else {
                scaled
            };
            let is_dark = avg_lum < 140.0;

            let primary_alt;
            let primary_img = if is_dark {
                primary_alt = to_high_contrast_bgra(&prep, true);
                &primary_alt
            } else {
                &prep
            };

            let (mut best_score, mut best_lang, mut best_lines) = match send_frame_and_read(
                &mut worker,
                strip.index,
                primary_img,
                lang_bytes,
                run_id,
                registry,
            ) {
                Ok(res) => res,
                Err(err) => {
                    registry.detach_child(run_id);
                    worker.shutdown();
                    return Err(err);
                }
            };

            // Fast Rust-computed fallback pass when first attempt found very few characters.
            if best_score < 4 && !registry.is_cancelled(run_id) {
                let fallback_alt;
                let fallback_img = if is_dark {
                    &prep
                } else {
                    fallback_alt = to_high_contrast_bgra(&prep, false);
                    &fallback_alt
                };
                if let Ok((s2, l2, lines2)) = send_frame_and_read(
                    &mut worker,
                    strip.index,
                    fallback_img,
                    lang_bytes,
                    run_id,
                    registry,
                ) {
                    if s2 > best_score {
                        best_score = s2;
                        best_lang = l2;
                        best_lines = lines2;
                    }
                }
                if best_score == 0 && !is_dark && !registry.is_cancelled(run_id) {
                    let inv_img = to_high_contrast_bgra(&prep, true);
                    if let Ok((s3, l3, lines3)) = send_frame_and_read(
                        &mut worker,
                        strip.index,
                        &inv_img,
                        lang_bytes,
                        run_id,
                        registry,
                    ) {
                        if s3 > best_score {
                            best_lang = l3;
                            best_lines = lines3;
                        }
                    }
                }
            }

            if chosen_lang.is_empty() && !best_lang.is_empty() {
                chosen_lang = best_lang.clone();
            }
            let partial: Vec<String> = best_lines.iter().map(|l| l.text.clone()).collect();
            on_strip_done(strip.index + 1, total_strips, &partial, &best_lang);
            results.push((strip, best_lines));
        }

        // Return healthy warm worker to pool for instant reuse on subsequent snips.
        registry.detach_child(run_id);
        worker.last_used = Instant::now();
        if let Ok(mut pool) = warm_pool().lock() {
            if let Some(old) = pool.replace(worker) {
                old.shutdown();
            }
        } else {
            worker.shutdown();
        }

        Ok((available_langs, results, chosen_lang))
    }

    pub fn list_available_languages() -> Vec<String> {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime] | Out-Null
@([Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) | ForEach-Object { [string]$_.LanguageTag }
"#;
        let Ok(out) = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", script])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        else {
            return Vec::new();
        };
        if !out.status.success() {
            return Vec::new();
        }
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect()
    }

    fn download_file_curl(url: &str, dest: &Path) -> Result<(), String> {
        let dest_str = dest.to_string_lossy().into_owned();
        let out = Command::new("curl.exe")
            .args(["-fsSL", "--retry", "2", "-o", &dest_str, url])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|err| format!("Không thể chạy curl.exe để tải dữ liệu OCR: {err}"))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(format!("Tải tệp thất bại từ {url}: {stderr}"));
        }
        Ok(())
    }

    pub fn install_vietnamese_tesseract(app_data_dir: Option<&PathBuf>) -> Result<Vec<String>, String> {
        let resolved_data_dir = app_data_dir
            .cloned()
            .or_else(|| resolve_app_data_dir(None))
            .ok_or_else(|| "Không xác định được thư mục dữ liệu ứng dụng.".to_string())?;

        let tessdata_dir = resolved_data_dir.join("ocr").join("tessdata");
        fs::create_dir_all(&tessdata_dir)
            .map_err(|err| format!("Không thể tạo thư mục tessdata: {err}"))?;

        if find_tesseract_exe(Some(&resolved_data_dir)).is_none() {
            let install_dir = std::env::var_os("LOCALAPPDATA")
                .map(|l| PathBuf::from(l).join("Programs").join("Tesseract-OCR"))
                .unwrap_or_else(|| resolved_data_dir.join("ocr").join("tesseract"));
            let override_arg = format!("/CURRENTUSER /S /D={}", install_dir.display());
            let out = Command::new("winget")
                .args([
                    "install",
                    "--id",
                    "UB-Mannheim.TesseractOCR",
                    "--exact",
                    "--silent",
                    "--accept-package-agreements",
                    "--accept-source-agreements",
                    "--override",
                    &override_arg,
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|err| {
                    format!(
                        "Không thể chạy winget để cài Tesseract OCR ({err}). Bạn có thể tải thủ công từ UB-Mannheim Tesseract."
                    )
                })?;

            if !out.status.success() && find_tesseract_exe(Some(&resolved_data_dir)).is_none() {
                let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
                let detail = if !stderr.is_empty() { stderr } else { stdout };
                return Err(format!(
                    "Cài đặt Tesseract OCR tiếng Việt qua winget chưa thành công: {detail}"
                ));
            }
        }

        let vie_dest = tessdata_dir.join("vie.traineddata");
        if !vie_dest.is_file()
            && download_file_curl(
                "https://github.com/tesseract-ocr/tessdata_best/raw/main/vie.traineddata",
                &vie_dest,
            )
            .is_err()
        {
            download_file_curl(
                "https://github.com/tesseract-ocr/tessdata_fast/raw/main/vie.traineddata",
                &vie_dest,
            )?;
        }

        let eng_dest = tessdata_dir.join("eng.traineddata");
        if !eng_dest.is_file() {
            let _ = download_file_curl(
                "https://github.com/tesseract-ocr/tessdata_fast/raw/main/eng.traineddata",
                &eng_dest,
            );
        }

        if find_tesseract_exe(Some(&resolved_data_dir)).is_none() || !vie_dest.is_file() {
            return Err(
                "Chưa tìm thấy tesseract.exe hoặc vie.traineddata sau khi cài đặt.".to_string(),
            );
        }

        shutdown_warm_worker();
        Ok(merge_available_langs(list_available_languages(), true))
    }

    pub fn install_ocr_pack(
        capability: &str,
        display_tag: &str,
        app_data_dir: Option<&PathBuf>,
    ) -> Result<Vec<String>, String> {
        if display_tag == "vi-VN" {
            return install_vietnamese_tesseract(app_data_dir);
        }

        let ps_cmd = format!(
            "$ErrorActionPreference='Stop'; \
             $cap='{capability}'; \
             $isAdmin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator); \
             if ($isAdmin) {{ \
                 Add-WindowsCapability -Online -Name $cap | Out-Null; \
             }} else {{ \
                 $inner = \"try {{ Add-WindowsCapability -Online -Name '{capability}' | Out-Null; exit 0 }} catch {{ Write-Host `$_.Exception.Message -ForegroundColor Red; exit 1 }}\"; \
                 $p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList @('-NoProfile','-ExecutionPolicy','Bypass','-Command',$inner); \
                 if (-not $p -or $p.ExitCode -ne 0) {{ throw ('Cài đặt gói OCR thất bại (ExitCode=' + ($p.ExitCode) + ').') }} \
             }}"
        );

        let output = Command::new("powershell.exe")
            .args(["-NoProfile", "-NonInteractive", "-Command", &ps_cmd])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|err| {
                format!("Không thể khởi chạy PowerShell cài gói OCR {display_tag}: {err}")
            })?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            let lower = stderr.to_ascii_lowercase();
            if lower.contains("canceled by the user") || lower.contains("hủy") {
                return Err("Bạn đã hủy hộp thoại cấp quyền Admin (UAC).".to_string());
            }
            return Err(format!(
                "Không thể cài tự động gói OCR {display_tag} (cần kết nối mạng & Windows Update; trên Windows 10 LTSC cần nguồn ISO FoD qua DISM). Chi tiết: {stderr}"
            ));
        }

        shutdown_warm_worker();
        let has_vi = find_tesseract_vietnamese(None).is_some();
        Ok(merge_available_langs(list_available_languages(), has_vi))
    }
}

#[cfg(not(target_os = "windows"))]
mod non_win_impl {
    use super::{
        encode_ppm_p6, parse_ppm_p6, parse_tesseract_tsv, sample_luminance_and_edge,
        scale_and_pad_bgra, CapturedImage, OcrRunRegistry, PlannedStrip,
    };
    use std::io::Write;
    use std::path::PathBuf;
    use std::process::{Child, Command, Stdio};
    use std::sync::{Arc, Mutex};
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TempFileGuard(PathBuf);
    impl Drop for TempFileGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }

    pub fn capture_region_bgra(x: i32, y: i32, width: i32, height: i32) -> Result<CapturedImage, String> {
        if width < 4 || height < 4 {
            return Err("Vùng chọn quá nhỏ để chụp (tối thiểu 4×4 px).".to_string());
        }

        let geometry_grim = format!("{x},{y} {width}x{height}");
        let mut errors: Vec<String> = Vec::new();
        match Command::new("grim")
            .args(["-g", &geometry_grim, "-t", "ppm", "-"])
            .output()
        {
            Ok(out) if out.status.success() => {
                let mut img = parse_ppm_p6(&out.stdout)?;
                img.origin_x = x;
                img.origin_y = y;
                return Ok(img);
            }
            Ok(out) => {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                if !err.is_empty() {
                    errors.push(format!("grim: {err}"));
                }
            }
            Err(_) => {}
        }

        let geometry_magick = format!("{width}x{height}+{x}+{y}");
        for (bin, args) in [
            (
                "magick",
                vec![
                    "import",
                    "-window",
                    "root",
                    "-crop",
                    geometry_magick.as_str(),
                    "-depth",
                    "8",
                    "ppm:-",
                ],
            ),
            (
                "import",
                vec![
                    "-window",
                    "root",
                    "-crop",
                    geometry_magick.as_str(),
                    "-depth",
                    "8",
                    "ppm:-",
                ],
            ),
        ] {
            match Command::new(bin).args(&args).output() {
                Ok(out) if out.status.success() => {
                    let mut img = parse_ppm_p6(&out.stdout)?;
                    img.origin_x = x;
                    img.origin_y = y;
                    return Ok(img);
                }
                Ok(out) => {
                    let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                    if !err.is_empty() {
                        errors.push(format!("{bin}: {err}"));
                    }
                }
                Err(_) => {}
            }
        }

        // Fallback: scrot saves PNG safely (-o overwrite), then converts via magick/convert to PPM stdout.
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let temp_path = std::env::temp_dir().join(format!("jms_ocr_fallback_{ts}.png"));
        let _guard = TempFileGuard(temp_path.clone());
        let geometry_scrot = format!("{x},{y},{width},{height}");
        let path_str = temp_path.to_string_lossy().into_owned();
        if let Ok(status) = Command::new("scrot")
            .args(["-o", "-a", &geometry_scrot, &path_str])
            .status()
        {
            if status.success() && temp_path.exists() {
                for (bin, args) in [
                    ("magick", vec![path_str.as_str(), "-depth", "8", "ppm:-"]),
                    ("convert", vec![path_str.as_str(), "-depth", "8", "ppm:-"]),
                ] {
                    if let Ok(out) = Command::new(bin).args(&args).output() {
                        if out.status.success() && out.stdout.starts_with(b"P6") {
                            let mut img = parse_ppm_p6(&out.stdout)?;
                            img.origin_x = x;
                            img.origin_y = y;
                            return Ok(img);
                        }
                    }
                }
                errors.push(
                    "scrot đã chụp PNG nhưng thiếu ImageMagick (`magick`/`convert`) để chuyển sang PPM."
                        .to_string(),
                );
            }
        }

        let detail = if errors.is_empty() {
            String::new()
        } else {
            format!(" ({})", errors.join("; "))
        };
        Err(format!(
            "Trên Linux cần cài `grim` (Wayland) hoặc `imagemagick` (`magick`/`import`)/`scrot` và `tesseract` để chụp/nhận diện chữ.{detail}"
        ))
    }

    pub fn list_tesseract_languages() -> Vec<String> {
        let Ok(out) = Command::new("tesseract").arg("--list-langs").output() else {
            return Vec::new();
        };
        if !out.status.success() {
            return Vec::new();
        }
        let text = String::from_utf8_lossy(&out.stdout);
        text.lines()
            .skip(1)
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty())
            .collect()
    }

    pub fn run_tesseract_strips<F>(
        crop: &CapturedImage,
        planned_strips: Vec<PlannedStrip>,
        preferred_language: &str,
        run_id: &str,
        registry: &Arc<OcrRunRegistry>,
        child_slot: &Arc<Mutex<Option<Child>>>,
        mut on_strip_done: F,
    ) -> Result<super::StripBatchOutput, String>
    where
        F: FnMut(usize, usize, &[String], &str),
    {
        let available_langs = list_tesseract_languages();
        if available_langs.is_empty() {
            return Err("Không tìm thấy lệnh `tesseract` hoặc gói ngôn ngữ OCR trên Linux.".to_string());
        }

        let mapped_lang = if preferred_language.is_empty()
            || preferred_language.eq_ignore_ascii_case("auto")
        {
            if available_langs.iter().any(|l| l == "vie") && available_langs.iter().any(|l| l == "eng") {
                "vie+eng".to_string()
            } else if available_langs.iter().any(|l| l == "eng") {
                "eng".to_string()
            } else {
                available_langs[0].clone()
            }
        } else {
            let lower = preferred_language.to_ascii_lowercase();
            if lower.starts_with("vi") && available_langs.iter().any(|l| l == "vie") {
                "vie".to_string()
            } else if lower.starts_with("zh") && available_langs.iter().any(|l| l == "chi_sim") {
                "chi_sim".to_string()
            } else if lower.starts_with("en") && available_langs.iter().any(|l| l == "eng") {
                "eng".to_string()
            } else {
                preferred_language.to_string()
            }
        };

        let total_strips = planned_strips.len();
        let mut results = Vec::with_capacity(total_strips);

        for strip in planned_strips {
            if registry.is_cancelled(run_id) {
                return Err("CANCELLED".to_string());
            }

            let raw_strip = crop.crop_rows(strip.src_y_start, strip.src_y_end)?;
            let (_avg_lum, edge_bg) = sample_luminance_and_edge(&raw_strip);
            let prep = scale_and_pad_bgra(&raw_strip, strip.scale, strip.pad, edge_bg);
            let ppm_bytes = encode_ppm_p6(&prep);

            let mut cmd = Command::new("tesseract");
            cmd.args([
                "stdin",
                "stdout",
                "--dpi",
                "300",
                "--psm",
                "6",
                "-l",
                &mapped_lang,
                "-c",
                "tessedit_create_tsv=1",
                "-c",
                "tessedit_create_txt=0",
            ])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
            let mut child = cmd
                .spawn()
                .map_err(|err| format!("Không thể khởi chạy `tesseract`: {err}"))?;

            let mut stdin = child
                .stdin
                .take()
                .ok_or_else(|| "Không thể mở stdin tesseract.".to_string())?;
            if let Ok(mut slot) = child_slot.lock() {
                *slot = Some(child);
            }
            if !registry.attach_child(run_id, Arc::clone(child_slot)) {
                return Err("CANCELLED".to_string());
            }

            // Write PPM bytes on a dedicated short-lived thread so stdout/stderr pipes drain
            // concurrently inside `wait_with_output()` without deadlocking on large strips.
            let writer_handle = std::thread::spawn(move || {
                let _ = stdin.write_all(&ppm_bytes);
                let _ = stdin.flush();
                drop(stdin);
            });

            let output = {
                let maybe_child = child_slot.lock().ok().and_then(|mut s| s.take());
                registry.detach_child(run_id);
                let Some(c) = maybe_child else {
                    let _ = writer_handle.join();
                    return Err("CANCELLED".to_string());
                };
                let res = c
                    .wait_with_output()
                    .map_err(|err| format!("Lỗi chờ tesseract hoàn tất: {err}"));
                let _ = writer_handle.join();
                res?
            };

            if registry.is_cancelled(run_id) {
                return Err("CANCELLED".to_string());
            }
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                return Err(format!("Tesseract OCR thất bại: {stderr}"));
            }

            let stdout = String::from_utf8_lossy(&output.stdout);
            let lines = parse_tesseract_tsv(&stdout);
            let partial: Vec<String> = lines.iter().map(|l| l.text.clone()).collect();
            on_strip_done(strip.index + 1, total_strips, &partial, &mapped_lang);
            results.push((strip, lines));
        }

        Ok((available_langs, results, mapped_lang))
    }
}

/// Capture a physical screen rectangle strictly in RAM.
pub fn capture_screen_region_bgra(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
) -> Result<CapturedImage, String> {
    #[cfg(target_os = "windows")]
    {
        win_impl::capture_region_bgra(x, y, width, height)
    }
    #[cfg(not(target_os = "windows"))]
    {
        non_win_impl::capture_region_bgra(x, y, width, height)
    }
}

/// Return virtual desktop screen bounds `(x, y, width, height)` in physical pixels on Windows.
#[cfg(target_os = "windows")]
#[allow(dead_code)]
pub fn virtual_screen_bounds() -> (i32, i32, i32, i32) {
    win_impl::virtual_screen_bounds()
}

/// Resolve a supported OCR language tag into a strict Windows Feature-on-Demand capability name.
pub fn resolve_windows_ocr_capability(language_tag: &str) -> Result<(&'static str, &'static str), String> {
    match language_tag.trim().to_ascii_lowercase().as_str() {
        "vi" | "vi-vn" => Ok(("Language.OCR~~~vi-VN~0.0.1.0", "vi-VN")),
        "zh" | "zh-cn" | "zh-hans" | "zh-hans-cn" => {
            Ok(("Language.OCR~~~zh-Hans~0.0.1.0", "zh-Hans-CN"))
        }
        "en" | "en-us" => Ok(("Language.OCR~~~en-US~0.0.1.0", "en-US")),
        other => Err(format!(
            "Gói ngôn ngữ OCR \"{other}\" không nằm trong danh sách cài tự động (hỗ trợ vi-VN, zh-Hans-CN, en-US)."
        )),
    }
}

/// Install a Windows OCR language pack (`vi-VN` via Tesseract OCR `vie`, `zh-Hans`/`en-US` via FoD).
pub fn install_windows_ocr_pack(
    language_tag: &str,
    app_data_dir: Option<&PathBuf>,
) -> Result<Vec<String>, String> {
    let (capability, display_tag) = resolve_windows_ocr_capability(language_tag)?;
    #[cfg(target_os = "windows")]
    {
        win_impl::install_ocr_pack(capability, display_tag, app_data_dir)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (capability, app_data_dir);
        Err(format!(
            "Trên Linux hãy cài gói Tesseract tương ứng (ví dụ: `sudo apt install tesseract-ocr-vie tesseract-ocr-chi-sim`) cho {display_tag}."
        ))
    }
}

/// Gracefully shut down any cached warm OCR worker on application exit.
pub fn shutdown_warm_worker() {
    #[cfg(target_os = "windows")]
    {
        win_impl::shutdown_warm_worker();
    }
}

/// Execute cancellable, strip-aware OCR with incremental `ocr-progress` callbacks.
#[allow(clippy::too_many_arguments)]
pub fn run_ocr_with_progress<F>(
    crop: CapturedImage,
    transform: ViewportTransform,
    preferred_language: Option<&str>,
    run_id: String,
    cache_dir: Option<&PathBuf>,
    registry: Arc<OcrRunRegistry>,
    mut emit_progress: F,
) -> Result<OcrCaptureResult, String>
where
    F: FnMut(OcrProgressEvent),
{
    let started = Instant::now();
    if crop.width < 4 || crop.height < 4 {
        return Err("Vùng chọn quá nhỏ để nhận diện chữ (tối thiểu 4×4 px).".to_string());
    }

    if !registry.begin_run(&run_id) {
        emit_progress(OcrProgressEvent {
            run_id: run_id.clone(),
            phase: OcrProgressPhase::Cancelled,
            current_strip: 0,
            total_strips: 0,
            percent: 0,
            message: "Đã hủy nhận diện chữ.".to_string(),
            partial_lines: Vec::new(),
            language: None,
        });
        return Err("CANCELLED".to_string());
    }

    let child_slot: Arc<Mutex<Option<Child>>> = Arc::new(Mutex::new(None));
    let _guard = OcrRunGuard {
        registry: Arc::clone(&registry),
        run_id: run_id.clone(),
        child_slot: Arc::clone(&child_slot),
    };

    emit_progress(OcrProgressEvent {
        run_id: run_id.clone(),
        phase: OcrProgressPhase::Splitting,
        current_strip: 0,
        total_strips: 0,
        percent: 15,
        message: "Đang phân tích khoảng trắng & chia dải OCR...".to_string(),
        partial_lines: Vec::new(),
        language: None,
    });

    let lang = preferred_language
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("auto");

    let run_result: Result<StripBatchOutput, String> = {
        #[cfg(target_os = "windows")]
        {
            let lower_lang = lang.to_ascii_lowercase();
            let wants_vietnamese = lower_lang == "auto"
                || lower_lang.starts_with("vi")
                || lower_lang == "vie";
            if wants_vietnamese {
                if let Some((tess_exe, tessdata_dir)) = win_impl::find_tesseract_vietnamese(cache_dir) {
                    let (_scale, planned) = compute_scale_and_strips(&crop, 3600);
                    let tess_res = win_impl::run_tesseract_strips_win(
                        &tess_exe,
                        &tessdata_dir,
                        &crop,
                        planned,
                        &run_id,
                        &registry,
                        &child_slot,
                        |done, total, partial, strip_lang| {
                            let pct = strip_progress_percent(done, total);
                            emit_progress(OcrProgressEvent {
                                run_id: run_id.clone(),
                                phase: OcrProgressPhase::Recognizing,
                                current_strip: done,
                                total_strips: total,
                                percent: pct,
                                message: format!("Đang nhận diện nội dung dải {done}/{total}..."),
                                partial_lines: partial.to_vec(),
                                language: Some(strip_lang.to_string()),
                            });
                        },
                    );
                    let tess_empty = match &tess_res {
                        Ok((_, outputs, _)) => outputs.iter().all(|(_, lines)| lines.is_empty()),
                        Err(_) => false,
                    };
                    if tess_empty && !registry.is_cancelled(&run_id) {
                        // Automatic fallback to native Windows OCR (e.g. CJK / stylized fonts)
                        match win_impl::spawn_and_run_worker(
                            cache_dir,
                            &crop,
                            |max_dim| compute_scale_and_strips(&crop, max_dim),
                            "auto",
                            &run_id,
                            &registry,
                            |_, _, _, _| {},
                        ) {
                            Ok(win_res)
                                if win_res.1.iter().any(|(_, lines)| !lines.is_empty()) =>
                            {
                                Ok(win_res)
                            }
                            _ => tess_res,
                        }
                    } else {
                        tess_res
                    }
                } else {
                    win_impl::spawn_and_run_worker(
                        cache_dir,
                        &crop,
                        |max_dim| compute_scale_and_strips(&crop, max_dim),
                        lang,
                        &run_id,
                        &registry,
                        |done, total, partial, strip_lang| {
                            let pct = strip_progress_percent(done, total);
                            emit_progress(OcrProgressEvent {
                                run_id: run_id.clone(),
                                phase: OcrProgressPhase::Recognizing,
                                current_strip: done,
                                total_strips: total,
                                percent: pct,
                                message: format!("Đang nhận diện dải {done}/{total}..."),
                                partial_lines: partial.to_vec(),
                                language: Some(strip_lang.to_string()),
                            });
                        },
                    )
                }
            } else {
                win_impl::spawn_and_run_worker(
                    cache_dir,
                    &crop,
                    |max_dim| compute_scale_and_strips(&crop, max_dim),
                    lang,
                    &run_id,
                    &registry,
                    |done, total, partial, strip_lang| {
                        let pct = strip_progress_percent(done, total);
                        emit_progress(OcrProgressEvent {
                            run_id: run_id.clone(),
                            phase: OcrProgressPhase::Recognizing,
                            current_strip: done,
                            total_strips: total,
                            percent: pct,
                            message: format!("Đang nhận diện dải {done}/{total}..."),
                            partial_lines: partial.to_vec(),
                            language: Some(strip_lang.to_string()),
                        });
                    },
                )
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = cache_dir;
            let (_scale, planned) = compute_scale_and_strips(&crop, DEFAULT_MAX_OCR_DIM);
            non_win_impl::run_tesseract_strips(
                &crop,
                planned,
                lang,
                &run_id,
                &registry,
                &child_slot,
                |done, total, partial, strip_lang| {
                    let pct = strip_progress_percent(done, total);
                    emit_progress(OcrProgressEvent {
                        run_id: run_id.clone(),
                        phase: OcrProgressPhase::Recognizing,
                        current_strip: done,
                        total_strips: total,
                        percent: pct,
                        message: format!("Đang nhận diện dải {done}/{total}..."),
                        partial_lines: partial.to_vec(),
                        language: Some(strip_lang.to_string()),
                    });
                },
            )
        }
    };

    let (available_languages, strip_outputs, chosen_language) = match run_result {
        Ok(val) => val,
        Err(err) if err == "CANCELLED" => {
            emit_progress(OcrProgressEvent {
                run_id,
                phase: OcrProgressPhase::Cancelled,
                current_strip: 0,
                total_strips: 0,
                percent: 0,
                message: "Đã hủy nhận diện chữ.".to_string(),
                partial_lines: Vec::new(),
                language: None,
            });
            return Err("CANCELLED".to_string());
        }
        Err(err) => {
            emit_progress(OcrProgressEvent {
                run_id,
                phase: OcrProgressPhase::Error,
                current_strip: 0,
                total_strips: 0,
                percent: 0,
                message: err.clone(),
                partial_lines: Vec::new(),
                language: None,
            });
            return Err(err);
        }
    };

    let (engine_status, missing_recommended_packs, warnings) =
        evaluate_language_packs(&available_languages);

    if engine_status == OcrEngineStatus::NoPacks {
        let msg = warnings
            .first()
            .cloned()
            .unwrap_or_else(|| "Windows chưa cài gói ngôn ngữ OCR.".to_string());
        emit_progress(OcrProgressEvent {
            run_id,
            phase: OcrProgressPhase::Error,
            current_strip: 0,
            total_strips: 0,
            percent: 0,
            message: msg.clone(),
            partial_lines: Vec::new(),
            language: None,
        });
        return Err(msg);
    }

    emit_progress(OcrProgressEvent {
        run_id: run_id.clone(),
        phase: OcrProgressPhase::Merging,
        current_strip: strip_outputs.len(),
        total_strips: strip_outputs.len(),
        percent: 94,
        message: "Đang ghép dòng & khử trùng lặp...".to_string(),
        partial_lines: Vec::new(),
        language: Some(chosen_language.clone()),
    });

    let strip_count = strip_outputs.len();
    let (line_boxes, words) = merge_strip_results(&strip_outputs, transform);
    let lines: Vec<String> = line_boxes.iter().map(|l| l.text.clone()).collect();
    let text = lines.join("\n");
    let elapsed_ms = started.elapsed().as_millis() as u64;

    emit_progress(OcrProgressEvent {
        run_id: run_id.clone(),
        phase: OcrProgressPhase::Done,
        current_strip: strip_count,
        total_strips: strip_count,
        percent: 100,
        message: "Hoàn tất nhận diện chữ.".to_string(),
        partial_lines: Vec::new(),
        language: Some(chosen_language.clone()),
    });

    Ok(OcrCaptureResult {
        text,
        lines,
        language: if chosen_language.is_empty() {
            lang.to_string()
        } else {
            chosen_language
        },
        available_languages,
        line_boxes,
        words,
        engine_status,
        missing_recommended_packs,
        warnings,
        strip_count,
        elapsed_ms,
        run_id,
    })
}

/// Legacy convenience wrapper kept backwards-compatible with v3.1.4 tests and callers.
#[allow(dead_code)]
pub fn capture_region_text(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    preferred_language: Option<&str>,
) -> Result<OcrCaptureResult, String> {
    let crop = capture_screen_region_bgra(x, y, width, height)?;
    let registry = Arc::new(OcrRunRegistry::default());
    let transform = ViewportTransform {
        origin_x: 0,
        origin_y: 0,
        scale_factor: 1.0,
        region_phys_x: x,
        region_phys_y: y,
    };
    run_ocr_with_progress(
        crop,
        transform,
        preferred_language,
        "legacy".to_string(),
        None,
        registry,
        |_| {},
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_solid_image(w: u32, h: u32, bg: [u8; 4]) -> CapturedImage {
        let mut pixels = vec![0u8; (w as usize) * (h as usize) * 4];
        for px in pixels.chunks_exact_mut(4) {
            px.copy_from_slice(&bg);
        }
        CapturedImage {
            width: w,
            height: h,
            origin_x: 0,
            origin_y: 0,
            pixels,
        }
    }

    fn draw_text_band(img: &mut CapturedImage, y0: u32, y1: u32, fg: [u8; 4]) {
        for y in y0..y1.min(img.height) {
            for x in 20..img.width.saturating_sub(20) {
                if (x / 6) % 2 == 0 {
                    let idx = ((y * img.width + x) * 4) as usize;
                    img.pixels[idx..idx + 4].copy_from_slice(&fg);
                }
            }
        }
    }

    #[test]
    fn splits_tall_light_mode_image_at_blank_gaps_without_cutting_text() {
        let mut img = make_solid_image(800, 2600, [255, 255, 255, 255]);
        let mut line_bands = Vec::new();
        let mut y = 40;
        while y + 28 < 2560 {
            draw_text_band(&mut img, y, y + 28, [20, 20, 20, 255]);
            line_bands.push((y, y + 28));
            y += 56; // 28px blank gap
        }

        let (_scale, strips) = compute_scale_and_strips(&img, 3200);
        assert!(strips.len() >= 2, "expected multiple strips for tall image");
        for strip in &strips {
            assert!(!strip.used_fallback_cut);
            if strip.src_y_end < img.height {
                for &(b0, b1) in &line_bands {
                    assert!(
                        !(strip.src_y_end > b0 && strip.src_y_end < b1),
                        "cut {} sliced through text band {b0}..{b1}",
                        strip.src_y_end
                    );
                }
            }
        }
    }

    #[test]
    fn splits_dense_table_with_vertical_lines_or_overlap_fallback() {
        let mut img = make_solid_image(800, 2200, [30, 34, 48, 255]);
        // Draw continuous vertical table borders
        for y in 0..img.height {
            for col in [120u32, 400u32, 680u32] {
                let idx = ((y * img.width + col) * 4) as usize;
                img.pixels[idx..idx + 4].copy_from_slice(&[200, 200, 200, 255]);
            }
        }
        // Horizontal rows on Dark Mode
        let mut y = 30;
        while y + 24 < 2180 {
            draw_text_band(&mut img, y, y + 24, [235, 240, 250, 255]);
            y += 48;
        }
        let (_scale, strips) = compute_scale_and_strips(&img, 3200);
        assert!(strips.len() >= 2);
        // Should cover entire height without losing rows
        assert_eq!(strips.first().unwrap().src_y_start, 0);
        assert_eq!(strips.last().unwrap().src_y_end, img.height);
    }

    #[test]
    fn merge_deduplicates_overlapping_lines_and_normalizes_cjk() {
        let strip0 = PlannedStrip {
            index: 0,
            src_y_start: 0,
            src_y_end: 500,
            overlap_from_prev: 0,
            scale: 1.0,
            pad: 20,
            used_fallback_cut: true,
        };
        let strip1 = PlannedStrip {
            index: 1,
            src_y_start: 460,
            src_y_end: 900,
            overlap_from_prev: 40,
            scale: 1.0,
            pad: 20,
            used_fallback_cut: false,
        };
        let line_a = RawLine {
            text: "快 递 单 号 812345678901".to_string(),
            x: 30.0,
            y: 495.0,
            w: 200.0,
            h: 22.0,
            words: vec![],
        };
        let line_b = RawLine {
            text: "快 递 单 号 812345678901".to_string(),
            x: 30.0,
            y: 35.0, // 460 + (35 - 20) = 475 -> matches 495 - 20 = 475!
            w: 200.0,
            h: 22.0,
            words: vec![RawWord {
                text: "812345678901".to_string(),
                x: 120.0,
                y: 35.0,
                w: 90.0,
                h: 22.0,
            }],
        };
        let transform = ViewportTransform {
            origin_x: 0,
            origin_y: 0,
            scale_factor: 1.0,
            region_phys_x: 100,
            region_phys_y: 200,
        };
        let (lines, words) =
            merge_strip_results(&[(strip0, vec![line_a]), (strip1, vec![line_b])], transform);
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].text, "快递单号 812345678901");
        assert!((lines[0].x - 110.0).abs() < 0.01);
        assert!((lines[0].y - 675.0).abs() < 0.01);
        assert_eq!(words.len(), 1);
    }

    #[test]
    fn evaluates_ltsc_language_packs_gracefully() {
        let (status, missing, warnings) = evaluate_language_packs(&["en-US".to_string()]);
        assert_eq!(status, OcrEngineStatus::PartialPacks);
        assert_eq!(missing, vec!["vi-VN", "zh-Hans-CN"]);
        assert!(!warnings.is_empty());

        let (empty_status, _, _) = evaluate_language_packs(&[]);
        assert_eq!(empty_status, OcrEngineStatus::NoPacks);

        let (ok_status, ok_missing, ok_warn) = evaluate_language_packs(&[
            "en-US".to_string(),
            "vi-VN".to_string(),
            "zh-Hans-CN".to_string(),
        ]);
        assert_eq!(ok_status, OcrEngineStatus::Ok);
        assert!(ok_missing.is_empty());
        assert!(ok_warn.is_empty());
    }

    #[test]
    fn handles_early_run_id_cancellation() {
        let reg = OcrRunRegistry::default();
        assert!(!reg.cancel_run("run_early"));
        assert!(!reg.begin_run("run_early"));
        assert!(reg.is_cancelled("run_early"));
        assert!(reg.begin_run("run_next"));
    }

    #[test]
    fn parse_ppm_p6_rejects_zero_dims_overflow_and_oom_cap() {
        assert!(parse_ppm_p6(b"P6\n0 10\n255\n").is_err());
        assert!(parse_ppm_p6(b"P6\n10 0\n255\n").is_err());
        assert!(parse_ppm_p6(b"P6\n20000 10\n255\n").is_err());
        assert!(parse_ppm_p6(b"P6\n10000 10000\n255\n").is_err());
        assert!(parse_ppm_p6(b"P6\n4294967295 4294967295\n255\n").is_err());
    }

    #[test]
    fn parse_ppm_p6_handles_header_comments_and_crlf_without_color_shift() {
        // Case 1: comment after maxval + LF separator
        let mut ppm_comment = b"P6 1 1 255# trailing note\n\n".to_vec();
        ppm_comment.extend_from_slice(&[11, 22, 33]);
        let img1 = parse_ppm_p6(&ppm_comment).expect("comment header should parse");
        assert_eq!(&img1.pixels[0..4], &[33, 22, 11, 255]);

        // Case 2: CRLF separator right before RGB payload (must skip both \r and \n)
        let mut ppm_crlf = b"P6\r\n1 1\r\n255\r\n".to_vec();
        ppm_crlf.extend_from_slice(&[44, 55, 66]);
        let img2 = parse_ppm_p6(&ppm_crlf).expect("CRLF header should parse");
        assert_eq!(&img2.pixels[0..4], &[66, 55, 44, 255]);

        // Case 3: single LF separator where first red byte is legitimately 0x0A
        let mut ppm_0a = b"P6\n1 1\n255\n".to_vec();
        ppm_0a.extend_from_slice(&[0x0A, 0x20, 0x30]);
        let img3 = parse_ppm_p6(&ppm_0a).expect("leading 0x0A pixel must remain intact");
        assert_eq!(&img3.pixels[0..4], &[0x30, 0x20, 0x0A, 255]);
    }

    #[test]
    fn parse_ppm_p6_supports_16bit_maxval_65535_big_endian() {
        let mut ppm = b"P6\n2 1\n65535\n".to_vec();
        ppm.extend_from_slice(&[
            0xFF, 0x00, 0x80, 0x80, 0x00, 0xFF, // pixel 0 -> R=255, G=128, B=0
            0x12, 0x34, 0xAB, 0x00, 0xFF, 0xFF, // pixel 1 -> R=0x12, G=0xAB, B=255
        ]);
        let img = parse_ppm_p6(&ppm).expect("16-bit maxval=65535 PPM should parse");
        assert_eq!(img.width, 2);
        assert_eq!(img.height, 1);
        assert_eq!(
            img.pixels,
            vec![
                0x00, 0x80, 0xFF, 255, // pixel 0 BGRA
                0xFF, 0xAB, 0x12, 255, // pixel 1 BGRA
            ]
        );

        // Leading 0x0A byte in 16-bit payload must not be eaten as whitespace
        let mut ppm_0a = b"P6\n1 1\n65535\n".to_vec();
        ppm_0a.extend_from_slice(&[0x0A, 0x00, 0x20, 0xFF, 0x30, 0x11]);
        let img_0a = parse_ppm_p6(&ppm_0a).expect("16-bit leading 0x0A should remain intact");
        assert_eq!(img_0a.pixels, vec![0x30, 0x20, 0x0A, 255]);
    }

    #[test]
    fn parse_ppm_p6_rejects_truncated_16bit_and_invalid_maxval() {
        let mut truncated_2x1 = b"P6\n2 1\n65535\n".to_vec();
        truncated_2x1.extend_from_slice(&[0u8; 11]); // expects 12 bytes
        assert!(parse_ppm_p6(&truncated_2x1).is_err());

        let mut truncated_1x1 = b"P6\n1 1\n65535\n".to_vec();
        truncated_1x1.extend_from_slice(&[0u8; 5]); // expects 6 bytes
        assert!(parse_ppm_p6(&truncated_1x1).is_err());

        let mut short_8bit_len = b"P6\n1 1\n65535\n".to_vec();
        short_8bit_len.extend_from_slice(&[10, 20, 30]); // only 3 bytes for 16-bit
        assert!(parse_ppm_p6(&short_8bit_len).is_err());

        assert!(parse_ppm_p6(b"P6\n1 1\n0\n\x00\x00\x00").is_err());
        assert!(parse_ppm_p6(b"P6\n1 1\n65536\n\x00\x00\x00\x00\x00\x00").is_err());
        assert!(parse_ppm_p6(b"P6\n1 1\n4294967295\n\x00\x00\x00\x00\x00\x00").is_err());
    }

    #[test]
    fn parse_ppm_p6_handles_scaled_maxval_1000_and_255_with_comments_and_crlf() {
        // 16-bit scaled maxval=1000 with # comment and CRLF
        let mut ppm_1000 = b"P6\r\n# 16-bit scaled\r\n2 1\r\n1000\r\n".to_vec();
        ppm_1000.extend_from_slice(&[
            0x03, 0xE8, 0x01, 0xF4, 0x00, 0x00, // 1000, 500, 0 -> R=255, G=128, B=0
            0x00, 0xC8, 0x02, 0xEE, 0x04, 0xB0, // 200, 750, 1200(clamped) -> R=51, G=191, B=255
        ]);
        let img_1000 = parse_ppm_p6(&ppm_1000).expect("maxval=1000 with comment/CRLF should parse");
        assert_eq!(
            img_1000.pixels,
            vec![
                0, 128, 255, 255, // pixel 0 BGRA
                255, 191, 51, 255, // pixel 1 BGRA
            ]
        );

        // Inline comment directly after maxval=1000 with payload starting with 0x20 (space byte)
        let mut ppm_inline = b"P6\r\n1 1\r\n1000# inline note\r\n".to_vec();
        ppm_inline.extend_from_slice(&[0x20, 0x00, 0x01, 0xF4, 0x03, 0xE8]);
        let img_inline =
            parse_ppm_p6(&ppm_inline).expect("post-comment 0x20 payload byte must remain intact");
        assert_eq!(img_inline.pixels, vec![255, 128, 255, 255]);

        // 8-bit maxval=255 with # comment and CRLF
        let mut ppm_255 = b"P6\r\n# 8-bit maxval 255\r\n1 1\r\n255\r\n".to_vec();
        ppm_255.extend_from_slice(&[12, 34, 56]);
        let img_255 = parse_ppm_p6(&ppm_255).expect("maxval=255 with comment/CRLF should parse");
        assert_eq!(img_255.pixels, vec![56, 34, 12, 255]);

        // 8-bit scaled maxval=15 (< 255) with # comment and CRLF
        let mut ppm_15 = b"P6\r\n# 8-bit scaled maxval 15\r\n1 1\r\n15\r\n".to_vec();
        ppm_15.extend_from_slice(&[15, 8, 0]);
        let img_15 = parse_ppm_p6(&ppm_15).expect("maxval=15 with comment/CRLF should parse");
        assert_eq!(img_15.pixels, vec![0, 136, 255, 255]);
    }

    #[test]
    fn parses_ppm_p6_and_bmp_roundtrip_length() {
        let mut ppm = b"P6\n# comment\n2 2\n255\n".to_vec();
        ppm.extend_from_slice(&[
            255, 0, 0, // red
            0, 255, 0, // green
            0, 0, 255, // blue
            255, 255, 255, // white
        ]);
        let img = parse_ppm_p6(&ppm).expect("valid ppm");
        assert_eq!(img.width, 2);
        assert_eq!(img.height, 2);
        assert_eq!(&img.pixels[0..4], &[0, 0, 255, 255]); // red in BGRA
        let bmp = img.encode_bmp_24().expect("bmp encodes");
        // 54 header + 2 rows * (6 bytes + 2 bytes padding) = 70
        assert_eq!(bmp.len(), 70);
        assert_eq!(&bmp[0..2], b"BM");
    }

    #[test]
    fn parses_tesseract_tsv_words() {
        let tsv = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n\
5\t1\t1\t1\t1\t1\t10\t20\t60\t15\t95\tHello\n\
5\t1\t1\t1\t1\t2\t75\t20\t90\t15\t98\t812345678901\n";
        let lines = parse_tesseract_tsv(tsv);
        assert_eq!(lines.len(), 1);
        assert_eq!(lines[0].text, "Hello 812345678901");
        assert_eq!(lines[0].words.len(), 2);
    }

    #[test]
    fn parses_worker_ndjson_ready_and_strip() {
        let ready = parse_worker_line(
            "\u{feff}{\"type\":\"ready\",\"availableLanguages\":[\"en-US\",\"vi-VN\"],\"maxImageDimension\":4096}",
        )
        .expect("ready parses");
        assert!(matches!(ready, WorkerMessage::Ready { max_image_dimension: 4096, .. }));

        let strip = parse_worker_line(
            "{\"type\":\"strip\",\"stripIndex\":0,\"language\":\"vi-VN\",\"lines\":[{\"text\":\"Mã đơn\",\"x\":10,\"y\":12,\"w\":50,\"h\":18,\"words\":[{\"text\":\"Mã\",\"x\":10,\"y\":12,\"w\":20,\"h\":18}]}]}",
        )
        .expect("strip parses");
        assert!(matches!(strip, WorkerMessage::Strip { strip_index: 0, .. }));
    }

    #[test]
    fn to_high_contrast_bgra_stretches_and_inverts_dark_mode() {
        let img = CapturedImage {
            width: 2,
            height: 1,
            origin_x: 0,
            origin_y: 0,
            // Dark pixel (40) and mid-bright pixel (180)
            pixels: vec![40, 40, 40, 255, 180, 180, 180, 255],
        };
        let stretched = to_high_contrast_bgra(&img, false);
        assert_eq!(stretched.pixels.len(), 8);
        assert!(stretched.pixels[0] < 10);
        assert!(stretched.pixels[4] > 245);

        let inverted = to_high_contrast_bgra(&img, true);
        assert!(inverted.pixels[0] > 245);
        assert!(inverted.pixels[4] < 10);
    }

    #[test]
    fn warm_worker_ttl_expiration() {
        let t0 = Instant::now();
        assert!(!is_worker_expired(t0, t0 + Duration::from_secs(59), WARM_WORKER_TTL));
        assert!(is_worker_expired(t0, t0 + Duration::from_secs(60), WARM_WORKER_TTL));
        assert!(is_worker_expired(t0, t0 + Duration::from_secs(90), WARM_WORKER_TTL));
    }

    #[test]
    fn sharpen_and_ocr_capability_mapping_work() {
        let mut img = make_solid_image(5, 5, [220, 220, 220, 255]);
        let center = (2 * 5 + 2) * 4;
        img.pixels[center..center + 4].copy_from_slice(&[60, 60, 60, 255]);
        let sharp = sharpen_bgra_for_ocr(&img, 0.5);
        assert!(
            sharp.pixels[center] < 60,
            "dark diacritic center should become crisper (darker) after sharpening"
        );

        assert_eq!(
            resolve_windows_ocr_capability("vi-VN").expect("vi-VN supported"),
            ("Language.OCR~~~vi-VN~0.0.1.0", "vi-VN")
        );
        assert_eq!(
            resolve_windows_ocr_capability("zh-Hans-CN").expect("zh-Hans-CN supported"),
            ("Language.OCR~~~zh-Hans~0.0.1.0", "zh-Hans-CN")
        );
        assert!(resolve_windows_ocr_capability("bad;calc.exe").is_err());
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_ocr_worker_accepts_bgra_buffer_and_reuses_warm_worker() {
        let mut img = make_solid_image(160, 48, [255, 255, 255, 255]);
        draw_text_band(&mut img, 14, 34, [15, 15, 15, 255]);
        let transform = ViewportTransform {
            origin_x: 0,
            origin_y: 0,
            scale_factor: 1.0,
            region_phys_x: 0,
            region_phys_y: 0,
        };
        let registry = Arc::new(OcrRunRegistry::default());

        for (run_idx, test_lang) in ["auto", "en-US", "en-US"].iter().enumerate() {
            let res = run_ocr_with_progress(
                img.clone(),
                transform,
                Some(test_lang),
                format!("win_worker_test_{run_idx}"),
                None,
                Arc::clone(&registry),
                |_| {},
            );
            match res {
                Ok(out) => {
                    assert!(out.strip_count >= 1, "expected at least one OCR strip");
                    assert!(!out.available_languages.is_empty());
                }
                Err(err) => {
                    assert!(
                        !err.contains("CreateCopyFromBuffer"),
                        "SoftwareBitmap::CreateCopyFromBuffer overload regression: {err}"
                    );
                    assert!(
                        err.contains("Chưa có gói ngôn ngữ OCR"),
                        "unexpected Windows OCR worker failure: {err}"
                    );
                }
            }
        }

        shutdown_warm_worker();
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn windows_auto_ocr_reads_real_vietnamese_light_and_dark_mode() {
        if win_impl::find_tesseract_vietnamese(None).is_none() {
            return;
        }
        // Render real Vietnamese text on both Light Mode and Dark Mode into raw BGRA bytes
        let render_bgra = |dark: bool| -> CapturedImage {
            let bg = if dark { "#141727" } else { "#FFFFFF" };
            let fg = if dark { "#E8ECF5" } else { "#111827" };
            let script = format!(
                "Add-Type -AssemblyName System.Drawing; \
                 $w=460; $h=64; \
                 $bmp=New-Object System.Drawing.Bitmap($w,$h,[System.Drawing.Imaging.PixelFormat]::Format32bppArgb); \
                 $g=[System.Drawing.Graphics]::FromImage($bmp); \
                 $g.Clear([System.Drawing.ColorTranslator]::FromHtml('{bg}')); \
                 $g.TextRenderingHint=[System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit; \
                 $font=New-Object System.Drawing.Font('Segoe UI',14,[System.Drawing.FontStyle]::Regular); \
                 $brush=New-Object System.Drawing.SolidBrush([System.Drawing.ColorTranslator]::FromHtml('{fg}')); \
                 $g.DrawString('Kết quả kiểm tra & đóng gói 812345678901',$font,$brush,10,18); \
                 $g.Dispose(); $font.Dispose(); $brush.Dispose(); \
                 $rect=New-Object System.Drawing.Rectangle(0,0,$w,$h); \
                 $bd=$bmp.LockBits($rect,[System.Drawing.Imaging.ImageLockMode]::ReadOnly,[System.Drawing.Imaging.PixelFormat]::Format32bppArgb); \
                 $bytes=New-Object byte[] ($w*$h*4); \
                 [System.Runtime.InteropServices.Marshal]::Copy($bd.Scan0,$bytes,0,$bytes.Length); \
                 $bmp.UnlockBits($bd); $bmp.Dispose(); \
                 [Console]::OpenStandardOutput().Write($bytes,0,$bytes.Length)"
            );
            let out = std::process::Command::new("powershell.exe")
                .args(["-NoProfile", "-NonInteractive", "-Command", &script])
                .output()
                .expect("powershell render should run");
            assert!(out.status.success(), "render failed");
            assert_eq!(out.stdout.len(), 460 * 64 * 4);
            CapturedImage {
                width: 460,
                height: 64,
                origin_x: 0,
                origin_y: 0,
                pixels: out.stdout,
            }
        };

        let registry = Arc::new(OcrRunRegistry::default());
        let transform = ViewportTransform {
            origin_x: 0,
            origin_y: 0,
            scale_factor: 1.0,
            region_phys_x: 0,
            region_phys_y: 0,
        };

        for (label, dark) in [("light", false), ("dark", true)] {
            let img = render_bgra(dark);
            let res = run_ocr_with_progress(
                img,
                transform,
                Some("auto"),
                format!("vi_real_{label}"),
                None,
                Arc::clone(&registry),
                |_| {},
            )
            .expect("Vietnamese OCR should succeed");
            assert!(
                res.text.contains("Kết quả") && res.text.contains("đóng gói") && res.text.contains("812345678901"),
                "[{label}] Expected accurate Vietnamese + 12-digit OCR, got: {:?}",
                res.text
            );
            assert!(!res.words.is_empty(), "[{label}] Expected word bounding boxes");
        }
    }
}
