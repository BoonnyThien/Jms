# Danh sách Công việc — `003-perf-polish` (Hiệu năng & Độ bền)

> **Trạng thái:** `DONE` (hoàn tất Đợt 1 & Đợt 2 trên nhánh `feat/003-perf-polish`, chưa push/merge)  
> **Kế hoạch liên kết:** [plan.md](./plan.md)  
> **Quy tắc kiểm thử:** Đợt 1 trước → Đợt 2 sau, mỗi task verify độc lập bằng `cargo test --offline --lib`, `cargo clippy --offline -- -D warnings`, và/hoặc `npm run build` (**không chạy E2E full tiến trình**).

---

## Đợt 1 — Độ bền Backend, Sửa lỗi Tiềm ẩn & Worker OCR (Rust Core) — Checkpoint `076c2c6`

- [x] **T1.0 (Khởi tạo nhánh & Log):** Tạo nhánh `feat/003-perf-polish` từ `main` (`6bd5f41` / `v3.2.0`), ghi `IN_PROGRESS` vào `SESSION_LOG.md`.
- [x] **T1.1 (Sửa `parse_ppm_p6` & chụp/pipe Linux trong `src-tauri/src/ocr.rs`):** `checked_add`, chặn `0`/OOM (`MAX_PPM_DIM = 16_384`, `MAX_PPM_PIXELS = 64M`), comment/CRLF an toàn sau `maxval`, thêm `magick import`, sửa `scrot` `-o` PNG→PPM, writer thread chống deadlock pipe `tesseract`, +2 unit test (`10/10` `ocr::tests` PASS).
- [x] **T1.2 (Ghi JSON atomic & backup trong `src-tauri/src/storage.rs`):** `write_json_atomic` (`tmp` + `sync_all` + `.bak` + `rename` + retry Windows `5`/`32` + `TempFileGuard`), `read_json_with_backup`, `STORAGE_LOCK`, JSON compact cho danh sách lớn, +2 unit test (`4/4` `storage::tests` PASS).
- [x] **T1.3 (Tối ưu & xoay vòng log trong `src-tauri/src/logger.rs`):** Cache `logs_dir` & giữ `File` handle tái sử dụng, `format_utc_timestamp_ms`, xoay vòng `5 MiB` (`jms.log` → `jms.log.1`), +2 unit test (`2/2` `logger::tests` PASS).
- [x] **T1.4 (Chuẩn hóa thông số trễ & tối ưu `src-tauri/src/input.rs` + `src-tauri/src/lib.rs`):** `pub mod timing` (bảo toàn sàn `CTRL_HOLD_MS = 35`, `V_HOLD_MS = 35`, `CLIPBOARD_SETTLE_MS = 100`), poll `GetForegroundWindow()` `8ms/80ms`, Linux `split_type_chunks` gom batch `xdotool type`, +2 unit test (`3/3` `input::tests` PASS).
- [x] **T1.5 (Vòng đời warm worker `Windows.Media.Ocr` & `to_high_contrast_bgra` Rust thuần):** Cache đường dẫn script `OnceLock`, `to_high_contrast_bgra` Rust thuần (không clone thừa), warm worker TTL `60s` (`is_worker_expired`) + stderr drain + kill/respawn khi hủy/lỗi + shutdown trên `RunEvent::Exit`, +2 unit test (`ocr_harness --target x86_64-pc-windows-gnu --offline` `0` lỗi / `0` cảnh báo).
- [x] **T1.6 (Checkpoint Đợt 1):** Đã commit `076c2c6` (`23/23` unit test PASS, `clippy -D warnings` sạch).

---

## Đợt 2 — Zero-Copy Binary IPC, Kéo thả 60fps, Giảm CSS Blur & Release Profile

- [x] **T2.1 (Loại bỏ `Array.from(rgba)` & Base64 `imageDataUrl` trên IPC Desktop):** `PinStore` lưu `image_png: Option<Vec<u8>>`, `decode_raw_rgba_payload` / `decode_create_pin_payload`, `copy_image_bytes` & `create_pin` nhận raw binary `tauri::ipc::Request<'_>`, `get_pin_image_bytes` trả `tauri::ipc::Response`, `canvas.toBlob` + `ObjectURL` (kèm `revokeObjectURL`), gom helper `imageUrlToRgba`, bỏ copy thừa `beginOcrSnapshot`, +3 unit test (`3/3` `pin::tests` PASS).
- [x] **T2.2 (Debounce lưu đĩa & Adaptive hit-test polling trong `src/App.tsx`):** Debounce `saveMacroHistory` (`250ms`) & `saveCodeQueueState` (`150ms`) + flush khi `beforeunload` / trước `handleExecute`; adaptive polling `35ms` active / `110ms` idle / `250ms` hidden; tái sử dụng `imageUrlToRgba`.
- [x] **T2.3 (Kéo thả mượt bằng cache rects + `rAF` + GPU `translate3d`):** `useFloatingSnap.ts` (cache `self`/`peerRefs` lúc `pointerdown`, `rAF`, `translate3d` `0` React re-render giữa lúc kéo, chỉ emit `snapGuides` khi đổi), `useDraggable.ts` (`rAF` + `setPointerCapture`), `SelectionBox.tsx` (cache `vw`/`vh` + `rAF`).
- [x] **T2.4 (Tối ưu GPU CSS blur trong `src/index.css`):** Bỏ blur lồng nhau ở `.ctrl-btn`, giảm `.glass-card` `22px -> 10px`, `.recording-hint` `12px -> 8px`, `will-change: transform` + tạm bỏ blur ở `.glass-card--dragging`, thêm `@media (prefers-reduced-motion: reduce)`.
- [x] **T2.5 (Cấu hình `[profile.release]` trong `src-tauri/Cargo.toml`):** `opt-level = 3`, `lto = "thin"`, `codegen-units = 1`, `strip = "symbols"`; **giữ `crate-type = ["rlib"]` và không bật `panic = "abort"`**.
- [x] **T2.6 (Rà soát cuối & Checkpoint Đợt 2):** `cargo check --offline` (`0` lỗi), `cargo clippy --offline -- -D warnings` (`0` lỗi / `0` cảnh báo), `cargo test --offline --lib` (**`26/26 PASS`**), `ocr_harness` Windows GNU (`0` lỗi / `0` cảnh báo), `npm run build` (`0` lỗi, `65 modules`, chunk lazy `5.81 kB`), `0` `Array.from(rgba)`, `0` production `.unwrap()`/`.expect()`, `tauri.conf.json` & `capabilities/*` nguyên vẹn.
