# Kế hoạch Tối ưu Hiệu năng & Độ bền — `003-perf-polish`

> **Trạng thái:** `DRAFT — CHỜ DUYỆT` (chưa chỉnh sửa bất kỳ tệp mã nguồn nào, không chạy E2E full tiến trình)  
> **Ngày lập:** `2026-12-20`  
> **Mốc Git hiện tại:** `main` / tag **`v3.2.0`** = `6bd5f41`  
> **Tài liệu đã đọc:** `AGENTS.md`, `SESSION_LOG.md` (bản `v3.2.0`), `specs/003-perf-polish/spec.md` (**hiện đang trống `0` byte — phạm vi chia 2 đợt được thiết kế bám sát mã nguồn thực tế và danh sách mục trong yêu cầu của bạn; hãy xác nhận trước khi triển khai**).

---

## 1. Hiện trạng Mã nguồn Thực tế & Thiết kế Sửa đổi Từng điểm

### 1.1 Parser PPM & lệnh chụp Linux (`src-tauri/src/ocr.rs`)

**Hiện trạng:**
- `parse_ppm_p6` (`src-tauri/src/ocr.rs:1270-1339`):
  - Dùng `bytes.get(i..i + rgb_len)` ở dòng `1323` — thiếu `checked_add`, có thể tràn `usize` nếu header hỏng.
  - Chưa chặn `width == 0 || height == 0` hoặc giới hạn kích thước trần trước `Vec::with_capacity(...)` (nguy cơ cấp phát OOM khi dữ liệu lỗi).
  - Sau `maxval` chỉ bỏ đúng 1 byte whitespace (`if bytes[i].is_ascii_whitespace() { i += 1; }`): nếu công cụ phát `# comment` trước pixel hoặc `\r\n`, kênh màu B/G/R sẽ bị lệch 1+ byte.
- `non_win_impl::capture_region_bgra` (`src-tauri/src/ocr.rs:2196-2249`):
  - Nhánh `scrot` tạo tệp tạm `.ppm` rồi đọc bằng `parse_ppm_p6`: một số bản `scrot` bỏ qua đuôi `.ppm` hoặc xuất PNG khiến `parse_ppm_p6` thất bại; thiếu cờ `-o` ghi đè.
  - Nhánh ImageMagick chỉ gọi `import` (chưa hỗ trợ `magick import` của ImageMagick v7).
  - Chưa log `stderr` khi lệnh chụp thất bại.
- `non_win_impl::run_tesseract_strips` (`src-tauri/src/ocr.rs:2317-2331`):
  - Gọi `stdin.write_all(&ppm_bytes)` đồng bộ trên luồng chính trước `wait_with_output()`. Với dải ảnh lớn hoặc khi `tesseract` xả nhiều `stderr`, buffer pipe (~64 KB trên Linux) có thể đầy gây deadlock.

**Thiết kế sửa:**
- `parse_ppm_p6`: chặn `width == 0 || height == 0` và giới hạn an toàn `MAX_PPM_DIM = 16_384` / `MAX_PPM_PIXELS = 64_000_000`; dùng `i.checked_add(rgb_len)`; bỏ comment `# ...` nếu đứng ngay sau `maxval`, xử lý `\r\n` an toàn chỉ khi độ dài phần còn lại khớp `rgb_len` (không bao giờ ăn nhầm byte pixel `0x0A`).
- `capture_region_bgra`: ưu tiên `grim -t ppm -` → `magick import ... ppm:-` → `import ... ppm:-`; nhánh `scrot` lưu `-o` tệp tạm `.png` và convert qua `magick`/`convert` → `ppm:-` (nếu không có converter, kiểm tra magic `P6` hoặc báo lỗi hướng dẫn rõ thay vì đọc sai định dạng).
- `run_tesseract_strips`: tách việc ghi `ppm_bytes` sang luồng phụ ngắn hạn (`std::thread::spawn`) trước khi gọi `wait_with_output()` để loại bỏ hoàn toàn nguy cơ deadlock pipe.

### 1.2 Vòng đời worker `Windows.Media.Ocr` (`src-tauri/src/ocr.rs`)

**Hiện trạng (`src-tauri/src/ocr.rs:2002-2177`):**
- `spawn_and_run_worker` khởi chạy mới **`powershell.exe`** cho **mỗi lượt OCR** (~300–600 ms độ trễ cold-start mỗi lần cắt hoặc đổi ngôn ngữ), gửi `END0`, chờ thoát rồi hủy tiến trình.
- `ensure_worker_script_file` đọc lại tệp `.ps1` từ đĩa (`fs::read`) mỗi lần gọi OCR.
- `To-HighContrastBgra` chạy bằng vòng lặp vô hướng trong PowerShell 5.1 (chậm hơn Rust thuần hàng chục lần trên dải ảnh lớn).
- `stderr` của worker đặt `Stdio::piped()` nhưng **chưa có luồng drain** — nếu PowerShell xuất cảnh báo dài có thể gây nghẽn pipe và mất thông tin lỗi thực tế.

**Thiết kế sửa:**
- **Worker ấm tái sử dụng (Warm Single Worker) với TTL rảnh (`60s`):**
  - Lưu `WarmWinWorker { child_slot, stdin, reader, available_languages, max_image_dimension, last_used }` trong `OcrRunRegistry` (hoặc `OcrWorkerHost`).
  - Lần OCR kế tiếp trong vòng `60s` tái sử dụng ngay phiên PowerShell/WinRT đã nạp (`available_languages`, `max_image_dimension`), bỏ qua cold-start.
  - Tự động **kill & dọn** khi: quá hạn rảnh `is_worker_expired(last_used, now, ttl)` (kiểm tra lười trước khi dùng + hook `RunEvent::Exit` / `Drop`), khi người dùng bấm **`cancel_ocr_run(runId)`**, hoặc khi broken pipe / EOF / lỗi giao thức (lần sau tự spawn mới sạch).
- **Cache đường dẫn script bằng `OnceLock<PathBuf>`** để không `fs::read` lặp lại mỗi lần cắt.
- **Luồng drain `stderr` vòng đệm nhỏ** (giữ vài dòng cuối phục vụ log lỗi, không treo pipe).
- **Chuyển `to_high_contrast_bgra(src, invert)` về Rust thuần** (giữ PowerShell làm cầu nối WinRT mỏng nhất có thể); worker chỉ chạy lại nếu `score < 4` bằng buffer Rust gửi hoặc cờ nhị phân gọn.

### 1.3 Ghi JSON trong `src-tauri/src/storage.rs`

**Hiện trạng (`src-tauri/src/storage.rs:212-237`, `266-280`):**
- `save_json()` gọi thẳng `std::fs::write(&path, content)` đè trực tiếp lên `settings.json`, `layout.json`, `code_queue.json`, `macro_history.json` — mất điện/kill tiến trình/AV khóa tệp giữa chừng sẽ làm hỏng hoặc rỗng tệp JSON.
- Không có mutex tuần tự hóa ghi tệp khi nhiều lệnh IPC tới gần nhau.
- `load_layout` lặp lại logic đọc JSON thay vì dùng helper chung; khi tệp chính hỏng chưa có bản dự phòng `.bak`.

**Thiết kế sửa:**
- Tách cặp helper thuần theo đường dẫn `&Path` (test được trực tiếp bằng `cargo test --offline --lib` không cần `AppHandle`):
  - `write_json_atomic<T: Serialize>(path: &Path, value: &T, pretty: bool) -> Result<(), String>`: ghi vào `<name>.tmp.<pid>.<seq>`, gọi `file.sync_all()`, sao lưu `<name>.bak` nếu tệp đích hiện có hợp lệ, rồi `std::fs::rename(&tmp, path)` (trên Windows thử lại 2–3 lần khi gặp lỗi khóa tạm `os_err 5/32`, luôn có `TempFileGuard` xóa `.tmp` khi lỗi).
  - `read_json_with_backup<T: DeserializeOwned>(path: &Path) -> Result<Option<T>, String>`: đọc tệp chính; nếu parse lỗi thì thử fallback `<name>.bak` (trả flag `recovered_from_backup` để caller ghi log `WARN` vào `jms.log`).
- Bọc ghi trong `STORAGE_LOCK: OnceLock<Mutex<()>>`.
- `save_settings` & `save_layout` dùng `pretty = true` (dễ đọc); `save_code_queue` & `save_macro_history` có thể giữ `pretty = true` hoặc chuyển compact tùy kích thước (chọn `pretty = false` khi `items.len() > 20` để giảm kích thước & thời gian serialize).
- Phía Frontend (`src/App.tsx`): debounce `saveMacroHistory` (`250ms`) và `saveCodeQueueState` (`150ms`), flush ngay khi `beforeunload` hoặc trước khi bắt đầu phát macro.

### 1.4 Logger trong `src-tauri/src/logger.rs`

**Hiện trạng (`src-tauri/src/logger.rs:1-67`):**
- `append_log` gọi `log_file_path(app)` mỗi dòng → lặp syscall `create_dir_all(&logs_dir)` mỗi lần log.
- Mở và đóng tệp `jms.log` mỗi lần ghi.
- **Chưa xoay vòng kích thước (log rotation)** — `jms.log` phình vô hạn theo thời gian.
- Timestamp chỉ có độ phân giải giây (`format_utc_timestamp`), thiếu mili-giây để đo độ trễ `input.rs` & OCR.

**Thiết kế sửa:**
- Cache đường dẫn `jms.log` (`OnceLock<PathBuf>` hoặc struct `LoggerState` giữ `File` handle + `written_bytes: u64`) sau lần khởi tạo đầu tiên (nếu ghi lỗi do thư mục bị xóa ngoài ý muốn thì tự tạo lại 1 lần).
- Timestamp UTC có mili-giây: `format_utc_timestamp_ms(epoch_ms)` (`YYYY-MM-DDTHH:MM:SS.mmmZ`).
- Xoay vòng dung lượng: `MAX_LOG_BYTES = 5 * 1024 * 1024` (5 MiB) → đóng handle, `rename(jms.log, jms.log.1)`, mở `jms.log` mới (tối đa 2 tệp / 10 MiB). Kiểm tra theo bộ đếm `written_bytes` để không gọi `metadata()` mỗi dòng.
- Tách hàm thuần `append_line_with_rotation(log_dir: &Path, state: &mut LogFileState, line: &str, max_bytes: u64)` để unit test trực tiếp.

### 1.5 Thông số trễ trong `src-tauri/src/input.rs` (và nơi gọi trong `lib.rs`)

**Hiện trạng thực tế:**

| Vị trí | Giá trị hiện tại | Nhận xét |
| --- | --- | --- |
| `input.rs:342` (`restore_external_foreground_window`) | `sleep(80ms)` cứng | Không thể ngắt, luôn chờ đủ `80ms` dù cửa sổ đích đã active sau `5ms` |
| `input.rs:435-457` (Win) / `756-777` (Linux) `send_paste_ctrl_v_safe` | `10ms` + `Ctrl 40ms` + `V 40ms` + `15ms` = `105ms` | Số cứng rải rác; *lưu ý `SKILL.md` yêu cầu giữ hold `30–50ms` để ổn định trên J&T JMS PC* |
| `input.rs:465-531` (Win) `type_text_interruptible` | `12ms` giữ phím + `12ms` nghỉ giữa ký tự (~`288ms`/mã 12 số) | Có thể giảm nhẹ an toàn nhưng vẫn giữ ngắt từng ký tự |
| `input.rs:783-806` (Linux) `type_text_interruptible` | Gọi `xdotool type` **1 tiến trình riêng cho MỖI ký tự** + `10ms` nghỉ | Spawn 12 lần `xdotool` cho 1 mã 12 số! |
| `input.rs:612-646` `send_key_combo` | `10ms` + `25ms` + `hold_ms.clamp(25, 120)` + `15ms` | Chưa gom hằng số |
| `input.rs:416` (Win) / `737` (Linux) double-click | `50ms` | Chưa gom hằng số |
| `lib.rs:462-464` (`record_click`) | `30ms` + `50ms` | Nằm rời ở `lib.rs` |
| `lib.rs:569, 574` (`paste_next_from_queue`) | `100ms` clipboard settle + `40ms` trước `after_key` | Nằm rời ở `lib.rs` |

**Thiết kế sửa:**
- Gom toàn bộ hằng số vào `pub mod timing` trong `src-tauri/src/input.rs` (**giữ nguyên ngưỡng an toàn `SKILL.md`**: `CLIPBOARD_SETTLE_MS = 100`, `CTRL_HOLD_MS = 35`, `V_HOLD_MS = 35`, `PRE_KEY_RELEASE_MS = 10`, `POST_COMBO_RELEASE_MS = 12`, `AFTER_PASTE_KEY_DELAY_MS = 35`, `DOUBLE_CLICK_GAP_MS = 50`, `TYPE_CHAR_HOLD_MS = 10`, `TYPE_CHAR_GAP_MS = 10`, `RESTORE_FG_POLL_MS = 8`, `RESTORE_FG_MAX_MS = 80`) — giảm ~15–20 ms không cần thiết nhưng **không cắt dưới sàn `30ms`** cho `Ctrl+V` trên J&T JMS PC.
- `restore_external_foreground_window`: thay `sleep(80ms)` cứng bằng vòng poll `8ms` tối đa `80ms`, thoát ngay khi `GetForegroundWindow() == search.found`.
- Linux `type_text_interruptible`: gom các chuỗi ký tự thường liên tiếp (tối đa 12–16 ký tự/chunk) bằng hàm thuần `split_type_chunks(text)` thành 1 lệnh `xdotool type --clearmodifiers --delay 10 -- <chunk>`, vẫn tách riêng `\n` / `\t` và kiểm tra hủy giữa từng chunk!
- `lib.rs` dùng lại `input::timing::*` thay cho số literal `100`, `40`, `30`, `50`.

### 1.6 Các điểm còn dùng Base64 / JSON Array IPC (đã grep toàn bộ `src/` và `src-tauri/src/`)

| Điểm hiện tại | Vấn đề | Giải pháp |
| --- | --- | --- |
| `src/services/tauriApi.ts:885` (`copyImageBytes`: `rgba: Array.from(rgba)`) | **Nặng nhất:** biến `Uint8Array` `2.4 MB` thành mảng số JSON `2.4M` phần tử (~9–11 MB chuỗi JSON) | Đóng gói nhị phân `[width u32 LE][height u32 LE][rgba bytes]` gửi dạng raw binary `Uint8Array` tới command `copy_image_bytes` nhận `tauri::ipc::Request<'_>` (`InvokeBody::Raw`) — **0% Base64, 0% JSON array** |
| `src/utils/snipComposite.ts:188`, `TextSnipOverlay.tsx:144,539`, `tauriApi.ts:931`, `lib.rs:824`, `pin.rs:15` (`canvas.toDataURL('image/png')` → `imageDataUrl`) | Phình ~33% Base64 + copy chuỗi JSON cả chiều gửi lên Rust (`create_pin`) lẫn chiều đọc về cửa sổ Pin (`get_pin_item`) | Lưu `image_png: Option<Vec<u8>>` trong `PinStore`; gửi bytes PNG thô qua command `set_pin_image_bytes` (raw binary) sau khi tạo Pin metadata nhẹ, và trả về `PinWindowView` qua `get_pin_image_bytes(id) -> tauri::ipc::Response` → `Blob` + `URL.createObjectURL` (có `revokeObjectURL` khi unmount). Giữ `imageDataUrl?: string | null` **chỉ** cho Web Preview mock! |
| `src/components/snip/PinWindowView.tsx:17` & `src/App.tsx:1632` | Trùng lặp helper decode ảnh → RGBA ở 2 nơi | Gom về 1 helper `imageUrlToRgba(url)` trong `src/utils/snipComposite.ts` |
| `src/services/tauriApi.ts:804` (`beginOcrSnapshot`) | Luôn cấp phát `safeCopy` dù `bytes.buffer` đã là `ArrayBuffer` chuẩn | Chỉ copy khi không phải `ArrayBuffer` đúng độ dài (`bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength`) |
| `src-tauri/src/lib.rs:752` (`get_ocr_snapshot_bytes`) | **Đã dùng binary `tauri::ipc::Response::new(bmp)`** | Giữ nguyên |
| `src/services/ocrMock.ts:148` (`canvas.toDataURL`) | Chỉ dùng trong Web Preview mock | Tùy chọn giữ nguyên hoặc đổi sang `toBlob` + `URL.createObjectURL` (không ảnh hưởng Desktop) |

### 1.7 Kéo thả hiện tại (`useFloatingSnap.ts`, `useDraggable.ts`, `SelectionBox.tsx`)

**Hiện trạng:**
- `src/hooks/useFloatingSnap.ts:125-145`:
  - Gọi `setPos` (re-render cả `MacroPanel` / `FloatingCodeList` / `FloatingControls`) và `onSnapGuidesChange` trên **mỗi `pointermove`** (120–240 Hz).
  - Gọi `getBoundingClientRect()` trên `selfRef` và **mọi `peerRefs`** mỗi `pointermove` (layout thrashing).
- `src/hooks/useDraggable.ts:28-43`:
  - Gọi `setPos` mỗi `pointermove`, không gộp theo frame (`requestAnimationFrame`), không `setPointerCapture`.
- `src/components/snip/SelectionBox.tsx:68-123`:
  - Gọi `onChangeRect` (re-render `SpotlightMask` SVG `<mask>` + 8 handles + toolbar) trên mỗi `pointermove`, không gộp theo `rAF`.
- `src/App.tsx:443`:
  - Polling hit-test `getCursorViewportPos()` cố định mỗi **`35ms`** kể cả khi `document.hidden` hoặc app đang rảnh.

**Thiết kế sửa:**
- `useFloatingSnap.ts`:
  - Cache kích thước bản thân + `DOMRect[]` của các `peerRefs` **1 lần lúc `startDrag`**.
  - Gom `pointermove` qua `requestAnimationFrame` (`rafIdRef`, hủy trong `finishDrag` & cleanup).
  - Trong khi kéo, ghi trực tiếp `selfRef.current.style.transform = translate3d(dx, dy, 0)` (**`0` React re-render trong suốt lúc kéo panel!**), chốt lại `setPos(final)` + `onPositionChange` + xóa `transform` khi `pointerup`.
  - Chỉ gọi `onSnapGuidesChange` khi tọa độ đường guide thực sự thay đổi.
- `useDraggable.ts`: gom `pointermove` qua `rAF` + `setPointerCapture` an toàn.
- `SelectionBox.tsx`: cache `vw`/`vh` khi `startDrag`, gom `pointermove` qua `rAF` (hủy khi `pointerup`/`unmount`).
- `src/App.tsx`: adaptive hit-test polling — `35ms` khi đang tương tác/hover/drag, `110ms` khi `ghostMode`/rảnh ngoài widget, tạm dừng khi `document.hidden`.

### 1.8 CSS Blur trong `src/index.css`

**Hiện trạng (tất cả vị trí tìm thấy bằng `grep`):**
- `src/index.css:51` (`.recording-hint`): `backdrop-filter: blur(12px);`
- `src/index.css:100-101` (`.glass-card`): `backdrop-filter: blur(22px) saturate(160%);` + `-webkit-backdrop-filter: blur(22px) saturate(160%);`
- `src/index.css:241` (`.ctrl-btn`): **`backdrop-filter: blur(8px);`** (blur **lồng nhau** trên từng nút nằm trong card đã blur — rất tốn GPU compositing trên WebKitGTK / WebView2!)
- `src/index.css:252` (`.ctrl-btn:hover`): `filter: brightness(1.08);`

**Thiết kế sửa:**
- **Gỡ `backdrop-filter: blur(8px)` khỏi `.ctrl-btn`** (bỏ hoàn toàn lớp blur lồng nhau thừa).
- Giảm `.glass-card` từ `blur(22px) saturate(160%)` xuống `blur(10px) saturate(125%)` (vẫn giữ nền tối tương phản `rgba(12, 14, 24, 0.96)`), `.recording-hint` từ `blur(12px)` xuống `blur(8px)`.
- Trong `.glass-card--dragging`: dùng `will-change: transform;` (chỉ bật khi đang kéo, tránh ngốn VRAM tĩnh) và tạm đặt `backdrop-filter: none;` khi kéo để giữ khóa 60 fps trên GPU tích hợp. Lưu ý không đặt `transform: scale(1.012)` trùng vào inline `translate3d(...)` lúc kéo trong `useFloatingSnap.ts`.
- Thêm `@media (prefers-reduced-motion: reduce)` tắt hiệu ứng nảy/pulse không cần thiết.

### 1.9 Cấu hình `src-tauri/Cargo.toml`

**Hiện trạng (`src-tauri/Cargo.toml:1-28`):**
- `version = "3.2.0"`
- `[lib] crate-type = ["rlib"]` (**giữ nguyên tuyệt đối** để không tái lỗi `export ordinal too large` trên `x86_64-pc-windows-gnu`).
- Chưa có `[profile.release]`.

**Thiết kế sửa:**
- **KHÔNG** thêm crate mới. **Giữ nguyên `crate-type = ["rlib"]`**. **KHÔNG bật `panic = "abort"`** (phải giữ unwind mặc định để bảo toàn RAII `WinModifierGuard`, `OcrRunGuard` và xử lý lỗi trong Tauri callbacks!).
- Thêm `[profile.release]`:
  ```toml
  [profile.release]
  opt-level = 3
  lto = "thin"
  codegen-units = 1
  strip = "symbols"
  ```

---

## 2. Danh sách Chính xác các Tệp Sẽ Chỉnh sửa

> **Không tạo mới tệp cấu hình/quyền, không sửa `tauri.conf.json`, `capabilities/default.json`, `capabilities/pin.json`.**

### Đợt 1 — Backend Rust (Độ bền, sửa lỗi & worker OCR)
1. `src-tauri/src/ocr.rs` — sửa `parse_ppm_p6`, `scrot`/ImageMagick v7 + writer-thread Linux, chuyển `to_high_contrast_bgra` về Rust thuần, cache đường dẫn script `OnceLock`, vòng đời warm worker `Windows.Media.Ocr` + drain `stderr` + unit tests.
2. `src-tauri/src/storage.rs` — `write_json_atomic` (`tmp` + `sync_all` + `.bak` + `rename` + retry Windows), `read_json_with_backup`, `STORAGE_LOCK`, compact JSON tùy chọn cho mảng lớn + unit tests.
3. `src-tauri/src/logger.rs` — cache path & reused `File` handle, timestamp UTC mili-giây, rotation `5 MiB` giữ `jms.log.1` + unit tests.
4. `src-tauri/src/input.rs` — `pub mod timing` (bảo toàn sàn an toàn `30–50ms`), poll `GetForegroundWindow()` thay `sleep(80ms)` cứng, gom batch `xdotool type` Linux (`split_type_chunks`) + unit tests.
5. `src-tauri/src/lib.rs` — dùng lại `input::timing::*` trong `record_click` / `paste_next_from_queue`, shutdown cleanup warm OCR worker qua `RunEvent::Exit` (và dọn log warning nếu `load_*` phải phục hồi từ `.bak`).

### Đợt 2 — Zero-Copy Binary IPC, Drag 60fps, CSS Blur & Release Profile
6. `src-tauri/src/pin.rs` — lưu `image_png: Option<Vec<u8>>` binary trong `PinStore`, helper `decode_raw_rgba_payload` (`[w u32 LE][h u32 LE][rgba]`) + unit tests.
7. `src-tauri/src/lib.rs` — cập nhật `copy_image_bytes` nhận `tauri::ipc::Request<'_>` raw binary, thêm `set_pin_image_bytes` / `get_pin_image_bytes -> tauri::ipc::Response`, bỏ bắt buộc `image_data_url` Base64 trên Desktop.
8. `src/types/macro.ts` — thêm `hasImage?: boolean` trên `PinItem` (giữ `imageDataUrl?: string | null` cho Web Preview).
9. `src/utils/snipComposite.ts` — thêm `pngBlob` output trong `compositeAnnotatedCrop` và helper dùng chung `imageUrlToRgba(url)`.
10. `src/services/tauriApi.ts` — đóng gói raw binary cho `copyImageBytes` (bỏ `Array.from(rgba)`), `setPinImageBytes` / `getPinImageUrl` (`Blob` + `revoke`), tối ưu `beginOcrSnapshot` bỏ copy thừa.
11. `src/components/TextSnipOverlay.tsx` — truyền `pngBytes` (không Base64) khi Pin từ Desktop.
12. `src/components/snip/PinWindowView.tsx` & `src/components/snip/PinnedCard.tsx` — nạp ảnh Pin qua `Blob` ObjectURL + `revokeObjectURL` khi unmount; tái sử dụng `imageUrlToRgba`.
13. `src/hooks/useFloatingSnap.ts`, `src/hooks/useDraggable.ts`, `src/components/snip/SelectionBox.tsx` — cache rects khi `pointerdown`, gộp `pointermove` qua `rAF`, GPU `translate3d` trong khi kéo (`0` React re-render giữa drag ở `useFloatingSnap.ts`), chỉ emit `snapGuides` khi đổi giá trị.
14. `src/App.tsx` — adaptive hover hit-test polling (`35ms` ↔ `110ms`, pause khi `document.hidden`), debounce `saveMacroHistory` (`250ms`) & `saveCodeQueueState` (`150ms`) + flush, tái sử dụng `imageUrlToRgba`.
15. `src/index.css` — bỏ blur lồng nhau ở `.ctrl-btn`, giảm blur `.glass-card` (`22px -> 10px`) & `.recording-hint` (`12px -> 8px`), `will-change` & tắt blur tạm trong `.glass-card--dragging`, `@media (prefers-reduced-motion: reduce)`.
16. `src-tauri/Cargo.toml` — thêm `[profile.release]` (`opt-level = 3`, `lto = "thin"`, `codegen-units = 1`, `strip = "symbols"`), **bảo toàn `crate-type = ["rlib"]` và KHÔNG bật `panic = "abort"`**.
17. `SESSION_LOG.md` — ghi nhận `IN_PROGRESS` → các mốc → `DONE` kèm hash checkpoint & lệnh rollback.

---

## 3. Danh sách Unit Test Mục tiêu Cần Bổ sung (`cargo test --offline --lib`)

1. **`ocr::tests`:**
   - `parse_ppm_p6_rejects_zero_dims_overflow_and_oom_cap`: từ chối `0×10`, `width*height*3` tràn số, kích thước quá trần.
   - `parse_ppm_p6_handles_header_comments_and_crlf_without_color_shift`: comment `#` trước pixel, `\r\n` sau `maxval` khi độ dài còn lại khớp `rgb_len`, và đảm bảo không ăn nhầm byte pixel đầu `0x0A`.
   - `to_high_contrast_bgra_stretches_and_inverts_dark_mode`: kiểm tra kích thước buffer, kéo giãn tương phản và đảo sáng tối.
   - `warm_worker_ttl_expiration`: kiểm tra `is_worker_expired(last_used, now, ttl)`.
2. **`storage::tests`:**
   - `write_json_atomic_roundtrip_and_no_leftover_tmp`: ghi/đọc thành công, không còn `.tmp.*` sót lại.
   - `read_json_recovers_from_backup_when_primary_corrupted`: tệp chính bị cắt cụt / sai JSON → tự phục hồi từ `.bak` và bật cờ `recovered_from_backup`.
3. **`logger::tests`:**
   - `format_utc_timestamp_ms_formats_epoch_and_millis`: epoch `0`, ngày xác định kèm `.005` / `.123` / `.999`.
   - `append_line_with_rotation_caps_file_size_and_sanitizes_newlines`: xoay sang `jms.log.1` khi vượt ngưỡng `max_bytes`, giữ tối đa 2 tệp, lọc `\r\n`.
4. **`input::tests`:**
   - `timing_constants_respect_safe_paste_floor`: `CTRL_HOLD_MS` & `V_HOLD_MS` nằm trong `[30, 50]`, `CLIPBOARD_SETTLE_MS >= 80`.
   - `split_type_chunks_preserves_newlines_tabs_and_chunk_limit`: tách chính xác `\n`, `\t`, mã 12 số và chuỗi dài cho Linux `xdotool type`.
5. **`pin::tests`:**
   - `decode_raw_rgba_payload_validates_header_and_length`: giải mã `[w u32 LE][h u32 LE][rgba]`, từ chối header ngắn, tràn `w*h*4`, sai độ dài byte.
   - `pin_store_stores_binary_png_and_enforces_cap`: lưu `image_png`, giới hạn 8 Pin, giải phóng sạch khi `remove`.

---

## 4. Điểm Cần Xác nhận Trước Khi Viết Code
1. Xác nhận phạm vi **Đợt 1 → Đợt 2** trên (đặc biệt vì `specs/003-perf-polish/spec.md` hiện trống `0` byte).
2. Xác nhận sửa `src-tauri/Cargo.toml` để thêm `[profile.release]` (`lto = "thin"`, `codegen-units = 1`, `strip = "symbols"`, **giữ `crate-type = ["rlib"]`**, **không bật `panic = "abort"`**).
3. Xác nhận giữ nguyên sàn an toàn `CTRL_HOLD_MS = 35` / `V_HOLD_MS = 35` / `CLIPBOARD_SETTLE_MS = 100` (bảo đảm tương thích dán mã trên J&T JMS PC).
4. Xác nhận tách nhánh `feat/003-perf-polish` từ `main` (`6bd5f41` / `v3.2.0`) và **không chạy bộ E2E full tiến trình** (chỉ verify từng task bằng `cargo test --offline --lib`, `cargo clippy --offline -- -D warnings`, và `npm run build`).
