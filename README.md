# Jms

Ứng dụng desktop phát triển bằng **Tauri v2** (Rust backend) kết hợp **React + Vite + TypeScript + Tailwind CSS**, phát triển hằng ngày trên Linux và đóng gói phát hành cho Windows (`.exe` / `.msi`).

* **Repository:** https://github.com/BoonnyThien/Jms
* **Nhánh chính:** `main`

## Công nghệ sử dụng

* **Desktop & Backend:** Tauri v2, Rust (`src-tauri/`)
* **Frontend:** React, Vite, TypeScript, Tailwind CSS (`src/`)
* **Package Manager:** `npm`

## Yêu cầu môi trường (Linux)

* Node.js & `npm`
* Rust toolchain (`rustup`, `cargo`)
* Các thư viện hệ thống cần thiết cho Tauri v2 trên Linux (WebKitGTK, `libayatana-appindicator`, `build-essential`, v.v. theo tài liệu chính thức của Tauri)

## Khởi chạy nhanh

```bash
git clone https://github.com/BoonnyThien/Jms.git
cd Jms
npm install
npm run tauri dev
```

Kiểm tra type và biên dịch Rust trước khi commit:

```bash
npx tsc --noEmit
cargo check --manifest-path src-tauri/Cargo.toml
```

Đóng gói bản phát hành:

```bash
npm run tauri build
```

## Tài liệu cho AI Agent & Quy trình phát triển

Toàn bộ quy tắc kỹ thuật cross-platform (Linux–Windows), bảo mật Tauri v2, lộ trình phối hợp 5 bước với Antigravity CLI và hướng dẫn kiểm thử bản Windows được lưu tại [AGENTS.md](./AGENTS.md).
