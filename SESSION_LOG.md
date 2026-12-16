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
