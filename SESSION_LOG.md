# SESSION_LOG.md — Lịch sử Phiên Chat & Điểm Khôi phục (Rollback)

> Tệp này ghi lại từng mốc thay đổi theo mỗi phiên chat để có thể tra cứu nhanh và khôi phục về trạng thái trước đó bằng Git khi cần.

---

## Mốc gốc (`main`)
* **Commit:** `da38ee1` (`V2`)
* **Mô tả:** Mã nguồn Electron + Vue 3 ban đầu trên nhánh `main`.
* **Khôi phục toàn bộ về bản gốc:**
  ```bash
  git checkout main
  ```

---

## Phiên #1 — Chuyển đổi dự án sang Tauri v2 + React
* **Thời gian:** `2026-12-16 21:15 (+07:00)`
* **Nhánh:** `feat/tauri-v2-react`
* **Rollback To (Trước phiên):** `da38ee1`
* **Checkpoint (Sau phiên):** `c348877`
* **Tóm tắt thay đổi:**
  * Chuyển đổi toàn bộ cấu trúc từ Electron + Vue 3 sang Tauri v2 (Rust backend) + React + Vite + TypeScript + Tailwind CSS.
  * Tạo `src-tauri/` (`Cargo.toml`, `build.rs`, `tauri.conf.json`, `capabilities/default.json`, `src/main.rs`, `src/lib.rs`, `src/input.rs`, `icons/`).
  * Tạo giao diện React trong `src/` (`App.tsx`, `components/MacroPanel.tsx`, `services/tauriApi.ts`, `types/macro.ts`, `index.css`, `main.tsx`) và gỡ các tệp Electron/Vue cũ.
* **Kiểm tra:** `tsc --noEmit && vite build` đạt 0 lỗi; `rustc` kiểm tra độc lập `src-tauri/src/input.rs` đạt 0 lỗi; `cargo check` chưa hoàn tất do máy chưa cài gói `-dev` hệ thống (`libwebkit2gtk-4.1-dev`, `mingw-w64`).
* **Lệnh khôi phục về trạng thái trước Phiên #1:**
  ```bash
  git reset --hard da38ee1
  ```

---

## Phiên #2 — Thêm hệ thống Log khôi phục, Runtime Log & Chạy Web Test
* **Thời gian:** `2026-12-16 21:40 (+07:00)`
* **Nhánh:** `feat/tauri-v2-react`
* **Rollback To (Trước phiên):** `c348877`
* **Checkpoint (Sau phiên):** `fecd487`
* **Tóm tắt thay đổi:**
  * Thêm Quy tắc #6 vào `AGENTS.md` (bắt buộc lưu commit checkpoint + ghi `SESSION_LOG.md` sau mỗi phiên chat và ghi log runtime vào `app_data_dir()/logs`).
  * Tạo `SESSION_LOG.md` lưu lịch sử các phiên và lệnh khôi phục.
  * Tạo `src-tauri/src/logger.rs` và tích hợp vào `src-tauri/src/lib.rs` (command `get_log_file_path`, ghi log vào `app_data_dir()/logs/jms.log`).
  * Bổ sung chế độ `Web Preview` (`isTauri()`) trong `src/services/tauriApi.ts`, `src/App.tsx`, `src/components/MacroPanel.tsx`, `src/index.css` để kiểm thử đầy đủ trên trình duyệt web tại `http://localhost:1420`.
* **Kiểm tra:**
  * `npm --prefix Jms run build` (`tsc --noEmit && vite build`) đạt 0 lỗi.
  * Tự động mở Vite dev server (`http://localhost:1420`) và kiểm thử E2E bằng headless Firefox (`WebDriver BiDi`): xác minh render giao diện, nút `Ghi`, ghi 2 tọa độ `(650, 220)` & `(780, 360)`, chỉnh sửa delay, nút `Phát` và tiến trình phát, nút `Lưu`, nút `Xóa tất cả`, `0` lỗi console JS.
  * `cargo check` (Linux & Windows GNU target) vẫn chưa thể chạy xong do máy chưa cài gói hệ thống qua `sudo apt` (`libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `mingw-w64`).
* **Lệnh khôi phục về trạng thái trước Phiên #2:**
  ```bash
  git reset --hard c348877
  ```

---

## Phiên #3 — Nút nổi (FAB), Phím tắt tùy chỉnh & Mode Dán mã 12 số (List 1 ↔ List 2)
* **Thời gian:** `2026-12-16 23:45 (+07:00)`
* **Nhánh:** `feat/tauri-v2-react`
* **Rollback To (Trước phiên):** `fecd487`
* **Checkpoint (Sau phiên):** `cdd1089`
* **Tóm tắt thay đổi:**
  * Thêm plugin `tauri-plugin-global-shortcut` và `tauri-plugin-clipboard-manager` vào `package.json`, `src-tauri/Cargo.toml`, `src-tauri/capabilities/default.json` và `src-tauri/src/lib.rs`.
  * Mở rộng `src-tauri/src/input.rs` (`single_click`, `double_click`, `right_click`, `send_paste_shortcut` Ctrl+V cô lập Win32 `SendInput` / Linux X11 `xdotool`) và thêm `src-tauri/src/storage.rs` lưu `settings.json` và `code_queue.json` trong `app_data_dir()`.
  * Tạo thanh **Nút nổi (FAB)** `src/components/FloatingControls.tsx` (hỗ trợ kéo-thả, thu gọn nút tròn 46×46px, chuyển đổi 2 mode rõ ràng: `Click vị trí` và `Dán mã 12 số`).
  * Tạo **List nổi 12 số** `src/components/FloatingCodeList.tsx` + `src/utils/codeFormat.ts`: nhập/dán dãy số đủ 12 số tự xuống dòng ở List 1, tự copy+paste và chuyển sang List 2, khi chạy hết tự đẩy toàn bộ từ List 2 quay lại List 1.
  * Tạo **Cài phím tắt tùy chỉnh** `src/components/HotkeySettings.tsx` + `src/utils/hotkeys.ts` và cập nhật `src/components/MacroPanel.tsx`, `src/hooks/useDraggable.ts`, `src/App.tsx`, `src/services/tauriApi.ts`, `src/types/macro.ts`.
* **Kiểm tra:**
  * `npm --prefix Jms run build` (`tsc --noEmit && vite build`) đạt `0` lỗi (`43 modules`).
  * Kiểm thử E2E trên bản build production (`vite preview` + Headless Firefox WebDriver BiDi) đạt `8/8 PASS` (`0` lỗi console JS): FAB thu gọn/mở rộng, ghi & phát ở mode `Click vị trí`, gán phím tắt `F4` & khôi phục `F8`, chuyển mode `Dán mã`, tự ngắt 12 số/dòng từ chuỗi 36 số, chạy chu trình 3 mã (`List 1 -> paste -> List 2 -> đẩy về List 1`), Copy/Paste thủ công & ẩn/hiện panel từ FAB.
  * Rà soát `src-tauri/src/` không có `.unwrap()` / `.expect()`.
  * `cargo check` / `tauri build` trên Linux chưa thể hoàn tất do máy vẫn chưa cài gói `-dev` hệ thống (`libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `mingw-w64`).
* **Lệnh khôi phục về trạng thái trước Phiên #3:**
  ```bash
  git reset --hard fecd487
  ```

---

## Phiên #4 — Cấu hình Release CI/CD (Windows `.exe`/`.msi` & Linux `.AppImage`/`.deb`), Merge `main` & Tag `v3.0.0`
* **Thời gian:** `2026-12-17 00:02 (+07:00)`
* **Nhánh:** `feat/tauri-v2-react` $\rightarrow$ `main`
* **Rollback To (Trước phiên):** `cdd1089` (trên nhánh tính năng) / `da38ee1` (trên `main` trước khi merge)
* **Tóm tắt thay đổi:**
  * Tạo `.github/workflows/release.yml` dùng `tauri-apps/tauri-action@v1` để build song song 2 nền tảng: `windows-latest` (`--bundles nsis,msi` + binary `.exe`) và `ubuntu-22.04` (`--bundles deb,appimage`).
  * Đồng bộ phiên bản `3.0.0` tại `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`.
  * Hợp nhất nhánh `feat/tauri-v2-react` vào `main`, đẩy lên `origin/main` và phát hành tag `v3.0.0`.
* **Lệnh khôi phục `main` về bản cũ trước merge (nếu cần):**
  ```bash
  git checkout main && git reset --hard da38ee1
  ```

---

## Phiên #5 — Nâng cấp dán mã .exe, State Machine 3 trạng thái, Snapshot & Kéo thả tự do / Phím ấn (`DONE`)
* **Thời gian:** `2026-12-17 21:08 (+07:00)`
* **Nhánh:** `feat/paste-state-layout-keys`
* **Rollback To (Trước phiên):** `57b2bb1`
* **Checkpoint (Code):** `6d1a7c6`
* **Trạng thái hiện tại:** `DONE`
* **Tóm tắt thay đổi:**
  * Thiết lập `.rule` luôn lưu tiến trình log tại `/home/boonnyboon/Project/Tauri/.agents/rules/always-progress-log.md` và plugin toàn cục `~/.gemini/config/plugins/always-progress-log/` (`plugin.json`, `rules/AGENTS.md`); đóng gói kinh nghiệm & đặc tả thành `.skill` tại `/home/boonnyboon/Project/Tauri/.agents/skills/jms-desktop-automation/SKILL.md`.
  * **Nhóm 1 (Dán mã ổn định trên `.exe` & Admin/UIPI):** Bổ sung chế độ `"Ctrl+V (an toàn)"` (ghi clipboard -> chờ 100ms -> nhấn giữ Ctrl 40ms -> nhấn/nhả V 40ms -> nhả Ctrl + scan code `MapVirtualKeyW`) và `"Gõ trực tiếp"` (`type_text`) trong `src-tauri/src/input.rs`; thêm `src-tauri/src/platform.rs` kiểm tra `IsUserAnAdmin` & nút `"Chạy Admin"` (`ShellExecuteW("runas")`) cô lập trong `#[cfg(target_os = "windows")]`.
  * **Nhóm 2 (State Machine 3 trạng thái, Hủy tức thì & Khôi phục lô mã):** Tạo `src-tauri/src/playback.rs` (`Idle`/`Running`/`Paused`, `run_id` + `Condvar` đánh thức 0ms, `WorkerCleanupGuard` nhả toàn bộ modifier khi thoát/ngắt), Frontend dùng `AbortController`, mở khóa toàn bộ bảng bước/delay/List mã/nút khi `PAUSED`, giữ vùng nút nổi nhận chuột khi `RUNNING` để bấm Tạm dừng/Ngắt hẳn bất cứ lúc nào; thêm `initialBatch` snapshot và 3 thao tác `Lùi 1 mã`, `Đặt lại từ mã đã chọn`, `Reset toàn bộ lô` trong `FloatingCodeList.tsx` & `storage.rs`.
  * **Nhóm 3 (Kéo thả tự do, Snap dính cạnh & Lưu bố cục):** Tạo `src/hooks/useFloatingSnap.ts` (Pointer Events + clamp viewport + snap dính cạnh); nâng cấp `MacroPanel.tsx` (tay cầm kéo đổi thứ tự dòng, nhân bản/chèn nhanh/xóa, kéo khối lệnh từ palette thả vào vị trí bất kỳ); nâng cấp `FloatingControls.tsx` (kéo đổi thứ tự nút, ẩn/hiện nút, nút `Reset`, xoay ngang/dọc); lưu bố cục vào `app_data_dir()/layout.json`.
  * **Nhóm 4 (Phím ấn mặc định Enter, Chip tương tác & Chống lặp):** Thêm bước `key_press` (mặc định `Enter`), thiết lập nhanh `Sau khi dán: [ ↵ Enter ]` trên bước `Dán mã`, tạo `src/components/KeyComboChip.tsx` (bấm trực tiếp để bắt tổ hợp phím, `Esc` hủy, menu chọn nhanh); tạm gỡ hotkey `playPause` khi `RUNNING` và cảnh báo trùng phím trong `utils/hotkeys.ts`, `MacroPanel.tsx`, `HotkeySettings.tsx`, `App.tsx`.
* **Danh sách tệp tác động:**
  * Rust: `src-tauri/src/platform.rs` (mới), `src-tauri/src/playback.rs` (mới), `src-tauri/src/input.rs`, `src-tauri/src/storage.rs`, `src-tauri/src/lib.rs` (không thay đổi `Cargo.toml`, `tauri.conf.json`, `capabilities/default.json`).
  * Frontend: `src/hooks/useFloatingSnap.ts` (mới), `src/components/KeyComboChip.tsx` (mới), `src/types/macro.ts`, `src/utils/hotkeys.ts`, `src/hooks/useDraggable.ts`, `src/services/tauriApi.ts`, `src/components/HotkeySettings.tsx`, `src/components/FloatingCodeList.tsx`, `src/components/FloatingControls.tsx`, `src/components/MacroPanel.tsx`, `src/App.tsx`, `src/index.css`.
* **Kiểm tra:**
  * `npm --prefix /home/boonnyboon/Project/Tauri/Jms run build` (`tsc --noEmit && vite build`): đạt `0` lỗi (`46 modules`, `dist/assets/index-C8kMaLHd.js`).
  * Kiểm thử E2E bằng Headless Firefox WebDriver BiDi trên `vite preview`: đạt `7/7 PASS` (`0` lỗi JS console).
  * Rà soát `src-tauri/src/`: `0` `.unwrap()`/`.expect()` trong mã production.
  * `cargo check` (Linux & Windows GNU target) chưa hoàn tất trên máy hiện tại do thiếu `libwebkit2gtk-4.1-dev` hệ thống và thiếu crate cache offline `arboard v3.7.0` trong sandbox; cần xác nhận biên dịch đầy đủ qua GitHub Actions `windows-latest` / `ubuntu-22.04`.
* **Lệnh khôi phục về trạng thái trước Phiên #5:**
  ```bash
  git checkout main && git reset --hard 57b2bb1
  ```

---

## Phiên #6 — Merge `main` & Phát hành Tag `v3.1.0` (`DONE`)
* **Thời gian:** `2026-12-17 21:41 (+07:00)`
* **Nhánh:** `feat/paste-state-layout-keys` $\rightarrow$ `main`
* **Rollback To (Trước phiên):** `64b3b9c` (trên nhánh tính năng) / `57b2bb1` (trên `main`)
* **Trạng thái hiện tại:** `DONE`
* **Tóm tắt thay đổi:**
  * Nâng phiên bản lên `3.1.0` đồng bộ tại `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`.
  * Hợp nhất `feat/paste-state-layout-keys` vào `main`, tạo tag phát hành `v3.1.0` và đẩy lên `origin` để `.github/workflows/release.yml` tự động build & phát hành bản Windows (`.exe`/`.msi`) và Linux (`.AppImage`/`.deb`).
* **Kiểm tra:** `npm --prefix /home/boonnyboon/Project/Tauri/Jms run build` (`tsc --noEmit && vite build`) đạt `0` lỗi (`coordinate-auto-clicker@3.1.0`, `46 modules`).
* **Lệnh khôi phục `main` về bản cũ trước merge (nếu cần):**
  ```bash
  git checkout main && git reset --hard 57b2bb1
  ```

---

## Phiên #7 — Sửa biên dịch Windows, Cải tiến Dán mã JMS PC, Tab Lịch sử & Phát hành Tag `v3.1.1` (`DONE`)
* **Thời gian:** `2026-12-17 22:09 (+07:00)`
* **Nhánh:** `main`
* **Rollback To (Trước phiên):** `53956d4` (`v3.1.0`)
* **Checkpoint (Code):** `857d803`
* **Trạng thái hiện tại:** `DONE`
* **Tóm tắt thay đổi:**
  * Sửa lỗi biên dịch Windows `E0501` trong `src-tauri/src/input.rs` (`perform_click_cancellable`) và xử lý toàn bộ cảnh báo `cargo clippy -- -D warnings`.
  * Bổ sung `restore_external_foreground_window()` (tự trả focus về cửa sổ đích khi dán), báo lỗi UIPI rõ cho `SetCursorPos`, hỗ trợ click tọa độ `(x, y)` trước khi dán và đọc lại bước sau khi tạm dừng giữa delay trong `src-tauri/src/playback.rs` & `src-tauri/src/lib.rs`.
  * Thêm tính năng **🕘 Lịch sử** (`src/components/HistorySettings.tsx`, `src-tauri/src/storage.rs` lưu `macro_history.json`, tích hợp vào `MacroPanel.tsx`, `App.tsx`, `tauriApi.ts`, `macro.ts`): thêm mới tự lưu & nhảy sang `Bước Macro`, sửa tên inline, chọn nạp lại, xóa và tự động lưu khi chỉnh sửa bước.
  * Đồng bộ nâng phiên bản lên `3.1.1` tại `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json` và đẩy tag `v3.1.1` để `.github/workflows/release.yml` tự động build & phát hành bản Windows/Linux.
* **Kiểm tra:** `npm run build` (`47 modules`), `cargo clippy -- -D warnings`, `cargo test --lib` (`5/5 PASS`) và `cargo build` trên Windows đều đạt `0` lỗi.
* **Lệnh khôi phục về `v3.1.0` (nếu cần):**
  ```bash
  git checkout main && git reset --hard 53956d4
  ```

---

## Phiên #8 — Wheel ô số, Sửa tương phản màu, Độ nảy tương tác, Size tối giản & Ghost Mode (`DONE`)
* **Thời gian:** `2026-12-17 22:32 (+07:00)`
* **Nhánh:** `feat/wheel-ui-bounce-compact-ghost` $\rightarrow$ `main`
* **Rollback To (Trước phiên):** `463c63f` (`v3.1.1`)
* **Checkpoint (Code):** `206c5b2`
* **Trạng thái hiện tại:** `DONE`
* **Tóm tắt thay đổi:**
  * **Xác minh lỗi biên dịch `E0501`:** `origin/main` (`857d803` / `463c63f`) đã sửa `E0501` trong `src-tauri/src/input.rs` (tách `send_mouse_button`); đã fast-forward `main` lên `463c63f` trước khi nâng cấp tiếp.
  * **Lăn chuột ô số (`NumberWheelInput.tsx`):** Hỗ trợ lăn chuột trực tiếp trên các ô `X`, `Y` (`±1px`, `Shift ±10`, `Alt ±5`) và `Delay` (`±50ms`, `Shift ±250`, `Alt ±10`, `min=10`) với `{ passive: false }` để không cuộn nhầm bảng bước, kèm hiệu ứng nảy `.wheel-bump-up`/`.wheel-bump-down`.
  * **Sửa tương phản màu & độ nảy (`index.css`, các component UI):** Khắc phục nền `<select>`/`<option>` bị đè màu chữ bằng `color-scheme: dark` + nền tối `#141727` / `#121524`, tăng độ đục `.glass-card` (`0.95`) và `.glass-card--popover` (`0.98`), nâng tương phản chữ `slate-100..400`; thêm phản ứng nảy lò xo (`--spring-bounce`), nổi nhẹ khi di chuột/chạm/kéo trên nút, ô số, dòng bảng và thẻ panel.
  * **Kích cỡ tối giản (`uiSize: "minimal"`) & Ghost Mode (`ghostMode: true`):** Bổ sung nút đổi size tối giản (`396px`) và nút **👻 Xuyên chuột** (giữ `MacroPanel` + `FloatingCodeList` hiển thị nhưng click xuyên qua xuống app nền, luôn giữ `FloatingControls` và phím tắt `Ctrl+Shift+G` để tắt/bật lại), lưu bền vững trong `app_data_dir()/layout.json` (`storage.rs`).
  * **Phát hành `v3.1.2`:** Nâng phiên bản `3.1.2` tại `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`, merge `main` và gắn tag `v3.1.2`.
* **Kiểm tra:**
  * `npm --prefix /home/boonnyboon/Project/Tauri/Jms run build` (`tsc --noEmit && vite build`): đạt `0` lỗi (`coordinate-auto-clicker@3.1.2`, `48 modules`).
  * Headless Firefox BiDi E2E trên `vite preview`: `e2e_test.py` (`7/7 PASS`) + `e2e_v312.py` (`5/5 PASS`), `0` lỗi JS console.
  * `cargo check` không chạy offline được trên máy Linux hiện tại (thiếu `libwebkit2gtk-4.1-dev` và `arboard v3.7.0` cache offline); bản build Windows/Linux đầy đủ chạy trên GitHub Actions khi push tag `v3.1.2`.
* **Lệnh khôi phục về `v3.1.1` (nếu cần):**
  ```bash
  git checkout main && git reset --hard 463c63f
  ```

---

## Phiên #9 — Bộ phím tắt riêng theo từng Lịch sử, Xuất/Nhập JSON & Phát hành Tag `v3.1.3` (`DONE`)
* **Thời gian:** `2026-12-18 20:28 (+07:00)`
* **Nhánh:** `main`
* **Rollback To (Trước phiên):** `9b6e297` (`v3.1.2`)
* **Checkpoint (Code):** `e6a58c4`
* **Trạng thái hiện tại:** `DONE`
* **Tóm tắt thay đổi:**
  * **Bộ phím tắt riêng cho từng Lịch sử (`HotkeyBindings` per history):** Mở rộng `MacroHistoryItem` tại `src-tauri/src/storage.rs`, `src/types/macro.ts`, `src/services/tauriApi.ts` lưu kèm trọn bộ `hotkeys`; đồng bộ 2 chiều giữa tab `⌨ Phím tắt` (`HotkeySettings.tsx`) và mục Lịch sử đang chọn trong `App.tsx` (chuyển lịch sử tự đổi toàn bộ phím tắt, sửa phím tắt tự lưu riêng cho lịch sử đang chọn).
  * **Xuất / Nhập JSON & Hiển thị tệp lưu lịch sử:** Thêm 3 command Rust `get_macro_history_path`, `export_macro_history`, `import_macro_history` trong `src-tauri/src/lib.rs` (hỗ trợ xuất toàn bộ hoặc từng lịch sử kèm phím tắt và nhập lại từ `.json` hoặc `macro.json` cũ) cùng giao diện `💾 Xuất JSON` / `📂 Nhập JSON` trong `src/components/HistorySettings.tsx`.
  * **Phát hành `v3.1.3`:** Đồng bộ nâng phiên bản `3.1.3` tại `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json` và đẩy tag `v3.1.3` kích hoạt `.github/workflows/release.yml`.
* **Kiểm tra:** `npm run build` (`48 modules`), `cargo clippy -- -D warnings`, `cargo test --lib` (`5/5 PASS`) đạt `0` lỗi.
* **Lệnh khôi phục về `v3.1.2` (nếu cần):**
  ```bash
  git checkout main && git reset --hard 9b6e297
  ```

---

## Phiên #10 — Cắt Text màn hình (OCR kiểu Feishu), Sửa layout Phím tắt Mini, Drag-and-Drop Lịch sử & Phát hành Tag `v3.1.4` (`DONE`)
* **Thời gian:** `2026-12-19 22:34 (+07:00)`
* **Nhánh:** `main`
* **Rollback To (Trước phiên):** `f6e39bf` (`v3.1.3`)
* **Checkpoint (Code):** `01c8752`
* **Trạng thái hiện tại:** `DONE`
* **Tóm tắt thay đổi:**
  * **Cắt Text màn hình kiểu Feishu kèm phím tắt toàn cục (`snipText`, mặc định `Ctrl+Shift+X`):**
    * Tạo `src-tauri/src/ocr.rs` chụp mọi lớp cửa sổ màn hình bằng Win32 `BitBlt(SRCCOPY | CAPTUREBLT)` chuẩn DPI (`PerMonitorAwareV2`), tiền xử lý đa lượt (tự đo độ sáng nền, phóng to 2×–3×, đảo màu & kéo giãn tương phản cao cho Dark Mode/chữ màu/chữ mờ), nhận diện bằng `Windows.Media.Ocr` hỗ trợ đa ngôn ngữ (kèm nhánh fallback Linux `grim`/`import`/`scrot` + `tesseract`).
    * Thêm command `capture_screen_text` và `begin_text_snip` (tắt xuyên chuột + `set_focus()` để cắt được ở bất kỳ đâu kể cả khi chuột ngoài panel hoặc đã tắt panel) trong `src-tauri/src/lib.rs`, thêm `snip_text` và nút `"snip"` trong `src-tauri/src/storage.rs`.
    * Tạo `src/components/TextSnipOverlay.tsx` (khung kéo chọn sáng trên nền tối mờ, tự động copy vào clipboard, popup chỉnh sửa/copy/chọn ngôn ngữ quét lại/nối nhanh mã 12 số vào List 1) và tích hợp vào `src/App.tsx`, `src/components/FloatingControls.tsx`, `src/components/HotkeySettings.tsx`, `src/services/tauriApi.ts`, `src/types/macro.ts`, `src/index.css`.
  * **Sửa layout Size tối giản & CSS chọn phím:**
    * Bổ sung cuộn mượt `flex-1 min-h-0 overflow-y-auto` và chế độ gọn `uiSize="minimal"` cho `src/components/HotkeySettings.tsx` & `src/components/MacroPanel.tsx`.
    * Đưa menu thả xuống của `src/components/KeyComboChip.tsx` ra `document.body` qua `createPortal` để không bị `backdrop-filter`/`transform`/`overflow` làm lệch tọa độ hay cắt khung.
  * **Drag-and-Drop cho tab 🕘 Lịch sử:** Nâng cấp `src/components/HistorySettings.tsx` (tay nắm `⋮⋮` kéo thả sắp xếp thứ tự mục lịch sử + thả tệp `.json` để nhập nhanh, tự lưu vào `macro_history.json`) và nối handler trong `MacroPanel.tsx` & `App.tsx`.
  * **Sửa lỗi link Windows GNU (`mingw64`):** Chuyển `[lib] crate-type` trong `src-tauri/Cargo.toml` sang `["rlib"]` (bỏ `cdylib`/`staticlib` chỉ dùng cho mobile) để tránh lỗi `export ordinal too large` khi build `.exe` trên `x86_64-pc-windows-gnu`.
* **Kiểm tra:** `cargo test --manifest-path src-tauri/Cargo.toml` (`8/8 PASS` gồm test OCR Windows thực tế), `cargo build`, `tsc --noEmit && vite build` đạt `0` lỗi.
* **Lệnh khôi phục về `v3.1.3` (nếu cần):**
  ```bash
  git checkout main && git reset --hard f6e39bf
  ```

---

## Phiên #11 — Nâng cấp `002-ocr-snip`: RAM Capture, Chia dải khoảng trắng, `ocr-progress`/Hủy `runId`, Spotlight 8 handles, Whole-word, Lazy Annotation & Pin (`DONE`)
* **Thời gian:** `2026-12-20 20:43 (+07:00)`
* **Nhánh:** `feat/002-ocr-snip` (tách từ `origin/main` `v3.1.4` để tránh xung đột với `v3.1.3` & `v3.1.4`)
* **Rollback To (Trước phiên):** `dade840` (`v3.1.4`)
* **Checkpoint (Code):** `fc31a9c`
* **Trạng thái hiện tại:** `DONE`
* **Tóm tắt thay đổi:**
  * **Phase 0:** Tách `feat/002-ocr-snip` từ `origin/main` (`dade840`), giữ nguyên toàn bộ `v3.1.3` & `v3.1.4` (`crate-type = ["rlib"]`, `KeyComboChip` portal, `HotkeySettings` minimal scroll, `HistorySettings` DnD, per-history hotkeys).
  * **Phase 1 (Backend OCR & `ocr-progress`):** Nâng cấp `src-tauri/src/ocr.rs` (RAM Win32 GDI FFI `BitBlt` + top-down `GetDIBits` / Linux PPM `stdout`, `OcrSessionCache`, bộ chia dải tại khoảng trắng thuần Rust có bảo vệ dấu tiếng Việt & fallback overlap/dedup, worker `Windows.Media.Ocr` nhị phân `stdin` BGRA8 / `stdout` NDJSON, `tesseract ... tsv`, `OcrRunRegistry` phát `ocr-progress` & hủy tức thì theo `runId`, cảnh báo thiếu gói Windows 10 LTSC) và đăng ký command trong `src-tauri/src/lib.rs` (giữ `copy_image_bytes` trong Rust để không sửa `capabilities/default.json`).
  * **Phase 2–3 (Overlay, Spotlight, Whole-word & Lazy Annotation):** Tách `src/components/snip/` (`SpotlightMask.tsx`, `SelectionBox.tsx` 8 handles Pointer Events, `OcrProgressBanner.tsx`, `WordSelectionLayer.tsx`, lazy-loaded `AnnotationCanvas.tsx`), helper `src/utils/snipComposite.ts`, nâng cấp `src/components/TextSnipOverlay.tsx`, `src/App.tsx`, `src/index.css` (sửa lỗi CSS `.snip-selection-box` override `pointer-events-auto`).
  * **Phase 4 (Pin & List 1):** Tạo `src-tauri/src/pin.rs`, `src-tauri/capabilities/pin.json` (quyền tối thiểu riêng `windows: ["pin-*"]`), `src/components/snip/PinWindowView.tsx`, `src/components/snip/PinnedCard.tsx`, rẽ nhánh label `pin-*` trong `src/main.tsx`, nối List 1 an toàn (chặn ghi khi `RUNNING`, hỗ trợ `dedupe` & `initialBatch`).
  * **Phase 5 (Mock Web Preview & E2E):** Tạo `src/services/ocrMock.ts` (5 kịch bản `normal`/`ltsc`/`empty`/`slow`/`error`, snapshot canvas, `ocr-progress` + cancel theo `runId`, mock `PinStore`).
* **Kiểm tra:**
  * `npm run build` (`tsc --noEmit && vite build`): đạt `0` lỗi (`65 modules`, chunk lazy riêng `AnnotationCanvas-CmX1MCR_.js` `5.81 kB`).
  * Headless Firefox BiDi E2E (`vite preview`): `10/10` ca đạt (`TC1..TC10`, `0` lỗi JS console).
  * `ocr_harness` offline Rust (`cargo test --offline --lib`): `8/8 PASS` (`0` cảnh báo); `cargo check --target x86_64-pc-windows-gnu --offline`: `0` lỗi / `0` cảnh báo.
  * Rà soát `AGENTS.md`: `0` `.unwrap()`/`.expect()` production trong `ocr.rs`/`pin.rs`; `Cargo.toml`, `tauri.conf.json`, `capabilities/default.json` không thay đổi; đối chiếu API `tauri-2.13.1` (`shadow`, `Image::new_owned`, `write_image`, `emit_to`, `ipc::Response::new`) khớp 100%.
  * *Lưu ý:* `cargo check` toàn dự án cần gói `-dev` hệ thống (`libwebkit2gtk-4.1-dev` / `glib-2.0`); hãy xác nhận bản build đầy đủ Windows `.exe`/`.msi` & Linux `.AppImage`/`.deb` qua GitHub Actions khi push/PR.
* **Lệnh khôi phục về `v3.1.4` (nếu cần):**
  ```bash
  git checkout main && git reset --hard dade840
  ```

---

## Phiên #12 — Kiểm tra `cargo check` / `clippy` / `test` toàn dự án, Merge `main` & Phát hành Tag `v3.2.0` (`DONE`)
* **Thời gian:** `2026-12-20 20:58 (+07:00)`
* **Nhánh:** `feat/002-ocr-snip` $\rightarrow$ `main`
* **Rollback To (Trước phiên):** `dade840` (`v3.1.4`)
* **Checkpoint (Clippy Fix):** `92ca134`
* **Trạng thái hiện tại:** `DONE`
* **Tóm tắt thay đổi:**
  * Sửa 6 cảnh báo `cargo clippy -- -D warnings` và 1 import thừa `RawLine` trong `src-tauri/src/ocr.rs` (commit `92ca134`): `type StripBatchOutput`, helper `strip_progress_percent` dùng `checked_div`, `.as_chunks::<3/4>()`.
  * Đồng bộ nâng phiên bản lên **`3.2.0`** tại `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`.
  * Hợp nhất nhánh `feat/002-ocr-snip` vào `main`, gắn tag phát hành **`v3.2.0`** và đẩy lên `origin` để `.github/workflows/release.yml` tự động build & phát hành Windows (`.exe`/`.msi`) và Linux (`.AppImage`/`.deb`).
* **Kiểm tra:**
  * `cargo check --manifest-path src-tauri/Cargo.toml --offline`: đạt `0` lỗi, `0` cảnh báo (sau khi cài `libwebkit2gtk-4.1-dev`, `libgtk-3-dev`, `libayatana-appindicator3-dev` và fetch `clipboard-win`/`error-code`).
  * `cargo clippy --manifest-path src-tauri/Cargo.toml --offline -- -D warnings`: đạt `0` lỗi, `0` cảnh báo.
  * `cargo test --manifest-path src-tauri/Cargo.toml --offline --lib`: **`13/13 PASS`** (gồm toàn bộ 8 test `ocr::tests`).
  * `ocr_harness` (`cargo check --target x86_64-pc-windows-gnu --offline`): `0` lỗi, `0` cảnh báo.
  * `npm run build` (`coordinate-auto-clicker@3.2.0`): `0` lỗi; E2E Headless Firefox: `10/10 PASS` (`0` lỗi JS console).
  * *Lưu ý:* Build chéo Windows GNU full crate trên Linux vẫn thiếu gói hệ thống `mingw-w64` (`x86_64-w64-mingw32-windres`) và `librsvg2-dev`; GitHub Actions (`windows-latest` & `ubuntu-22.04`) sẽ build & đóng gói đầy đủ khi push tag `v3.2.0`.
* **Lệnh khôi phục `main` về `v3.1.4` (nếu cần):**
  ```bash
  git checkout main && git reset --hard dade840
  ```

---

## Phiên #13 — `003-perf-polish`: Độ bền Backend, Warm OCR Worker, Zero-Copy Binary IPC, Drag 60fps & CSS/Release Polish (`DONE`)
* **Thời gian:** `2026-12-20 21:38 (+07:00)`
* **Nhánh:** `feat/003-perf-polish` (tách từ `main` `6bd5f41` / `v3.2.0`)
* **Rollback To (Trước phiên):** `6bd5f41` (`v3.2.0`)
* **Checkpoint Đợt 1 (Backend):** `076c2c6`
* **Checkpoint Đợt 2 (IPC/UI/Release):** `0136722`
* **Trạng thái hiện tại:** `DONE`
* **Tóm tắt thay đổi:**
  * **Đợt 1 (`076c2c6`):**
    * `src-tauri/src/ocr.rs`: sửa `parse_ppm_p6` (`checked_add`, chặn `0`/OOM `MAX_PPM_DIM = 16_384` / `64M px`, xử lý `# comment` và `\r\n` không ăn nhầm pixel `0x0A`), thêm `magick import` + sửa fallback `scrot` (`-o` PNG→PPM), writer thread chống deadlock pipe `tesseract`; cache script path `OnceLock`, `to_high_contrast_bgra` Rust thuần (không clone thừa), warm worker `Windows.Media.Ocr` TTL `60s` + stderr drain + shutdown trên `RunEvent::Exit`.
    * `src-tauri/src/storage.rs`: `write_json_atomic` (`tmp` + `sync_all` + `.bak` + `rename` + retry khóa Windows `5`/`32` + `TempFileGuard`), `read_json_with_backup`, `STORAGE_LOCK`, JSON compact cho danh sách lớn.
    * `src-tauri/src/logger.rs`: cache `logs_dir` & giữ `File` handle, `format_utc_timestamp_ms` (độ phân giải ms UTC), xoay vòng `5 MiB` (`jms.log` → `jms.log.1`).
    * `src-tauri/src/input.rs` & `src-tauri/src/lib.rs`: `pub mod timing` (giữ sàn an toàn `CTRL_HOLD_MS = 35`, `V_HOLD_MS = 35`, `CLIPBOARD_SETTLE_MS = 100`), poll `GetForegroundWindow()` `8ms/80ms`, Linux `split_type_chunks` gom batch `xdotool type`.
  * **Đợt 2 (`0136722`):**
    * Zero-copy binary IPC (`src-tauri/src/pin.rs`, `src-tauri/src/lib.rs`, `src/types/macro.ts`, `src/utils/snipComposite.ts`, `src/services/tauriApi.ts`, `src/components/TextSnipOverlay.tsx`, `src/components/snip/PinWindowView.tsx`): bỏ hoàn toàn `Array.from(rgba)` và Base64 `imageDataUrl` trên Desktop (`copy_image_bytes` & `create_pin` nhận raw binary `tauri::ipc::Request<'_>`, `get_pin_image_bytes` trả `tauri::ipc::Response`, `canvas.toBlob` + `ObjectURL` có `revokeObjectURL`, gom helper `imageUrlToRgba`, bỏ copy thừa ở `beginOcrSnapshot`).
    * Debounce `saveMacroHistory` (`250ms`) / `saveCodeQueueState` (`150ms`) + flush khi `beforeunload` / trước `handleExecute`; adaptive hover polling (`35ms` active / `110ms` idle / `250ms` hidden) trong `src/App.tsx`.
    * Kéo thả mượt (`src/hooks/useFloatingSnap.ts`, `src/hooks/useDraggable.ts`, `src/components/snip/SelectionBox.tsx`): cache `self`/`peerRefs` rects khi `pointerdown`, gộp `pointermove` qua `rAF`, kéo bằng GPU `translate3d` (`0` React re-render giữa lúc kéo ở `useFloatingSnap.ts`), chỉ emit `snapGuides` khi đổi giá trị.
    * `src/index.css`: bỏ blur lồng nhau ở `.ctrl-btn`, giảm `.glass-card` `22px -> 10px` & `.recording-hint` `12px -> 8px`, `will-change: transform` & tạm bỏ blur ở `.glass-card--dragging`, thêm `@media (prefers-reduced-motion: reduce)`.
    * `src-tauri/Cargo.toml`: thêm `[profile.release]` (`opt-level = 3`, `lto = "thin"`, `codegen-units = 1`, `strip = "symbols"`), **bảo toàn `crate-type = ["rlib"]` và không bật `panic = "abort"`**.
* **Kiểm tra (theo yêu cầu không chạy E2E full tiến trình):**
  * `cargo check --manifest-path src-tauri/Cargo.toml --offline`: **`0` lỗi, `0` cảnh báo**.
  * `cargo clippy --manifest-path src-tauri/Cargo.toml --offline -- -D warnings`: **`0` lỗi, `0` cảnh báo**.
  * `cargo test --manifest-path src-tauri/Cargo.toml --offline --lib`: **`26/26 PASS`** (13 test cũ + 13 unit test mới).
  * `ocr_harness` (`cargo check --target x86_64-pc-windows-gnu --offline`): **`0` lỗi, `0` cảnh báo**.
  * `npm run build` (`tsc --noEmit && vite build`): **`0` lỗi** (`65 modules`, chunk lazy `AnnotationCanvas-42O5Qw7g.js` `5.81 kB`).
  * Rà soát `AGENTS.md`: `0` `Array.from(rgba)`, `0` `panic = "abort"`, `0` production `.unwrap()`/`.expect()`, `tauri.conf.json` & `capabilities/*` không thay đổi.
* **Lệnh khôi phục về `v3.2.0` (nếu cần):**
  ```bash
  git checkout main && git reset --hard 6bd5f41
  ```

---

## Phiên #14 — Merge `main` & Phát hành Tag `v3.2.1` (`DONE`)
* **Thời gian:** `2026-12-20 21:38 (+07:00)`
* **Nhánh:** `feat/003-perf-polish` $\rightarrow$ `main`
* **Rollback To (Trước phiên):** `6bd5f41` (`v3.2.0`)
* **Trạng thái hiện tại:** `DONE`
* **Tóm tắt thay đổi:**
  * Đồng bộ nâng phiên bản lên **`3.2.1`** tại `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`.
  * Hợp nhất fast-forward nhánh `feat/003-perf-polish` (`076c2c6`, `0136722`, `c5ad6e6`) vào `main`, tạo annotated tag **`v3.2.1`** và đẩy lên `origin` để `.github/workflows/release.yml` tự động build & phát hành Windows (`.exe`/`.msi`) và Linux (`.AppImage`/`.deb`) với `[profile.release]` tối ưu mới (`lto = "thin"`, `codegen-units = 1`, `strip = "symbols"`, bảo toàn `crate-type = ["rlib"]` và unwind mặc định).
* **Kiểm tra:** `npm run build` (`coordinate-auto-clicker@3.2.1`), `cargo check --offline`, `cargo clippy --offline -- -D warnings`, và `cargo test --offline --lib` (`26/26 PASS`) đạt `0` lỗi / `0` cảnh báo.
* **Lệnh khôi phục `main` về `v3.2.0` (nếu cần):**
  ```bash
  git checkout main && git reset --hard 6bd5f41
  ```

---

## Phiên #15 — Sửa lỗi PPM 16-bit (`maxval=65535`) tiếp nối Phiên #13 / `v3.2.1` (`DONE`)
* **Thời gian:** `2026-12-20 22:02 (+07:00)`
* **Nhánh:** `fix/ppm-16bit-depth8` (tách từ `main` `2466c09` / `v3.2.1`)
* **Rollback To (Trước phiên):** `2466c09` (`v3.2.1`)
* **Checkpoint (Code):** `e6ea6d6`
* **Trạng thái hiện tại:** `DONE` *(chưa bump version / chưa gắn tag / chưa push — chờ người dùng kiểm tra trên máy)*
* **Tóm tắt thay đổi:**
  * `src-tauri/src/ocr.rs`:
    * Thêm `"-depth", "8"` ngay trước `"ppm:-"` cho toàn bộ lệnh ImageMagick: `magick import`, `import`, và nhánh fallback `scrot -o` chuyển PNG→PPM (`magick`, `convert`).
    * Nâng cấp `parse_ppm_p6`: chấp nhận `maxval` trong dải `1..=65535` (từ chối `0` hoặc `> 65535`), giữ nguyên hardening `MAX_PPM_DIM`, `MAX_PPM_PIXELS`, `# comment`, `\r\n`, `checked_add`; thêm `consumed_comment_eol` bảo vệ byte payload đầu tiên khi có `# comment` sau `maxval`; kiểm tra payload bằng `checked_mul` (`width * height * 3 * bytes_per_sample`).
    * Đọc 1 byte/kênh khi `maxval <= 255` (giữ nguyên khi `== 255`, scale làm tròn khi `< 255`) và 2 byte/kênh big-endian (`u16::from_be_bytes` qua `.as_chunks::<6>()`) khi `maxval > 255` (`(v >> 8) as u8` cho `65535`, `((v as u32 * 255 + maxval / 2) / maxval).min(255) as u8` cho các `maxval` khác).
    * Bổ sung 3 unit test: `parse_ppm_p6_supports_16bit_maxval_65535_big_endian`, `parse_ppm_p6_rejects_truncated_16bit_and_invalid_maxval`, `parse_ppm_p6_handles_scaled_maxval_1000_and_255_with_comments_and_crlf`.
* **Kiểm tra:**
  * `cargo clippy --manifest-path src-tauri/Cargo.toml --offline -- -D warnings`: đạt `0` lỗi, `0` cảnh báo.
  * `cargo test --manifest-path src-tauri/Cargo.toml --offline --lib`: **`29/29 PASS`** (26 test cũ + 3 test PPM mới).
  * `git grep -n "Chỉ hỗ trợ PPM 8-bit (maxval=255)" -- src-tauri src`: `0` kết quả.
  * Chưa thay đổi `Cargo.toml`, `tauri.conf.json`, `capabilities/*`; chưa gắn tag hay push.
* **Lệnh khôi phục về `v3.2.1` (nếu cần):**
  ```bash
  git checkout main && git reset --hard 2466c09
  ```

---

## Phiên #16 — Merge `main` & Phát hành Tag `v3.2.2` (`DONE`)
* **Thời gian:** `2026-12-20 22:05 (+07:00)`
* **Nhánh:** `fix/ppm-16bit-depth8` $\rightarrow$ `main`
* **Rollback To (Trước phiên):** `2466c09` (`v3.2.1`)
* **Trạng thái hiện tại:** `DONE`
* **Tóm tắt thay đổi:**
  * Đồng bộ nâng phiên bản lên **`3.2.2`** tại `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json`.
  * Hợp nhất fast-forward nhánh `fix/ppm-16bit-depth8` (`e6ea6d6`, `60fc0d4`) vào `main`, tạo annotated tag **`v3.2.2`** và đẩy lên `origin` để `.github/workflows/release.yml` tự động build & phát hành bản sửa lỗi OCR Linux (`-depth 8` cho mọi lệnh ImageMagick + hỗ trợ PPM `P6` 8-bit & 16-bit `maxval` `1..=65535`).
* **Kiểm tra:** `npm run build` (`coordinate-auto-clicker@3.2.2`), `cargo clippy --offline -- -D warnings`, và `cargo test --offline --lib` (`29/29 PASS`) đạt `0` lỗi / `0` cảnh báo.
* **Lệnh khôi phục `main` về `v3.2.1` (nếu cần):**
  ```bash
  git checkout main && git reset --hard 2466c09
  ```

---

## Phiên #17 — Sửa lỗi OCR Windows, hỗ trợ Tiếng Việt (Tesseract), cắt text khi thu nhỏ & Phát hành `v3.2.3` (`DONE`)
* **Thời gian:** `2026-12-22 22:22 (+07:00)`
* **Nhánh:** `main`
* **Rollback To (Trước phiên):** `21adee7` (`v3.2.2`)
* **Trạng thái hiện tại:** `DONE`
* **Tóm tắt thay đổi:**
  * `src-tauri/src/ocr.rs`:
    * Sửa lỗi `CreateCopyFromBuffer` trên Windows PowerShell 5.1 bằng `[System.Runtime.InteropServices.WindowsRuntime.WindowsRuntimeBufferExtensions]::AsBuffer($bytes)` (zero-copy `IBuffer`) và nạp sẵn `Windows.Media.Ocr.OcrResult`.
    * Tích hợp bộ máy OCR kép trên Windows (**Tesseract `vie+eng`** + **`Windows.Media.Ocr`** tự động dự phòng): dùng cờ nội tuyến `--dpi 300 -c tessedit_create_tsv=1 -c tessedit_create_txt=0` (không lệ thuộc `configs/tsv`), bổ sung lọc làm nét 3×3 `sharpen_bgra_for_ocr`, nâng cấp `to_high_contrast_bgra` theo phân vị `1%–99%`, phóng đại thích ứng (`3.0x`/`2.0x`/`1.5x`), và cài nhanh 1-click Tesseract OCR + `vie.traineddata` (`tessdata_best`) qua `winget`/`curl.exe`.
    * Bổ sung unit test `sharpen_and_ocr_capability_mapping_work`, `windows_ocr_worker_accepts_bgra_buffer_and_reuses_warm_worker`, và `windows_auto_ocr_reads_real_vietnamese_light_and_dark_mode`.
  * `src-tauri/src/lib.rs`:
    * Hỗ trợ cắt text khi cửa sổ đang thu nhỏ xuống Taskbar (`begin_ocr_snapshot` chụp sạch màn hình theo vị trí con trỏ trước khi mở lại, `begin_text_snip` tự `unminimize`/`show`/`maximize`/`focus`), thêm lệnh `minimize_main_window` và `install_windows_ocr_pack`.
  * `src/App.tsx`, `src/components/TextSnipOverlay.tsx`, `src/components/FloatingControls.tsx`, `src/services/tauriApi.ts`, `src/types/macro.ts`:
    * Thêm trạng thái `isPreparingSnapshot` để ẩn hoàn toàn màn mờ Spotlight trước khi chụp RAM (giữ 100% độ tương phản gốc), tránh treo `requestAnimationFrame` khi cửa sổ thu nhỏ, tự thu nhỏ lại khi đóng/hủy, bổ sung hit-test cho `WordSelectionLayer`, loại bỏ dropdown chọn ngôn ngữ (tự nhận diện nội dung), thêm nút `—` thu nhỏ xuống Taskbar và nút cắt nhanh `✂` trên nút nổi tròn thu gọn.
  * Đồng bộ nâng phiên bản lên **`3.2.3`** tại `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json` và phát hành tag **`v3.2.3`**.
* **Kiểm tra:**
  * `npm run build` (`coordinate-auto-clicker@3.2.3`): **`0` lỗi**.
  * `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings`: **`0` lỗi, `0` cảnh báo**.
  * `cargo test --manifest-path src-tauri/Cargo.toml --lib`: **`32/32 PASS`** (bao gồm test OCR tiếng Việt thực tế cả nền sáng lẫn nền tối trên Windows).
* **Lệnh khôi phục `main` về `v3.2.2` (nếu cần):**
  ```bash
  git checkout main && git reset --hard 21adee7
  ```

---

## Phiên #18 — Làm nhẹ màn mờ Spotlight, tối ưu di chuột/kéo khung cắt text 60fps+ & Phát hành `v3.2.4` (`DONE`)
* **Thời gian:** `2026-12-23 20:38 (+07:00)`
* **Nhánh:** `main`
* **Rollback To (Trước phiên):** `17b773b` (`v3.2.3`)
* **Checkpoint (Code):** `eb4fe63`
* **Trạng thái hiện tại:** `DONE`
* **Tóm tắt thay đổi:**
  * `src/components/snip/SpotlightMask.tsx`, `src/components/snip/WordSelectionLayer.tsx`, `src/index.css`:
    * Giảm độ tối màn phủ mờ Spotlight từ `rgba(7, 10, 18, 0.52)` xuống **`rgba(7, 10, 18, 0.24)`** và `WordSelectionLayer` từ `/55` xuống **`/26`** để nhìn rõ chữ bên dưới trước khi kéo chọn.
    * Thay `<svg><mask>` full-screen bằng 1 lớp `<div>` dùng `clip-path: path(...)` tăng tốc GPU (tách ảnh freeze-frame, màn phủ và đường crosshair thành các compositor layer riêng).
  * `src/components/TextSnipOverlay.tsx`, `src/components/snip/SelectionBox.tsx`, `src/components/snip/AnnotationCanvas.tsx`, `src/App.tsx`:
    * Loại bỏ React `setState` theo từng sự kiện `pointermove` thô: dùng **direct DOM refs + `requestAnimationFrame` + `translate3d`** cho crosshair, khung kéo chọn nháp, di chuyển/resize 8 tay nắm (0 React re-render khi di chuột/kéo khung).
    * Tự ẩn tạm thanh công cụ nổi (`backdrop-filter: blur`) trong lúc kéo/resize khung cắt; gom nét vẽ chú thích qua `rAF`; tránh gọi lặp IPC `beginTextSnip()` khi chuyển giữa `selecting`/`adjusting`/`annotating`.
  * Đồng bộ nâng phiên bản lên **`3.2.4`** tại `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`, `src-tauri/tauri.conf.json` và phát hành tag **`v3.2.4`**.
* **Kiểm tra:**
  * `npm run build` (`tsc --noEmit && vite build`): **`0` lỗi**.
  * `cargo check --manifest-path src-tauri/Cargo.toml` & build Windows release Tauri `3.2.4`.
* **Lệnh khôi phục `main` về `v3.2.3` (nếu cần):**
  ```bash
  git checkout main && git reset --hard 17b773b
  ```
