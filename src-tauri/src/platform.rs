use serde::Serialize;

/// Elevation/OS metadata reported to the frontend for Windows UIPI diagnostics.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ElevationStatus {
    pub supported: bool,
    pub is_elevated: bool,
    pub os: String,
}

#[cfg(target_os = "windows")]
mod win_impl {
    use super::ElevationStatus;
    use core::ffi::c_void;
    use std::os::windows::ffi::OsStrExt;

    #[link(name = "shell32")]
    extern "system" {
        fn IsUserAnAdmin() -> i32;
        fn ShellExecuteW(
            hwnd: *mut c_void,
            lp_operation: *const u16,
            lp_file: *const u16,
            lp_parameters: *const u16,
            lp_directory: *const u16,
            n_show_cmd: i32,
        ) -> *mut c_void;
    }

    pub fn get_elevation_status() -> ElevationStatus {
        let elevated = unsafe { IsUserAnAdmin() != 0 };
        ElevationStatus {
            supported: true,
            is_elevated: elevated,
            os: "windows".to_string(),
        }
    }

    pub fn relaunch_as_admin() -> Result<(), String> {
        let exe_path = std::env::current_exe()
            .map_err(|err| format!("Không thể xác định đường dẫn ứng dụng: {err}"))?;

        let verb: Vec<u16> = "runas\0".encode_utf16().collect();
        let file: Vec<u16> = exe_path
            .as_os_str()
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        const SW_SHOWNORMAL: i32 = 1;
        let result = unsafe {
            ShellExecuteW(
                std::ptr::null_mut(),
                verb.as_ptr(),
                file.as_ptr(),
                std::ptr::null(),
                std::ptr::null(),
                SW_SHOWNORMAL,
            )
        };

        let code = result as isize;
        if code <= 32 {
            if code == 5 {
                return Err(
                    "Bạn đã hủy hoặc từ chối hộp thoại cấp quyền Administrator (UAC)."
                        .to_string(),
                );
            }
            return Err(format!(
                "Không thể khởi chạy lại với quyền Administrator (mã lỗi ShellExecuteW: {code})."
            ));
        }

        Ok(())
    }
}

#[cfg(not(target_os = "windows"))]
mod non_win_impl {
    use super::ElevationStatus;

    pub fn get_elevation_status() -> ElevationStatus {
        ElevationStatus {
            supported: false,
            is_elevated: false,
            os: std::env::consts::OS.to_string(),
        }
    }

    pub fn relaunch_as_admin() -> Result<(), String> {
        Err("Chức năng chạy với quyền Administrator chỉ hỗ trợ trên Windows.".to_string())
    }
}

#[cfg(target_os = "windows")]
pub use win_impl::{get_elevation_status, relaunch_as_admin};

#[cfg(not(target_os = "windows"))]
pub use non_win_impl::{get_elevation_status, relaunch_as_admin};
