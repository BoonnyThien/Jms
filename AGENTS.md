# AGENTS.md — Quy tắc Kỹ thuật & Lộ trình Phát triển cho Antigravity CLI

> **Ghi chú dành cho AI Agent (Antigravity / Anty):** Đây là tệp ngữ cảnh trung tâm của dự án **BoonnyThien/Jms** (nhánh `main`). Hãy đọc toàn bộ quy tắc kiến trúc Tauri v2, ràng buộc tương thích chéo Linux–Windows và quy trình 5 bước bên dưới trước khi phân tích hoặc chỉnh sửa bất kỳ tệp mã nguồn nào.

---

## 1. Tổng quan Kiến trúc Dự án (`main`)

* **Repository:** `https://github.com/BoonnyThien/Jms`
* **Nhánh làm việc gốc:** `main`
* **Công nghệ cốt lõi:** Tauri v2 (Rust backend) + React + Vite + TypeScript + Tailwind CSS
* **Package Manager:** `npm`
* **Cấu hình & Đóng gói phát hành:** `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/` (mục tiêu xuất bản `.exe` / `.msi` cho Windows)
* **Môi trường phát triển:** Linux (xây dựng và kiểm thử logic/UI hằng ngày) $\rightarrow$ **Môi trường đích:** Windows (kiểm thử đóng gói và hành vi hệ thống).

---

## 2. Quy tắc Bắt buộc dành cho Antigravity CLI (`[AGENT RULES]`)

Mọi thay đổi mã nguồn do agent thực hiện trên repo này phải tuân thủ các nguyên tắc sau:

1. **Tương thích đường dẫn tệp (Cross-Platform Paths):**
   * Phía Rust: dùng `std::path::PathBuf` / `Path::join()` cho mọi thao tác đường dẫn.
   * Phía Frontend (TypeScript): dùng API từ `@tauri-apps/api/path` (như `join()`, `resolve()`).
   * Tuyệt đối không nối chuỗi đường dẫn thủ công bằng ký tự `/` hoặc `\`.
2. **Thư mục lưu trữ dữ liệu ứng dụng:**
   * Mọi tệp cấu hình, log hoặc dữ liệu người dùng phải gọi thông qua `app.path().app_data_dir()` (Rust) hoặc `appDataDir()` từ `@tauri-apps/api/path` (Frontend).
3. **Cô lập mã đặc thù hệ điều hành:**
   * Bọc các đoạn gọi WinAPI, lệnh hệ thống hoặc crate chỉ hỗ trợ Windows trong `#[cfg(target_os = "windows")]` (hoặc `cfg!(windows)`) để quá trình chạy thử (`npm run tauri dev`) trên Linux biên dịch và chạy bình thường.
   * Phía Frontend nếu cần rẽ nhánh theo OS thì lấy thông tin qua `@tauri-apps/plugin-os` hoặc một command từ Rust, không giả định hành vi chỉ có trên Windows.
4. **Chuẩn IPC, xử lý lỗi & dọn dẹp tài nguyên:**
   * Mọi `#[tauri::command]` phải trả về `Result<T, String>` (hoặc kiểu lỗi serializable rõ ràng); tránh dùng `.unwrap()` / `.expect()` trên dữ liệu runtime để không gây panic sập ứng dụng.
   * Phía React: mọi lời gọi `listen()` từ `@tauri-apps/api/event` trong `useEffect` phải gọi hàm `unlisten()` ở bước cleanup để tránh rò rỉ listener khi component unmount hoặc re-render.
5. **Quy trình sửa đổi an toàn & bảo vệ cấu hình Tauri:**
   * Luôn tóm tắt kế hoạch và liệt kê chính xác danh sách tệp sẽ tạo/sửa trước khi ghi đè mã nguồn.
   * Chỉ chỉnh sửa trong phạm vi thư mục/tệp được yêu cầu; không tự ý định dạng lại toàn bộ dự án.
   * Không tự ý thay đổi cấu hình đóng gói trong `src-tauri/tauri.conf.json`, thêm dependency trong `src-tauri/Cargo.toml`, hoặc mở rộng quyền trong `src-tauri/capabilities/*.json` trừ khi người dùng yêu cầu trực tiếp.
6. **Ghi Log & Điểm Khôi phục cho Mỗi Phiên Chat (`SESSION_LOG.md`):**
   * Trước khi bắt đầu sửa mã nguồn trong một phiên chat, kiểm tra commit gốc hiện tại (`git rev-parse --short HEAD`) để dùng làm mốc hoàn tác.
   * Sau khi hoàn tất công việc của phiên chat, tạo commit checkpoint trên nhánh tính năng và ghi bổ sung 1 bản ghi mới vào `SESSION_LOG.md` gồm: thời gian, nhánh Git, commit trước (`Rollback To`), commit sau (`Checkpoint`), tóm tắt thay đổi, danh sách tệp tác động, kết quả kiểm tra và lệnh khôi phục (`git reset --hard <commit>` hoặc `git revert <commit>`).
   * Mọi hành động runtime trong ứng dụng Tauri cũng phải ghi log có timestamp vào thư mục `app.path().app_data_dir().join("logs")` (không ghi vào thư mục mã nguồn).

---

## 3. Khởi tạo Môi trường & Quy trình Git trên Linux

### Bước A: Lấy mã nguồn nhánh `main` và tạo nhánh tính năng
```bash
git clone https://github.com/BoonnyThien/Jms.git
cd Jms
git checkout main
git pull origin main

# Tạo nhánh riêng cho tính năng mới (không sửa trực tiếp trên main)
git checkout -b feat/tinh-nang-moi
```

### Bước B: Cài đặt thư viện & Kiểm tra bản gốc
```bash
npm install
npx tsc --noEmit
cargo check --manifest-path src-tauri/Cargo.toml
npm run tauri dev
```

### Bước C: Nguyên tắc lưu mốc (Checkpoint)
* Sau mỗi phần tính năng chạy ổn trên Linux, lưu commit ngay để giữ điểm khôi phục an toàn:
  ```bash
  git add .
  git commit -m "feat: mô tả ngắn gọn phần vừa hoàn thành"
  ```
* Nếu cần hoàn tác thay đổi chưa commit: `git checkout -- .`

---

## 4. Lộ trình 5 Bước Phối hợp Hỏi & Sửa Code với Antigravity CLI

Người dùng có thể gọi nhanh từng bước bằng cách nhắn cho Antigravity CLI: **`"Đọc AGENTS.md và thực hiện Bước [1-5]"`** kèm nội dung cụ thể.

### Bước 1: Quét kiến trúc & Lập bản đồ mã nguồn (Chưa sửa code)
* **Mục tiêu:** Nắm rõ cấu trúc Rust Backend (`src-tauri/`), cấu hình Capabilities/Tauri và giao diện React (`src/`).
* **Prompt mẫu:**
  > Đọc `package.json`, `src-tauri/Cargo.toml`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/`, `src-tauri/src/` và toàn bộ thư mục `src/` trên nhánh `main`. Tóm tắt: (1) vai trò từng tệp/thư mục chính, (2) luồng giao tiếp `invoke` command và Tauri events giữa Rust backend và React frontend, (3) các đoạn mã hiện có đang phụ thuộc riêng vào Windows hoặc Linux. Chưa chỉnh sửa tệp nào.

### Bước 2: Thiết kế phương án cho tính năng mới (Chưa viết code)
* **Mục tiêu:** Chốt giải pháp kỹ thuật, các command/event mới, quyền capability (nếu cần) và danh sách tệp cần can thiệp trước khi code.
* **Prompt mẫu:**
  > Tôi muốn thêm tính năng: **[Mô tả chi tiết tính năng]**. Dựa trên kiến trúc hiện tại của `Jms`, hãy đề xuất phương án triển khai tối ưu, liệt kê chính xác các tệp cần tạo mới hoặc chỉnh sửa (cả `src-tauri/` và `src/`), chỉ rõ có cần thêm quyền trong `src-tauri/capabilities/` không, và nêu các điểm cần xử lý để chạy ổn định trên cả Linux lẫn Windows. Chưa viết code vội.

### Bước 3: Triển khai code theo từng lớp (Rust Backend trước, React UI sau)
* **Mục tiêu:** Tách biệt phần xử lý hệ thống (Rust) và phần hiển thị (React) để dễ khoanh vùng lỗi.
* **Prompt 3A (Rust Backend & Tauri Commands):**
  > Triển khai phần logic xử lý ở `src-tauri/src/` và đăng ký các `#[tauri::command]` tương ứng trong `tauri::generate_handler![]` theo phương án đã chốt. Tuân thủ nghiêm ngặt mục 2 (`[AGENT RULES]`) trong `AGENTS.md`.
* **Prompt 3B (Giao diện React Frontend):**
  > Cập nhật phần giao diện trong `src/` bằng React, TypeScript và Tailwind CSS để gọi các command / lắng nghe event vừa tạo (nhớ dọn `unlisten()` trong `useEffect`), giữ nguyên phong cách thiết kế hiện có.

### Bước 4: Kiểm tra biên dịch & Sửa lỗi Runtime trên Linux
* **Mục tiêu:** Bắt lỗi kiểu dữ liệu TypeScript, lỗi biên dịch/lint Rust và lỗi thực thi ngay trên máy Linux.
* **Lệnh kiểm tra:**
  ```bash
  npx tsc --noEmit
  cargo check --manifest-path src-tauri/Cargo.toml
  cargo clippy --manifest-path src-tauri/Cargo.toml
  npm run tauri dev
  ```
* **Prompt sửa lỗi (khi terminal báo lỗi):**
  > Khi chạy `npx tsc --noEmit` / `cargo check` / `npm run tauri dev` trên Linux, hệ thống báo lỗi sau:
  > `[Dán toàn bộ log lỗi vào đây]`
  > Hãy phân tích nguyên nhân gốc rễ, sửa dứt điểm lỗi này và rà soát các tệp liên quan xem còn chỗ nào mắc lỗi tương tự không.

### Bước 5: Rà soát chuẩn Windows & Chuẩn bị đóng gói `.exe` / `.msi`
* **Mục tiêu:** Kiểm tra toàn diện trước khi đẩy code lên GitHub để build hoặc kiểm thử trên môi trường Windows.
* **Prompt mẫu:**
  > Kiểm tra toàn bộ `git diff` trên nhánh hiện tại. Rà soát xem có đường dẫn hardcode, lệnh `.unwrap()`/`.expect()` dễ gây panic, thiếu `#[cfg(target_os = "windows")]`, rò rỉ `listen()` trong React `useEffect`, hoặc thay đổi ngoài ý muốn ở `tauri.conf.json`/`Cargo.toml`/`capabilities/` không. Nếu đạt yêu cầu, hãy viết giúp tôi câu lệnh `git commit` theo chuẩn Conventional Commits.

---

## 5. Kiểm thử Môi trường Windows từ Linux

Sau khi hoàn tất Bước 5, kiểm chứng bản chạy Windows theo các hướng sau (ưu tiên GitHub Actions và VM Windows; **không dùng Wine** để test bản build Tauri vì WebView2 runtime hoạt động không ổn định trên Wine):

1. **GitHub Actions (`windows-latest` + `tauri-apps/tauri-action`) — Khuyến nghị chính:**
   * Tạo workflow chạy `npm ci` và build Tauri trên runner Windows thật của GitHub để kiểm tra biên dịch MSVC/WebView2 và tải bộ cài `.exe` (NSIS) / `.msi` từ mục **Artifacts**.
2. **Kiểm tra biên dịch chéo Rust nhanh trên Linux (tùy chọn trước khi push):**
   * Chạy `cargo check --manifest-path src-tauri/Cargo.toml --target x86_64-pc-windows-gnu` (hoặc dùng `cargo-xwin`) để phát hiện sớm lỗi cú pháp/type trong các khối `#[cfg(target_os = "windows")]`.
3. **Máy ảo Windows (KVM / Virt-Manager):**
   * Cài và chạy trực tiếp tệp `.exe` / `.msi` trên máy ảo Windows thật để kiểm tra WebView2, khay hệ thống (System Tray), phân quyền `app_data_dir()` và hành vi thực tế của Windows Defender.
