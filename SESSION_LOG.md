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
