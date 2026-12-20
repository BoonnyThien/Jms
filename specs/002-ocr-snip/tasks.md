# Danh sách Công việc — `002-ocr-snip` (Cắt Text OCR, Spotlight, Annotation & Pin)

> **Trạng thái:** `DONE` (hoàn tất trên `feat/002-ocr-snip`, chờ xác nhận build Windows/Linux đầy đủ trên CI)  
> **Kế hoạch liên kết:** [plan.md](./plan.md)  
> **Thứ tự triển khai:** Đồng bộ tránh xung đột -> **Backend OCR & progress** -> **Overlay & Spotlight** -> **Whole-word & Annotation** -> **Pin & kết nối List 1** -> **E2E Web Preview** -> Rà soát & Checkpoint.

---

## Phase 0 — Đồng bộ Nền tảng & Tránh Xung đột (Chạy đầu tiên sau khi duyệt)

- [x] **T0.1** Xác nhận baseline git (`local main = 9b6e297 / v3.1.2`, `origin/main = dade840 / v3.1.4`), tách nhánh `feat/002-ocr-snip` trực tiếp từ `origin/main` (`dade840`) để giữ nguyên toàn bộ `v3.1.3` (per-history hotkeys + JSON export/import) và `v3.1.4` (`ocr.rs` gốc, `TextSnipOverlay.tsx`, `crate-type = ["rlib"]`, `KeyComboChip` portal, `HistorySettings` DnD).
- [x] **T0.2** Ghi mục `IN_PROGRESS` mới vào `SESSION_LOG.md` với mốc `Rollback To: dade840`, nhánh `feat/002-ocr-snip`, danh sách tệp sẽ tác động.
- [x] **T0.3** Rà soát chốt các câu hỏi mục 7 trong `plan.md` (duyệt triển khai theo `tasks.md`, tạo `src-tauri/capabilities/pin.json` quyền tối thiểu riêng cho `pin-*`, giữ nguyên `Cargo.toml`/`tauri.conf.json`/`default.json`).

---

## Phase 1 — Backend OCR, RAM Capture, Chia dải & `ocr-progress`

- [x] **T1.1 (Kiểu dữ liệu & tương thích ngược):** Mở rộng `OcrCaptureResult` trong `src-tauri/src/ocr.rs` (`#[serde(default)]` cho `line_boxes`, `words`, `engine_status`, `missing_recommended_packs`, `warnings`, `strip_count`, `elapsed_ms`, `run_id`); định nghĩa `OcrProgressEvent`, `OcrWordBox`, `OcrLineBox`, `CapturedImage`.
- [x] **T1.2 (Chụp màn hình trên RAM):**
  - Windows (`#[cfg(target_os = "windows")]`): triển khai GDI FFI (`user32`, `gdi32`) với `GetProcAddress(SetProcessDpiAwarenessContext)` fallback `SetProcessDPIAware()`, `BitBlt(SRCCOPY | CAPTUREBLT)`, top-down `GetDIBits` vào `Vec<u8>` BGRA8, hỗ trợ virtual screen đa màn hình, bọc 100% handle trong RAII `Drop`.
  - Linux (`#[cfg(not(target_os = "windows"))]`): triển khai capture `stdout` trực tiếp (`grim -t ppm -`, `import ... ppm:-`) + parser PPM `P6` thuần Rust; fallback `scrot` qua guard tự xóa tệp tạm.
  - Thêm `OcrSessionCache` giữ ảnh freeze-frame trên RAM và command `begin_ocr_snapshot`, `get_ocr_snapshot_bytes`, `clear_ocr_snapshot`.
- [x] **T1.3 (Bộ chia dải tại khoảng trắng thuần Rust):**
  - Viết thuật toán `compute_scale_and_strips()` trên buffer `BGRA8` (đo `ink_ratio` + `edge_energy` theo hàng, xử lý Light/Dark Mode, bỏ qua viền dọc ngoài cùng, ràng buộc `min_gap_h` bảo vệ dấu tiếng Việt và nét CJK).
  - Bổ sung fallback lượt 2 (bỏ qua đường kẻ bảng dọc) và lượt 3 (điểm cực tiểu mực + vùng `overlap` + khử trùng dòng theo `y_center`/Jaccard).
  - Quy đổi tọa độ `OcrWordBox` / `OcrLineBox` về logical viewport px; chuẩn hóa khoảng trắng thừa giữa ký tự CJK.
- [x] **T1.4 (Engine OCR & `OcrRunRegistry` hủy theo `runId`):**
  - Windows: worker PowerShell 5.1 ẩn (`CREATE_NO_WINDOW`) đọc nhị phân `BGRA8` từ `[Console]::OpenStandardInput()` -> `SoftwareBitmap::CreateCopyFromBuffer`, trả NDJSON từng dải (`ready` có `maxImageDimension`, `strip`, `error`), xuất word boxes từ `Line.Words`.
  - Windows 10 LTSC: kiểm tra `AvailableRecognizerLanguages`, fallback an toàn (`requested -> user profile -> first available -> no_packs`), trả `missing_recommended_packs` (`vi-VN`, `zh-Hans-CN`).
  - Linux: pipe PPM `P6` vào `tesseract stdin stdout --psm 6 [-l <lang>] tsv`.
  - Triển khai `OcrRunRegistry` (`active_run_id`, vòng `cancelled_ids`, handle kill child process, RAII `OcrRunGuard`), tự động hủy phiên cũ khi có `runId` mới, phát event **`ocr-progress`** từng pha/từng dải.
- [x] **T1.5 (Đăng ký Tauri Commands & logging):** Cập nhật `src-tauri/src/lib.rs` (giữ nguyên mọi command `v3.1.3`/`v3.1.4`), thêm `cancel_ocr_run`, `copy_image_bytes` (qua `app.clipboard().write_image`), mở rộng `capture_screen_text` tương thích ngược (`run_id`, `use_snapshot`), ghi log metadata (không log nội dung chữ nhạy cảm) vào `app_data_dir()/logs/jms.log`.
- [x] **T1.6 (Unit Test Rust thuần):** Kiểm thử `8/8 PASS` (`ocr_harness` offline) + `cargo check --target x86_64-pc-windows-gnu --offline` `0` lỗi / `0` cảnh báo.

---

## Phase 2 — Overlay, Spotlight & 8 Tay nắm (Handles)

- [x] **T2.1 (Types & API bridge):** Cập nhật `src/types/macro.ts` và `src/services/tauriApi.ts`.
- [x] **T2.2 (`SpotlightMask.tsx`):** Render ảnh freeze-frame nền, SVG mask khoét lỗ sáng 100%, crosshair tọa độ, badge `W × H px`, gợi ý `Esc / Chuột phải: Hủy`.
- [x] **T2.3 (`SelectionBox.tsx` — 8 handles):** Kéo tạo/di chuyển, 8 handles bằng Pointer Events + `setPointerCapture`, `Shift` giữ vuông, `Arrow`/`Shift+Arrow`, `Enter`/double-click chạy OCR, toolbar nổi tự lật.
- [x] **T2.4 (`OcrProgressBanner.tsx`):** Thanh tiến trình gắn `ocr-progress` lọc theo `runId` + nút **`✕ Hủy`**.
- [x] **T2.5 (Tích hợp `TextSnipOverlay.tsx` & `App.tsx`):** Máy trạng thái `idle -> selecting -> adjusting -> annotating -> capturing -> result`; `listen('ocr-progress')` có `unlisten()`; giữ nút Hủy tương tác được trong `capturing`; khôi phục Ghost Mode sạch; giữ `[data-key-combo-menu="true"]`.
- [x] **T2.6 (CSS `src/index.css`):** Style 8 handles (`pointer-events: auto` + sửa override `.snip-selection-box`), Spotlight, word boxes.

---

## Phase 3 — Whole-word Selection, Lazy Annotation & Cảnh báo LTSC

- [x] **T3.1 (`WordSelectionLayer.tsx`):** Lớp chọn nguyên từ theo `OcrWordBox`, click / keyboard / `Shift+Click` / kéo dải, `Ctrl+C` copy, đẩy List 1.
- [x] **T3.2 (Nâng cấp `TextSnipResultCard` trong `TextSnipOverlay.tsx`):** Double-click whole-word snap (`Intl.Segmenter` / Unicode regex), chip chọn nhanh mã 12 số, banner cảnh báo không chặn Windows 10 LTSC, nút `🔤 Từ` và `📌 Ghim`.
- [x] **T3.3 (`AnnotationCanvas.tsx` — Lazy-loaded):** Chunk tách riêng (`5.81 kB`), hỗ trợ `pen`, `arrow`, `rect`, `highlighter`, `mosaic`, `text`, Undo/Redo (`Ctrl+Z`/`Ctrl+Y`), `compositeAnnotatedCrop()` trong `src/utils/snipComposite.ts`, OCR mặc định quét ảnh sạch.

---

## Phase 4 — Cửa sổ Pin & Kết nối List 1

- [x] **T4.1 (Backend `src-tauri/src/pin.rs` & `capabilities/pin.json`):** `PinStore` tối đa 8 Pin, tự dọn `WindowEvent::Destroyed`, `WebviewWindowBuilder` `pin-*` (không query string), 5 commands Pin, quyền tối thiểu riêng `capabilities/pin.json`.
- [x] **T4.2 (`PinWindowView.tsx` & `src/main.tsx`):** Rẽ nhánh theo `getCurrentWebviewWindow().label.startsWith('pin-')`, kéo native, always-on-top, zoom wheel, opacity, Ảnh/Text, Copy ảnh/text, `📥 + List 1`, đóng `Esc`/`✕`.
- [x] **T4.3 (`PinnedCard.tsx` fallback & Web Preview):** Tự fallback in-overlay trên Web Preview / Wayland; `data-pin-card="true"` đưa vào hit-test kể cả khi Ghost Mode bật.
- [x] **T4.4 (Kết nối List 1 an toàn):** Dùng `parseCodeLines()` / `isValidTwelveDigitCode()`, hỗ trợ `dedupe`, cập nhật `initialBatch` khi `list2.length === 0`, chặn sửa List 1 khi `RUNNING`, lắng nghe `pin-append-codes` có `unlisten()`.

---

## Phase 5 — Mock Hoàn chỉnh & Kiểm thử E2E Web Preview

- [x] **T5.1 (`src/services/ocrMock.ts`):** Mock freeze-frame `<canvas>`, `ocr-progress` theo dải + hủy theo `runId`, 5 kịch bản (`normal`, `ltsc`, `empty`, `slow`, `error`), mock `PinStore`.
- [x] **T5.2 (Build Frontend):** `npm run build` (`tsc --noEmit && vite build`) đạt `0` lỗi (`65 modules`, `AnnotationCanvas` chunk riêng `5.81 kB`).
- [x] **T5.3 (E2E Headless Firefox trên `vite preview`):** `e2e_ocr_snip.py` đạt **10/10 ca (`0` lỗi JS console)**.

---

## Phase 6 — Rà soát Chéo Windows/Linux, Compliance & Checkpoint

- [x] **T6.1 (Kiểm tra Rust & CI):** `ocr_harness` (`cargo test --offline --lib`: `8/8 PASS`) + `cargo check --target x86_64-pc-windows-gnu --offline` (`0` lỗi, `0` cảnh báo). *Lưu ý:* `cargo check` toàn dự án cần gói hệ thống `libwebkit2gtk-4.1-dev` / `glib-2.0` và chạy đầy đủ qua GitHub Actions `windows-latest` + `ubuntu-22.04`.
- [x] **T6.2 (Rà soát `git diff` theo `AGENTS.md` Bước 5):** `0` `.unwrap()`/`.expect()` production trong `ocr.rs`/`pin.rs`, mọi WinAPI nằm trong `#[cfg(target_os = "windows")]`, mọi `listen()` có `unlisten()`, `Cargo.toml`/`tauri.conf.json`/`capabilities/default.json` nguyên vẹn `0` thay đổi, chữ ký API Tauri v2 (`shadow`, `Image::new_owned`, `write_image`, `emit_to`, `ipc::Response::new`) đối chiếu trực tiếp với cache `tauri-2.13.1`.
- [x] **T6.3 (Checkpoint & `SESSION_LOG.md`):** Tạo commit checkpoint trên `feat/002-ocr-snip` và hoàn tất `SESSION_LOG.md` (`DONE` kèm hash checkpoint & lệnh rollback). **Không tự push/merge hay tạo tag.**
