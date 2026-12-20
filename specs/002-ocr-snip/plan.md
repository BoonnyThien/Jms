# Kế hoạch Kiến trúc — `002-ocr-snip` (Cắt Text OCR, Spotlight, Annotation & Pin)

> **Trạng thái:** `DRAFT — CHỜ DUYỆT` (chưa chỉnh sửa bất kỳ tệp mã nguồn nào)  
> **Ngày lập:** `2026-12-20`  
> **Repository:** `BoonnyThien/Jms` (`/home/boonnyboon/Project/Tauri/Jms`)  
> **Tài liệu nguồn đã kiểm tra:** `AGENTS.md`, `SESSION_LOG.md` (local `v3.1.2` = `9b6e297`), `origin/main` (`v3.1.4` = `dade840`), `specs/002-ocr-snip/spec.md` (**hiện đang trống 0 byte — xem mục 1.3**).

---

## 1. Mốc Git & Chiến lược Tránh Xung đột với Commit Trước

### 1.1 Phát hiện quan trọng: Local `main` (`v3.1.2`) đang chậm hơn `origin/main` (`v3.1.4`) 4 commit

Qua kiểm tra `git log HEAD..origin/main --stat`, `origin/main` **đã có sẵn** hai đợt phát hành sau `v3.1.2`:

| Commit / Tag | Tóm tắt thay đổi | Tệp chồng lấn trực tiếp với `002-ocr-snip` |
| --- | --- | --- |
| `e6a58c4` | Bộ phím tắt riêng theo từng Lịch sử + Xuất/Nhập JSON (`get_macro_history_path`, `export_macro_history`, `import_macro_history`) | `src-tauri/src/lib.rs`, `src-tauri/src/storage.rs`, `src/App.tsx`, `src/services/tauriApi.ts`, `src/types/macro.ts` |
| `f6e39bf` (`v3.1.3`) | Bump version `3.1.3` + cập nhật `SESSION_LOG.md` | `SESSION_LOG.md`, `Cargo.toml`, `tauri.conf.json`, `package.json` |
| `01c8752` | **Bản OCR Snip đầu tiên kiểu Feishu** (`src-tauri/src/ocr.rs` 588 dòng, `src/components/TextSnipOverlay.tsx` 485 dòng, `begin_text_snip`, `capture_screen_text`, hotkey `snipText = Ctrl+Shift+X`, nút toolbar `"snip"`), sửa `KeyComboChip` portal, cuộn `HotkeySettings` minimal, DnD `HistorySettings`, **`Cargo.toml` đổi `crate-type = ["rlib"]`** để fix lỗi link `x86_64-pc-windows-gnu` | **15 tệp** — đặc biệt `src-tauri/src/ocr.rs`, `src/components/TextSnipOverlay.tsx`, `src-tauri/src/lib.rs`, `src-tauri/src/storage.rs`, `src-tauri/Cargo.toml`, `src/App.tsx`, `src/components/FloatingControls.tsx`, `src/components/HotkeySettings.tsx`, `src/components/KeyComboChip.tsx`, `src/components/MacroPanel.tsx`, `src/index.css`, `src/services/tauriApi.ts`, `src/types/macro.ts` |
| `dade840` (`v3.1.4`) | Bump version `3.1.4` + cập nhật `SESSION_LOG.md` | `SESSION_LOG.md`, `Cargo.toml`, `tauri.conf.json`, `package.json` |

### 1.2 Quy tắc bắt buộc để không xung đột

1. **Tạo nhánh tính năng từ `origin/main` (`dade840` / `v3.1.4`)**, KHÔNG viết lại từ `9b6e297` (`v3.1.2`):
   - *Khuyến nghị:* `git checkout -b feat/002-ocr-snip origin/main` (hoặc fast-forward local `main` lên `dade840` trước khi tách nhánh — chờ xác nhận của bạn).
   - Nếu bắt buộc giữ gốc `9b6e297`, sẽ phát sinh xung đột gộp trên cả 15 tệp ở bảng trên (đặc biệt `ocr.rs`, `TextSnipOverlay.tsx`, `App.tsx`, `lib.rs`, `storage.rs`, `KeyComboChip.tsx`).
2. **Bảo toàn 100% hợp đồng và bản sửa lỗi của `v3.1.3` & `v3.1.4`:**
   - Giữ `[lib] crate-type = ["rlib"]` trong `src-tauri/Cargo.toml` (tránh tái lỗi `export ordinal too large` trên Windows GNU).
   - Giữ nguyên tên hotkey `snip_text` / `snipText` (mặc định `Ctrl+Shift+X`), ID nút toolbar `"snip"`, command `begin_text_snip`, `capture_screen_text` (mở rộng tương thích ngược với tham số `Option`).
   - Giữ nguyên cơ chế portal `[data-key-combo-menu="true"]` trong `KeyComboChip.tsx` và hit-test trong `App.tsx`, cùng layout minimal của `HotkeySettings.tsx`, tính năng bộ phím tắt riêng theo Lịch sử và DnD trong `HistorySettings.tsx`.
   - Mở rộng `OcrCaptureResult` bằng trường `#[serde(default)]` (`words`, `line_boxes`, `warnings`, `engine_status`, `missing_recommended_packs`, `strip_count`, `elapsed_ms`) để tương thích ngược hoàn toàn.
   - **Nâng cấp trực tiếp** `src-tauri/src/ocr.rs` và `src/components/TextSnipOverlay.tsx` thay vì tạo tệp song song trùng chức năng.

### 1.3 So sánh hiện trạng `v3.1.4` (`01c8752`) vs nâng cấp `002-ocr-snip`

| Hạng mục | Đã có trong `v3.1.4` (`01c8752`) | Nâng cấp trong `002-ocr-snip` |
| --- | --- | --- |
| Chụp màn hình Windows | Chụp trong tiến trình PowerShell (C# `Add-Type` + `BitBlt(SRCCOPY \| CAPTUREBLT)`), ghi script tạm `%TEMP%\jms_screen_ocr_v2.ps1` | Chụp **trực tiếp trên RAM trong Rust** bằng Win32 GDI FFI (`BitBlt` + top-down `GetDIBits` -> `Vec<u8>` BGRA), đóng gói RAII `Drop`; hỗ trợ **freeze-frame snapshot** cho Spotlight/Annotation/Pin |
| Chụp màn hình Linux | `grim` / `import` / `scrot` ghi tệp tạm `/tmp/jms_ocr_*.png` rồi xóa | Ưu tiên đọc **trực tiếp PPM `P6` qua `stdout` vào RAM** (`grim -t ppm -`, `import ... ppm:-`); fallback tệp tạm chỉ cho `scrot` (có guard xóa chắc chắn) |
| Xử lý ảnh lớn & chia dải | `ScaleAndPad` kẹp trần `2800×2200` (ảnh cao bị thu nhỏ mờ chữ), không chia dải | **Thuật toán chia dải tại khoảng trắng bằng Rust thuần** (không cắt ngang dòng chữ/dấu tiếng Việt/nét CJK), có fallback overlap + khử trùng dòng |
| Stream dữ liệu OCR | Encode PNG qua `MemoryStream` -> `BitmapDecoder` mỗi lượt | Đẩy byte thô `BGRA8` qua `stdin` nhị phân (`[Console]::OpenStandardInput()`) -> `SoftwareBitmap::CreateCopyFromBuffer` (không ghi ảnh ra đĩa, giảm chi phí encode/decode) |
| Tiến trình & Hủy | Chờ 1 lệnh `output()` blocking, không có progress; Frontend chỉ bỏ qua kết quả cũ bằng `snipRequestIdRef` (process nền vẫn chạy) | Event **`ocr-progress`** từng pha/từng dải + **`OcrRunRegistry`** trong Rust hủy tức thì theo **`runId`** (kill ngay child process Windows/Linux) |
| Overlay & Chọn vùng | 4 div mask mờ + box kéo 1 lần, thả chuột là OCR ngay | **SpotlightMask** (freeze-frame), **SelectionBox 8 tay nắm (`nw..w`)**, kéo di chuyển khung, phím mũi tên tinh chỉnh, toolbar thao tác nổi ngay cạnh vùng chọn |
| Chọn nguyên từ (Whole-word) | Chỉ có `<textarea>` thô, không có word bounding box | Trả `words[]`/`lineBoxes[]` từ `OcrResult.Lines[i].Words[j]`, thêm **`WordSelectionLayer`** chọn nguyên từ/cụm ngay trên ảnh + snap ranh giới từ (`Intl.Segmenter`/Unicode) |
| Chú thích (Annotation) | Chưa có | **`AnnotationCanvas` tải lười (`React.lazy`)**: bút, mũi tên, khung, highlighter, làm mờ/mosaic, text, Undo/Redo, flatten PNG khi Copy/Pin (OCR mặc định quét ảnh gốc sạch) |
| Cửa sổ Ghim (Pin) | Chưa có | **Cửa sổ Pin nổi always-on-top** (`pin-*` `WebviewWindow` tạo từ Rust trên Desktop, fallback **`PinnedCard`** in-overlay cho Web Preview / Wayland hạn chế) |
| Cảnh báo Windows 10 LTSC | Chỉ báo lỗi khi `AvailableRecognizerLanguages.Count == 0` | Phát hiện chi tiết thiếu pack `vi-VN` / `zh-Hans-CN`, trả `missingRecommendedPacks` + banner hướng dẫn `Add-WindowsCapability` / DISM, vẫn giữ `en-US` chạy tốt cho mã 12 số |
| Mock Web Preview | Trả tĩnh `"Demo OCR..."` ngay lập tức | Mock đủ pha `ocr-progress`, kịch bản `normal`/`ltsc`/`empty`/`slow`/`error`, snapshot canvas demo, word boxes, Annotation và in-overlay Pin để E2E đầy đủ |

> **Lưu ý về `specs/002-ocr-snip/spec.md`:** Tệp hiện đang trống (0 byte). Các giả định thiết kế trong tài liệu này bám theo yêu cầu trực tiếp của bạn, kiến trúc `Jms` hiện hành và khoảng trống thực tế của `v3.1.4`. Trước khi bắt đầu viết code, bạn có thể xác nhận các giả định này (hoặc chép nội dung vào `spec.md`).

---

## 2. Kiến trúc chi tiết module `src-tauri/src/ocr.rs`

Để tránh một tệp `ocr.rs` quá dài và khó kiểm thử, giữ điểm vào là `src-tauri/src/ocr.rs` và tách helper thuần/chuyên biệt gọn gàng (hoặc module con `src-tauri/src/ocr/` — xem mục 6; mặc định giữ `src-tauri/src/ocr.rs` gọn với các submodule nội bộ `capture`, `splitter`, `registry`, `win_engine`, `linux_engine` + unit test thuần Linux):

```mermaid
flowchart LR
    UI["React Overlay (TextSnipOverlay)"] -->|"1. begin_ocr_snapshot()"| Snap["SnapshotCache (RAM, BGRA)"]
    UI -->|"2. capture_screen_text(rect, runId, lang)"| Reg["OcrRunRegistry (runId + cancel + child PID)"]
    Snap -->|"Crop in RAM"| Prep["Preprocess + Whitespace Strip Splitter (Rust)"]
    Prep -->|"Strips[] (BGRA8 + mapping)"| Engine{"OS OCR Engine"}
    Engine -->|"Windows"| Win["PowerShell 5.1 WinRT Worker\n(stdin BGRA8 / stdout NDJSON)"]
    Engine -->|"Linux"| Lin["tesseract stdin stdout\n(PPM P6 per strip)"]
    Win -->|"Per-strip NDJSON"| Ev["Emit event: ocr-progress"]
    Lin -->|"Per-strip result"| Ev
    UI -.->|"cancel_ocr_run(runId)"| Reg
    Reg -.->|"kill child + flag=true"| Engine
    Win --> Merge["Line/Word Dedup & Coord Mapper (Rust)"]
    Lin --> Merge
    Merge -->|"OcrCaptureResult (text, lines, words, status)"| UI
```

### 2.1 Kiểu dữ liệu cốt lõi (`#[serde(rename_all = "camelCase")]`)

- `CapturedImage`: `{ width: u32, height: u32, origin_x: i32, origin_y: i32, pixels: Vec<u8> /* BGRA8 top-down */ }`
- `OcrWordBox`: `{ text: String, x: f64, y: f64, width: f64, height: f64, line_index: usize }` (quy đổi sẵn về **logical viewport px** của cửa sổ `main`)
- `OcrLineBox`: `{ text: String, x: f64, y: f64, width: f64, height: f64, words: Vec<OcrWordBox> }`
- `OcrEngineStatus`: `"ok" | "partial_packs" | "no_packs" | "unavailable"`
- `OcrCaptureResult` (tương thích ngược với `v3.1.4`):
  - Giữ nguyên: `text: String`, `lines: Vec<String>`, `language: String`, `available_languages: Vec<String>`
  - Bổ sung (`#[serde(default)]`): `line_boxes: Vec<OcrLineBox>`, `words: Vec<OcrWordBox>`, `engine_status: OcrEngineStatus`, `missing_recommended_packs: Vec<String>`, `warnings: Vec<String>`, `strip_count: usize`, `elapsed_ms: u64`, `run_id: String`
- `OcrProgressEvent` (tên event: **`ocr-progress`**):
  ```rust
  pub struct OcrProgressEvent {
      pub run_id: String,
      pub phase: OcrProgressPhase, // capturing | splitting | recognizing | merging | done | cancelled | error
      pub current_strip: usize,
      pub total_strips: usize,
      pub percent: u8, // 0..=100
      pub message: String,
      pub partial_lines: Vec<String>,
      pub language: Option<String>,
  }
  ```
- `OcrSnapshotMeta`: `{ snapshot_id: String, width: u32, height: u32, logical_width: f64, logical_height: f64, scale_factor: f64, origin_x: i32, origin_y: i32, preview_data_url_or_raw: ... }`
  - **Truyền ảnh freeze-frame tối ưu RAM/IPC:** Lưu `CapturedImage` gốc trong `OcrSessionCache` (Rust) và trả về preview PNG/BMP nhẹ (hoặc `asset`/custom protocol? Không cần sửa CSP/protocol nếu encode BMP/JPEG data URL hoặc gửi `tauri::ipc::Response` raw binary — ưu tiên `tauri::ipc::Response` cho `get_ocr_snapshot_bytes` hoặc PNG nén nhẹ trên Linux/Windows mà không tạo file tạm; dọn bộ nhớ ngay khi `end_ocr_session()` hoặc mở snapshot mới!).

### 2.2 Chụp màn hình trên RAM (Windows GDI / Fallback Linux)

#### Windows (`#[cfg(target_os = "windows")]`) — **Không thêm crate mới**
- Khai báo FFI tối thiểu bằng `#[link(name = "user32")]` và `#[link(name = "gdi32")] extern "system"` (theo đúng quy ước `src-tauri/src/platform.rs` đang dùng `shell32`), tránh chạm `Cargo.toml`:
  - `GetDC`, `ReleaseDC`, `GetSystemMetrics`, `GetModuleHandleW`, `GetProcAddress` (gọi an toàn `SetProcessDpiAwarenessContext(PER_MONITOR_AWARE_V2 = -4)` trên Windows 10 1703+, fallback `SetProcessDPIAware()` trên build LTSC cũ hơn như 1607).
  - `CreateCompatibleDC`, `CreateCompatibleBitmap`, `SelectObject`, `BitBlt(SRCCOPY | CAPTUREBLT)`, `GetDIBits`, `DeleteObject`, `DeleteDC`.
- **Top-down DIB (`biHeight = -height`, `biBitCount = 32`, `biCompression = BI_RGB`):** Pixel trả thẳng về `Vec<u8>` theo thứ tự dòng từ trên xuống dạng `BGRA8` — không cần lật trục Y.
- **Tọa độ màn hình ảo (Multi-monitor):** Hỗ trợ tọa độ âm qua `SM_XVIRTUALSCREEN`, `SM_YVIRTUALSCREEN`, `SM_CXVIRTUALSCREEN`, `SM_CYVIRTUALSCREEN` (kẹp biên vùng crop an toàn với `checked_mul` / `saturating_*` chống tràn số & OOM).
- **RAII `Drop` guards:** `ScreenDcGuard`, `MemDcGuard`, `BitmapGuard` đảm bảo giải phóng 100% GDI handle ở mọi nhánh lỗi (không rò rỉ handle GDI khi cắt nhiều lần).
- **Tối ưu ảnh chụp khi Snip:**
  1. Khi bấm `✂ Cắt text` hoặc `Ctrl+Shift+X`: tạm ẩn/không vẽ overlay trong 2 frame (`requestAnimationFrame` × 2 + settle ~45ms), chụp **1 lần toàn bộ màn hình chứa cửa sổ `main`** vào `OcrSessionCache` trong RAM.
  2. Mọi thao tác kéo Spotlight / chỉnh 8 tay nắm / Annotation / OCR / đổi ngôn ngữ quét lại / Pin đều cắt trực tiếp từ buffer RAM này → màn hình được "đóng băng" như Feishu/Snipaste, không bị nháy popup hay thay đổi nội dung giữa chừng.
  3. Khi đóng overlay hoặc hoàn tất không còn Pin đang trỏ tới: `clear_ocr_snapshot()` giải phóng ngay buffer màn hình (giữ lại riêng vùng crop đã ghim trong `PinStore`).

#### Fallback Linux (`#[cfg(not(target_os = "windows"))]`)
- Ưu tiên đọc **trực tiếp vào RAM qua `stdout`**, không ghi tệp ra đĩa:
  1. Wayland: `grim -g "<x>,<y> <w>x<h>" -t ppm -` (hoặc toàn màn hình khi lấy freeze-frame).
  2. X11: `import -window root -crop "<w>x<h>+<x>+<y>" ppm:-` (ImageMagick).
  3. Fallback cuối: `scrot -a "<x>,<y>,<w>,<h>" <temp_png>` (bọc guard `TempFileGuard` xóa ngay khi đọc xong; dùng nếu máy chỉ cài `scrot`).
- Viết parser PPM `P6` thuần Rust (~35 dòng, **0 dependency**) chuyển sang `CapturedImage` `BGRA8` để tái sử dụng chung bộ chia dải & tiền xử lý với Windows.
- OCR chạy `tesseract stdin stdout --psm 6 [-l <lang>] tsv` (xuất `tsv` để vừa lấy chữ vừa lấy **word bounding boxes** cho Whole-word selection; fallback plain stdout nếu phiên bản Tesseract quá cũ!).
- Nếu thiếu công cụ chụp hoặc thiếu `tesseract`/gói ngôn ngữ (`vie`, `chi_sim`), trả lỗi tiếng Việt rõ ràng kèm tên gói cần cài, không panic.

### 2.3 Thuật toán chia dải tại khoảng trắng cho `Windows.Media.Ocr` (không cắt ngang dòng chữ)

**Lý do kỹ thuật:**
- `Windows.Media.Ocr` giới hạn kích thước qua `OcrEngine.MaxImageDimension` (thường ~4096 px). Trong `v3.1.4`, vùng cao bị ép về trần `2800×2200` làm chữ nhỏ bị mờ và mất dấu tiếng Việt.
- Chia dải ngang hợp lý giữ nguyên độ sắc nét sau upscale (2×–3× cho chữ nhỏ), cho phép **phát `ocr-progress` theo từng dải**, **hủy giữa chừng theo `runId`**, và **tự động đảo màu/tăng tương phản độc lập từng dải** (trường hợp vùng cắt nửa Light Mode nửa Dark Mode!).

**Quy trình 7 bước (Rust thuần, kiểm thử unit test trực tiếp trên Linux):**

1. **Quyết định `scale` & ngân sách kích thước:**
   - `scale`: `3.0` nếu `h < 64 || w < 240`; `2.0` nếu `w < 1100 && h < 750`; còn lại `1.0` (chỉ giảm `scale` theo chiều ngang nếu `w * scale + 2 * pad > max_ocr_dim`, mặc định `max_ocr_dim = min(engine_max_dim - 64, 3200)`).
   - `target_strip_src_h`: tính sao cho sau upscale `strip_src_h * scale + 2 * pad <= 1200px` (thường `400..900px` ảnh gốc; `max_strip_src_h` hard cap sao cho `<= 1500px` sau upscale).
   - **Fast path:** Nếu toàn bộ vùng đã nằm gọn trong `target_strip_src_h` và `width * scale <= max_ocr_dim`, trả 1 dải duy nhất (vẫn phát progress `0% → 100%`).
2. **Tính độ sáng & năng lượng ngang theo từng hàng `y`:**
   - Độ sáng `L(x, y) = (77*R + 150*G + 29*B) >> 8`.
   - Loại bỏ viền dọc cố định ở 2% mép trái/phải khi dò khoảng trắng (giảm nhiễu khung bảng/scrollbar).
   - Lấy mẫu nền `row_bg(y)` (xấp xỉ median từ 32–64 mẫu trên hàng `y`) và biên độ động cục bộ `range`.
   - Tính:
     - `ink_ratio(y)`: tỷ lệ pixel có `|L(x, y) - row_bg(y)| > max(18, range / 4)` (chạy tốt trên cả **Light Mode**, **Dark Mode** và nền màu nhạt).
     - `edge_energy(y)`: trung bình `|L(x+1, y) - L(x, y)|` (bắt nét mảnh CJK / chữ tương phản thấp).
   - Hàng `y` là **khoảng trắng** khi `ink_ratio(y) <= 0.008 && edge_energy(y) <= 2.0`.
3. **Gom cụm khe trắng (bảo vệ dấu tiếng Việt & nét CJK):**
   - Gom các hàng trắng liên tiếp thành khe `[gap_start, gap_end]` với độ cao `gap_len = gap_end - gap_start + 1`.
   - **Ràng buộc chống cắt rời dấu:** Các dấu chồng tiếng Việt (`ấ`, `ệ`, `ữ`, `ậ`) và bộ thủ ngang CJK (`二`, `三`) thường tạo khe mảnh `1–3px` giữa dấu và thân chữ. Chỉ ưu tiên khe có `gap_len >= min_gap_h`, trong đó `min_gap_h = max(4, round(0.18 * est_line_height))` (`est_line_height` ước lượng từ phân bố chiều cao các dải "có mực" liền kề, fallback `16px`).
4. **Chọn điểm cắt tối ưu trong cửa sổ tìm kiếm:**
   - Tại vị trí bắt đầu `cur_y`, tìm trong `[cur_y + 0.65 * target_h, min(cur_y + max_h, total_h)]`.
   - Ưu tiên khe trắng rộng nhất (`gap_len` lớn nhất, tie-break gần `cur_y + target_h`), đặt điểm cắt ở **chính giữa khe trắng** (`(gap_start + gap_end) / 2`) → không cắt ngang bất kỳ dòng chữ hay dấu nào, `overlap = 0`.
5. **Fallback khi ảnh đặc (bảng kẻ ô dọc, ảnh nền, không có khe trắng sạch):**
   - Lượt 2: Bỏ qua các cột có độ biến thiên dọc thấp bất thường (đường kẻ bảng dọc kéo dài `> 80%` chiều cao cửa sổ) rồi dò lại khe trắng.
   - Lượt 3 (bắt buộc nếu vẫn đặc): Chọn hàng `y` có bộ `(ink_ratio, edge_energy)` nhỏ nhất trong `[cur_y + 0.75 * target_h, min(cur_y + max_h, total_h)]`, đồng thời thêm **vùng chồng lấn `overlap = max(24px, est_line_h)`** cho dải kế tiếp.
6. **Padding & Tiền xử lý thích ứng theo từng dải:**
   - Mỗi dải tự đo `avg_lum` (Dark Mode nếu `< 140`) và màu biên `edge_color`, phóng to (nearest/bilinear sắc nét trong Rust), bọc `pad = 20px` cùng màu nền → tránh mất ký tự sát viền.
   - Với dải tương phản thấp hoặc Dark Mode: thử biến thể đảo màu/tăng tương phản như `v3.1.4` nhưng **chỉ** chạy lại biến thể phụ khi lượt 1 có `score` thấp (giữ tốc độ cao).
7. **Khử trùng & Ghép tọa độ (`merge_strip_results`):**
   - Quy đổi mọi `OcrLineBox` và `OcrWordBox` từ tọa độ dải có padding về **tọa độ logical viewport** của `main`.
   - Nếu hai dải kề nhau có `overlap > 0`, khử các dòng trùng tại vùng giao nhau khi cả `|y_center_a - y_center_b| <= 0.55 * line_h` và độ tương đồng văn bản chuẩn hóa (normalized Levenshtein/token Jaccard) `>= 0.80` (giữ bản có điểm/số ký tự dài hơn).
   - Chuẩn hóa dòng CJK (gộp khoảng trắng thừa giữa các ký tự Hán do `Windows.Media.Ocr` chèn giữa từng `Word`).

### 2.4 Cầu nối `Windows.Media.Ocr` không phụ thuộc C++

So sánh 2 hướng:
- **Hướng A (Khuyến nghị cho `002-ocr-snip`):** Rust chụp GDI RAM + chia dải/tiền xử lý thuần Rust + khởi chạy 1 worker `powershell.exe` ẩn (`CREATE_NO_WINDOW`) mỗi lượt OCR (hoặc pool ấm tùy chọn), truyền khung nhị phân `BGRA8` qua **`stdin`** (`[Console]::OpenStandardInput()` — không dùng `[Console]::In` tránh lỗi encoding) và đọc kết quả **NDJSON từng dòng** trên **`stdout`**.
  - *Ưu điểm:* **0 crate mới**, không sửa `Cargo.toml`, không lỗi link `x86_64-pc-windows-gnu` hay MSVC trên CI, không ghi ảnh nhạy cảm xuống ổ cứng, hủy tức thì bằng `child.kill()`.
  - *Lưu ý Defender:* Không dùng `-EncodedCommand`; lưu script tĩnh `.ps1` UTF-8 BOM có phiên bản (`jms_ocr_worker_v3.ps1`) tại `app_data_dir()/cache/` (dọn bản cũ). Nếu bị antivirus doanh nghiệp chặn PowerShell, trả lỗi hướng dẫn rõ thay vì treo app.
- **Hướng B (Tùy chọn tương lai sau trait `OcrBackend`):** Dùng crate `windows` gọi WinRT `OcrEngine` trực tiếp trong Rust để bớt ~250ms khởi động PowerShell. **Chưa nên làm lúc này** vì làm phình `Cargo.lock`/CI và tăng rủi ro lỗi toolchain GNU/MSVC.

Giao thức `stdin` -> `stdout` NDJSON của worker Windows:
- Worker khởi tạo xong in: `{"type":"ready","availableLanguages":[...],"maxImageDimension":4096}`
- Rust gửi header từng dải: `[magic "JMS1" (4B)][strip_idx u32 LE][w u32 LE][h u32 LE][pad u32 LE][scale_f32 u32 bits][src_y_start u32 LE][is_dark u8][lang_len u16 LE][lang UTF-8][bgra_len u32 LE][bgra_bytes...]`
- Worker trả 1 dòng JSON/dải: `{"type":"strip","stripIndex":0,"language":"vi-VN","lines":[{"text":"...","x":...,"y":...,"w":...,"h":...,"words":[...]}]}`
- Kết thúc: Rust gửi `magic "END0"`, worker thoát sạch với code `0`.

### 2.5 Cơ chế phát event `ocr-progress` & Hủy theo `runId`

- Quản lý trong `AppState.ocr: Arc<OcrRunRegistry>` (cùng triết lý với `PlaybackCoordinator` trong `src-tauri/src/playback.rs`):
  - `active_run_id: Mutex<Option<String>>`
  - `cancelled_ids: Mutex<VecDeque<String>>` (bộ nhớ vòng tối đa 64 `runId` để xử lý trường hợp lệnh `cancel_ocr_run(runId)` **tới sớm hơn** khi task `spawn_blocking` kịp đăng ký!).
  - `active_child_pid: Mutex<Option<(String, u32)>>` (chỉ giữ PID của worker tương ứng với `runId` hiện tại; Linux/Windows dùng `Child::kill()` bọc trong `Arc<Mutex<Option<Child>>>` hoặc handle an toàn).
- **Quy tắc sinh `runId`:** Frontend tăng `snipRequestIdRef.current` và sinh `ocr_<seq>_<ts>` đồng bộ ngay khi thả chuột, truyền thẳng xuống `capture_screen_text(..., run_id)` → user nhấn `Esc` sau 10ms (kể cả trước khi invoke trả về) vẫn hủy đúng phiên đó!
- **Tự động hủy phiên cũ:** Khi bắt đầu `runId` mới, Registry tự đánh dấu hủy phiên đang chạy (nếu có) và kill worker cũ → tránh đua kết quả (race condition) khi user cắt liên tiếp hoặc đổi ngôn ngữ quét lại.
- **RAII `OcrRunGuard`:** Khi thread kết thúc/lỗi/bị hủy, tự dọn `active_child` và `active_run_id` nếu vẫn khớp `runId` của chính mình, đảm bảo worker cũ không ghi đè trạng thái của worker mới.
- **Sự kiện `ocr-progress`:** Phát khi chuyển pha (`capturing`, `splitting`, `recognizing`, `merging`) và sau mỗi dải hoàn tất, cuối cùng phát `done` / `cancelled` / `error`.
- **Dọn dẹp Frontend:** `listen<OcrProgressEvent>('ocr-progress', ...)` trong `useEffect` có biến `disposed` + gọi `unlisten()` ở cleanup (`AGENTS.md` Quy tắc #4), lọc nghiêm ngặt `payload.runId === activeOcrRunIdRef.current`.

---

## 3. Cấu trúc Overlay React & Cửa sổ Pin

Giữ nguyên `src/components/TextSnipOverlay.tsx` làm điểm nhập chính để không phá `App.tsx`, tách các phần phức tạp vào `src/components/snip/`:

```text
src/components/
├── TextSnipOverlay.tsx           # Điều phối state máy overlay (selecting -> adjusting -> annotating -> capturing -> result)
└── snip/
    ├── SpotlightMask.tsx         # Freeze-frame backdrop + SVG mask khoét sáng + badge kích thước/tọa độ
    ├── SelectionBox.tsx          # Khung chọn kéo di chuyển + 8 handles (nw,n,ne,e,se,s,sw,w) + toolbar nổi cạnh khung
    ├── AnnotationCanvas.tsx      # [React.lazy] Canvas vector HiDPI: Pen, Arrow, Rect, Highlight, Mosaic, Text, Undo/Redo
    ├── WordSelectionLayer.tsx    # Lớp chọn nguyên từ / kéo chọn theo word bounding box trực tiếp trên ảnh
    ├── OcrProgressBanner.tsx     # Thanh tiến trình theo event `ocr-progress` + nút Hủy ngay (`runId`)
    ├── PinWindowView.tsx         # Root view cho cửa sổ Pin độc lập trên Desktop (`label` bắt đầu bằng `pin-`)
    └── PinnedCard.tsx            # Card Pin in-overlay (dùng cho Web Preview & fallback Wayland)
```

### 3.1 Spotlight & 8 tay nắm (`SelectionBox`)
- Dùng **Pointer Events** (`pointerdown`/`pointermove`/`pointerup` + `setPointerCapture`) theo quy tắc `SKILL.md` (chạy ổn định trên cả WebKitGTK và WebView2).
- Khi kéo tạo vùng chọn mới hoặc chỉnh 8 tay nắm (`nw`, `n`, `ne`, `e`, `se`, `s`, `sw`, `w`):
  - Giới hạn trong viewport, tối thiểu `8×8 px`.
  - Kéo bên trong khung để di chuyển toàn bộ vùng chọn; `Shift` khi kéo góc giữ tỷ lệ vuông; phím `Arrow` dịch `1px` (`Shift+Arrow` dịch `10px`); `Enter` hoặc double-click chạy OCR ngay.
  - Badge `W × H px` và thanh nút thao tác tự lật lên trên/vào trong khi khung sát cạnh dưới hoặc phải màn hình.
  - Thanh công cụ cạnh khung: `📋 OCR`, `✏ Chú thích`, `📌 Ghim`, `📷 Copy ảnh`, `↺ Chọn lại`, `✕ Hủy`.
- **Tích hợp Ghost Mode & Hit-testing (`App.tsx`):**
  - Ở `selecting`/`adjusting`/`annotating`: `begin_text_snip` tạm tắt `set_ignore_cursor_events(false)` và gọi `set_focus()`.
  - Ở `capturing`: giữ click-through để người dùng không kẹt chuột, hiển thị `OcrProgressBanner` nổi (không che vùng chọn).
  - Ở `idle`: trả đúng trạng thái Ghost Mode; giữ `snipResultRef`, `[data-key-combo-menu="true"]`, và các `pinCardRefs` (nếu dùng fallback in-overlay) trong danh sách target tương tác.

### 3.2 Lazy Annotation Canvas (`AnnotationCanvas.tsx`)
- **Chỉ mount khi user bấm `✏ Chú thích`** thông qua `React.lazy(() => import('./snip/AnnotationCanvas'))` + `<Suspense>` → tốn `0` byte bộ nhớ Canvas và `0` ms render cho luồng cắt text thuần túy.
- Lưu dữ liệu ở dạng vector `AnnotationItem[]` (dễ Undo/Redo `Ctrl+Z`/`Ctrl+Y`, đổi kích thước không vỡ nét).
- Công cụ: `pen`, `arrow`, `rect`, `highlighter`, `mosaic` (pixelate che thông tin nhạy cảm), `text`; bảng 6 màu + 3 độ dày nét.
- Khi xuất ảnh (`Copy ảnh` / `Ghim Pin`): hàm `compositeAnnotatedCrop()` vẽ ảnh gốc sạch từ freeze-frame + lớp vector lên offscreen canvas đúng `rect × dpr` thành PNG Blob/bytes.
- **Quan trọng:** Nút `OCR` mặc định nhận diện trên **ảnh gốc chưa vẽ chú thích** để mũi tên/khung đỏ không làm hỏng kết quả nhận diện chữ.

### 3.3 Whole-word Selection & Nâng cấp `TextSnipResultCard`
- **Trên ảnh chụp (`WordSelectionLayer`):** Khi có `words[]` (chế độ *Chọn chữ trên ảnh* bật từ nút OCR nhanh hoặc ResultCard), phủ các span trong suốt đúng tọa độ từng từ để:
  - Click đơn chọn **nguyên 1 từ** (hoặc nguyên mã 12 số).
  - `Shift+Click` hoặc kéo chuột chọn dải **nguyên từ liên tiếp** (không cắt nửa chữ).
  - `Ctrl+C` copy đoạn đang chọn; nhấn `📥 + List 1` đẩy thẳng các mã 12 số bóc được.
- **Trong `TextSnipResultCard`:**
  - Giữ toàn bộ nút của `v3.1.4` (`Copy`, `+ List 1`, `Cắt lại`, dropdown chọn ngôn ngữ, tự động copy).
  - Bổ sung: **chip chọn nhanh từng mã 12 số** phát hiện được, nút **`📌 Ghim`** (ghim ảnh hoặc ghim text), **banner cảnh báo nhẹ** khi `missingRecommendedPacks` không rỗng (Windows 10 LTSC), và chọn nguyên từ khi double-click (`Intl.Segmenter` fallback regex `[\p{L}\p{N}]+` hỗ trợ tiếng Việt có dấu & CJK).
- **Kết nối List 1 an toàn (giữ đúng invariant của `Jms`):**
  - Dùng `parseCodeLines()` & `isValidTwelveDigitCode()` sẵn có trong `src/utils/codeFormat.ts`.
  - Chế độ nối mặc định **Append vào cuối List 1**, tùy chọn **Chống trùng mã (dedupe)** (checkbox mặc định tắt để không thay đổi hành vi `v3.1.4`).
  - **Không cho phép ghi đè List 1 khi `playbackStatus === 'running'`** (vẫn mở khóa khi `IDLE` hoặc `PAUSED` đúng quy tắc State Machine 3 trạng thái trong `SKILL.md`!). Nếu đang `RUNNING`, chỉ copy clipboard + hiện gợi ý "Tạm dừng để thêm vào List 1".
  - Cập nhật `initialBatch` nhất quán khi `list2.length === 0` (giữ đúng logic `syncCodeQueue` hiện có trong `App.tsx`).

### 3.4 Cửa sổ Pin (`PinWindow` — Hybrid Desktop + Fallback)
- **Trên Desktop (Tauri v2):**
  - Tạo cửa sổ native độc lập **từ Rust** (`tauri::WebviewWindowBuilder`) với label `pin-<uuid>`, `transparent: true`, `decorations: false`, `always_on_top: true`, `skip_taskbar: true`, `resizable: true`, `shadow: true`, nạp URL `WebviewUrl::App("index.html".into())`.
  - **Không dùng query string `?pin=...`** ở bản Tauri đóng gói (tránh lỗi resolve asset trên WebView2/WebKitGTK): `src/main.tsx` đọc `getCurrentWebviewWindow().label`; nếu bắt đầu bằng `"pin-"` thì chỉ mount `<PinWindowView pinId={label} />` (nhẹ, không khởi tạo global shortcut / `MacroPanel` / vòng lặp polling click-through).
  - Dữ liệu ảnh/text lớn được lưu trong Rust `PinStore` (`Arc<Mutex<HashMap<String, PinItem>>>` giới hạn tối đa **8 cửa sổ Pin** để kiểm soát RAM WebView2), `PinWindowView` gọi `get_pin_item(pinId)` 1 lần khi mount; dọn sạch khi nhận `WindowEvent::Destroyed`.
  - Tính năng Pin: kéo tự do (`startDragging`), giữ always-on-top, lăn chuột zoom `0.25×..4×` (cùng trải nghiệm mượt như `NumberWheelInput`), chỉnh độ mờ (`opacity 25%..100%`), chuyển xem Ảnh / Text OCR, Copy ảnh / Copy text, **`📥 + List 1`** (gửi event `pin-append-codes` về cửa sổ `main`), nút Đóng (`Esc` hoặc `✕`).
  - **Fallback tự động:** Nếu tạo cửa sổ native thất bại (ví dụ Wayland compositor chặn vị trí/transparency) thì tự rơi về `PinnedCard` in-overlay.
- **Trên Web Preview (`!isTauri()`):** Dùng trực tiếp `PinnedCard` in-overlay có đủ drag/resize/zoom/opacity/switch Ảnh-Text/Copy/`+ List 1`/Close để E2E kiểm thử trọn vẹn trên trình duyệt.

---

## 4. Chế độ Mock cho Web Preview (`!isTauri()`)

Tạo tệp gọn `src/services/ocrMock.ts` (để không làm phình `src/services/tauriApi.ts`), nối vào các hàm export trong `tauriApi.ts` khi `!isTauri()`:

- **Snapshot giả lập (`captureOcrSnapshot`):** Render 1 `<canvas>` giả lập ứng dụng desktop (header J&T JMS PC, các dòng mã 12 số `812345678901`, `987654321098`, `112233445566`, dòng tiếng Việt có dấu `"Trạng thái: Đang giao hàng — Đã xác nhận"`, dòng tiếng Trung `"快递单号：已揽收"`) → trả về DataURL PNG để test trực quan Spotlight, 8 handles, Annotation Mosaic/Arrow, và Pin!
- **Tiến trình `ocr-progress` thật & hủy theo `runId`:**
  - Chạy bộ phát mock event bất đồng bộ qua `setTimeout` + `Map<string, AbortController>` theo đúng `runId`.
  - Phát tuần tự: `capturing (10%)` -> `splitting (25%)` -> `recognizing` dải `1/N..N/N (30%..90%)` -> `merging (95%)` -> `done (100%)`.
  - `cancelOcrRun(runId)` gọi `abort()` ngay lập tức → phát `cancelled`, không trả kết quả trễ.
- **Kịch bản kiểm thử qua URL query hoặc `window.__JMS_OCR_MOCK__`:**
  - `normal` (mặc định): trả đủ văn bản Việt/Anh/Trung + mã 12 số + `words[]`/`lineBoxes[]` khớp tọa độ.
  - `ltsc`: chỉ có `availableLanguages: ["en-US"]`, `engineStatus: "partial_packs"`, `missingRecommendedPacks: ["vi-VN", "zh-Hans-CN"]` để test banner cảnh báo Windows 10 LTSC.
  - `empty`: trả chuỗi rỗng để test empty-state UI.
  - `slow`: 6 dải × `400ms` để E2E bấm **Hủy** giữa chừng và kiểm chứng không có kết quả cũ ghi đè.
  - `error`: ném lỗi giả lập để test hộp báo lỗi & nút thử lại.
- **Mock PinStore:** `Map<string, PinItem>` trong RAM trình duyệt + phát callback nội bộ `pin-append-codes` nối thẳng vào List 1 của `App.tsx`.

---

## 5. Lưu ý Tương thích Chéo (Windows / Windows 10 LTSC / Linux) & Kiểm tra `Cargo.toml` / `capabilities/`

### 5.1 Tương thích `Windows.Media.Ocr` trên Windows 10 LTSC
- **Vấn đề:** Windows 10 LTSC thường tắt Windows Update/Store và lược bỏ Features on Demand (FoD), dẫn đến chỉ có `en-US` (hoặc **không có** gói OCR nào), thiếu `vi-VN` / `zh-Hans-CN`.
- **Cách xử lý an toàn:**
  - Không giả định `vi-VN` hay `zh-Hans-CN` tồn tại. Luôn duyệt `OcrEngine::AvailableRecognizerLanguages`.
  - Chuỗi fallback: ngôn ngữ user chọn -> `TryCreateFromUserProfileLanguages()` -> `AvailableRecognizerLanguages[0]` -> nếu `Count == 0` trả `engineStatus: "no_packs"` kèm lỗi hướng dẫn rõ (không panic).
  - Nếu thiếu `vi-VN` hoặc `zh-Hans-CN`: trả `engineStatus: "partial_packs"` + `missingRecommendedPacks`, hiển thị cảnh báo **không chặn luồng** (vì `en-US` vẫn đọc rất tốt mã vận đơn 12 số!). Kèm lệnh cài gợi ý trong tooltip/chi tiết:
    - `Add-WindowsCapability -Online -Name "Language.OCR~~~vi-VN~0.0.1.0"`
    - `Add-WindowsCapability -Online -Name "Language.OCR~~~zh-Hans~0.0.1.0"`
    - Lưu ý riêng cho LTSC offline: cần mount ISO Windows FoD tương ứng phiên bản build và thêm `-Source D:\LanguagesAndOptionalFeatures -LimitAccess` (hoặc cài qua `DISM`).
- **DPI / Multi-monitor:** Dùng `GetProcAddress` dò `SetProcessDpiAwarenessContext` để tránh lỗi thiếu symbol trên Windows 10 bản đầu (1507/1607); fallback `SetProcessDPIAware()`.
- **Không dùng thư viện C++ nặng:** Từ chối `tesseract-sys`/`leptess`, `opencv`, `onnxruntime`/PaddleOCR, `xcap`/`screenshots` (tránh lỗi CMake/LLVM/PipeWire/libclang trên `windows-latest` & `ubuntu-22.04` và giữ thời gian CI nhanh).
- **Bảo mật & Log:** Không ghi nội dung chữ nhận diện nhạy cảm ra `jms.log` (chỉ ghi kích thước vùng, số dải, có fallback split không, `runId`, ngôn ngữ, số ký tự/dòng, `elapsed_ms`, lỗi). Tất cả log runtime lưu trong `app.path().app_data_dir().join("logs").join("jms.log")`.
- **Zero `.unwrap()` / `.expect()`** trên dữ liệu runtime; toàn bộ `#[tauri::command]` trả `Result<T, String>`.

### 5.2 Kết quả kiểm tra `Cargo.toml`, `tauri.conf.json` và `capabilities/default.json`

| Tệp cấu hình | Hiện trạng | Có cần sửa không? | Chi tiết |
| --- | --- | --- | --- |
| `src-tauri/Cargo.toml` | `v3.1.2` (local) / `v3.1.4` (`origin/main`, đã đổi `crate-type = ["rlib"]`); có `tauri 2`, `clipboard-manager 2`, `dialog 2`, `global-shortcut 2`, `os 2`, `serde`, `serde_json`, `windows-sys 0.59` | **KHÔNG cần thêm crate** | Giữ nguyên `crate-type = ["rlib"]` từ `v3.1.4`. Win32 GDI + DPI awareness dùng `extern "system"` (`user32`, `gdi32`) giống mẫu `platform.rs`. Copy ảnh clipboard dùng `app.clipboard().write_image(...)` phía Rust (`tauri-plugin-clipboard-manager` đã có sẵn). |
| `src-tauri/tauri.conf.json` | Cửa sổ `main` đã bật `transparent: true`, `decorations: false`, `alwaysOnTop: true`, `shadow: false`, `maximized: true` | **KHÔNG cần sửa** | Overlay `main` đã đủ thuộc tính. Cửa sổ `pin-*` được tạo động bằng Rust `WebviewWindowBuilder`. |
| `src-tauri/capabilities/default.json` | `"windows": ["main"]`, đã có `core:default`, `core:event:default`, `core:window:default`, `set-ignore-cursor-events`, `cursor-position`, `outer-position`, `scale-factor`, `clipboard-manager:allow-read-text/write-text`, `dialog:default`, `global-shortcut:*`, `os:default` | **Không bắt buộc cho `main`** *(nếu mọi lệnh `set_focus` / `write_image` đi qua Rust)* | Chỉ bổ sung `core:window:allow-set-always-on-top`, `core:window:allow-available-monitors`, `core:window:allow-current-monitor` nếu muốn Frontend JS tự gọi trực tiếp. *(Lưu ý: tạo cửa sổ `pin-*` từ Rust **không** cần `core:webview:allow-create-webview-window`.)* |
| `src-tauri/capabilities/pin.json` *(đề xuất mới — **cần bạn duyệt trước khi tạo**)* | Chưa tồn tại | **CÓ — nếu dùng cửa sổ `pin-*` native độc lập** | Tách riêng theo nguyên tắc **quyền tối thiểu (least privilege)** thay vì nới rộng `default.json`: `"windows": ["pin-*"]`, permissions gồm `core:default`, `core:event:default`, `core:window:default`, `core:window:allow-start-dragging`, `core:window:allow-set-always-on-top`, `core:window:allow-is-always-on-top`, `core:window:allow-set-size`, `core:window:allow-set-position`, `core:window:allow-set-focus`, `core:window:allow-close`, `clipboard-manager:allow-write-text`. *(Tất cả các permission `core:window:*` trên đã được đối chiếu có mặt trong `src-tauri/gen/schemas/desktop-schema.json`.)* |

---

## 6. Danh sách Chính xác các Tệp Tạo mới / Sửa đổi

> **Quy tắc `AGENTS.md` #5:** Không sửa `Cargo.toml`, `tauri.conf.json`, hoặc thêm `capabilities/pin.json` khi chưa có xác nhận rõ ràng của bạn.

### 6.1 Giữ nguyên (KHÔNG sửa)
- `src-tauri/Cargo.toml` (giữ `crate-type = ["rlib"]` từ `v3.1.4`)
- `src-tauri/tauri.conf.json`
- `src-tauri/capabilities/default.json` (giữ tối thiểu cho `main`; chỉ mở rộng nếu bạn chọn phương án không dùng `pin.json`)
- `src/components/KeyComboChip.tsx`, `src/components/HistorySettings.tsx`, `src/components/HotkeySettings.tsx` (giữ nguyên toàn bộ bản sửa của `v3.1.3` / `v3.1.4`)

### 6.2 Cần phê duyệt riêng (quyền Tauri cho cửa sổ Pin độc lập)
- `src-tauri/capabilities/pin.json` (**tạo mới** — quyền tối thiểu riêng cho `"windows": ["pin-*"]`)

### 6.3 Tệp tạo mới
**Backend (`src-tauri/src/`):**
- `src-tauri/src/pin.rs` — `PinStore` (`Arc<Mutex<HashMap<String, PinItem>>>`, giới hạn tối đa 8 Pin), `create_pin_window`, `get_pin_item`, `close_pin_window`, `set_pin_always_on_top`, `copy_image_to_clipboard` (dọn sạch khi `WindowEvent::Destroyed`). *(Có thể đặt trực tiếp trong `ocr.rs` nếu muốn ít tệp hơn, nhưng tách `pin.rs` giúp `ocr.rs` sạch trách nhiệm.)*

**Frontend (`src/`):**
- `src/components/snip/SpotlightMask.tsx`
- `src/components/snip/SelectionBox.tsx`
- `src/components/snip/AnnotationCanvas.tsx` *(tải lười qua `React.lazy`)*
- `src/components/snip/WordSelectionLayer.tsx`
- `src/components/snip/OcrProgressBanner.tsx`
- `src/components/snip/PinWindowView.tsx`
- `src/components/snip/PinnedCard.tsx`
- `src/services/ocrMock.ts`

### 6.4 Tệp sửa đổi (chỉnh đúng phạm vi, dựa trên `origin/main` `v3.1.4`)
**Backend (`src-tauri/src/`):**
- `src-tauri/src/ocr.rs` — nâng cấp từ `v3.1.4`: RAM GDI capture + Linux PPM `stdout`, `OcrSessionCache`, pure-Rust whitespace strip splitter + overlap dedup, worker `Windows.Media.Ocr` `stdin`/`stdout` NDJSON, `tesseract ... tsv`, `OcrRunRegistry` (`ocr-progress` + cancel theo `runId`), `OcrWordBox`/`OcrLineBox`, phát hiện thiếu language pack Windows 10 LTSC, unit test thuần.
- `src-tauri/src/lib.rs` — thêm `mod pin;`, quản lý `OcrRunRegistry`, `OcrSessionCache`, `PinStore` trong `AppState`; đăng ký command mới (`begin_ocr_snapshot`, `get_ocr_snapshot`, `clear_ocr_snapshot`, `cancel_ocr_run`, `copy_image_bytes`, `create_pin`, `get_pin_item`, `update_pin_always_on_top`, `close_pin`, `pin_append_codes_to_list1`) và mở rộng `capture_screen_text` tương thích ngược (`run_id: Option<String>`, `use_snapshot: Option<bool>`). Giữ nguyên toàn bộ command của `v3.1.3`/`v3.1.4`.

**Frontend (`src/`):**
- `src/main.tsx` — rẽ nhánh sớm nếu `getCurrentWebviewWindow().label.startsWith('pin-')` (chỉ mount `PinWindowView`).
- `src/types/macro.ts` — mở rộng `OcrCaptureResult` (optional/defaulted), thêm `OcrWordBox`, `OcrLineBox`, `OcrProgressEvent`, `OcrSnapshot`, `PinItem`, `AnnotationItem`, `OcrEngineStatus`.
- `src/services/tauriApi.ts` — thêm wrapper `beginOcrSnapshot`, `clearOcrSnapshot`, `cancelOcrRun`, `subscribeOcrProgress` (trả `UnlistenFn`), `copyImageBytes`, `createPin`/`getPinItem`/`closePin`/`setPinAlwaysOnTop`/`subscribePinAppendCodes`; cập nhật `captureScreenText` nối `ocrMock.ts` khi `!isTauri()`.
- `src/components/TextSnipOverlay.tsx` — tái cấu trúc sử dụng các component con `src/components/snip/*`, giữ nguyên API/UX tương thích với `App.tsx` + thêm whole-word, chip mã 12 số, LTSC warning, nút Ghim.
- `src/App.tsx` — thêm subscribe `ocr-progress` + `pin-append-codes` (có `unlisten()`), state `ocrProgress`/`pins` (fallback in-overlay), guard `RUNNING` không ghi đè List 1, khôi phục Ghost Mode sạch sau snip; **giữ nguyên** toàn bộ logic `v3.1.3`/`v3.1.4` (`[data-key-combo-menu="true"]`, history hotkeys, DnD).
- `src/index.css` — thêm CSS cho 8 handles, Spotlight mask, toolbar nổi, WordSelectionLayer, OcrProgressBanner, Pin card (giữ nguyên `.snip-*` nền tảng, tương phản dark và hiệu ứng nảy lò xo của `v3.1.2`–`v3.1.4`).

---

## 7. Các điểm cần bạn xác nhận trước khi triển khai

1. **Gốc nhánh Git:** Xác nhận tách nhánh tính năng mới (`feat/002-ocr-snip`) từ **`origin/main` (`dade840` / `v3.1.4`)** để tránh xung đột với `v3.1.3` & `v3.1.4`?
2. **Quyền cửa sổ Pin (`src-tauri/capabilities/pin.json`):** Bạn duyệt tạo mới tệp quyền tối thiểu `src-tauri/capabilities/pin.json` (`windows: ["pin-*"]`) cho cửa sổ Pin độc lập trên Desktop (kèm fallback in-overlay cho Web Preview / Wayland)?
3. **Copy ảnh clipboard:** Giữ thao tác `write_image` hoàn toàn trong command Rust (`copy_image_bytes`) để không phải sửa `capabilities/default.json`, đồng ý chứ?
4. **Cơ chế OCR Windows:** Đồng ý dùng **Hướng A** (Rust GDI RAM + chia dải Rust thuần + PowerShell 5.1 WinRT worker qua `stdin`/`stdout` NDJSON, 0 crate mới) thay vì thêm crate `windows` nặng?
5. **Điền `specs/002-ocr-snip/spec.md`:** Tệp này hiện trống — bạn muốn tôi giữ nguyên hay bổ sung đặc tả chính thức dựa trên `plan.md` đã duyệt?
