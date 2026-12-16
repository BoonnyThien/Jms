/// Simulate a left mouse click at physical screen coordinates `(x, y)`.
#[cfg(target_os = "windows")]
pub fn click_at(x: i32, y: i32) -> Result<(), String> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
        MOUSEINPUT,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::SetCursorPos;

    unsafe {
        if SetCursorPos(x, y) == 0 {
            return Err(format!("SetCursorPos failed for ({x}, {y})"));
        }

        let inputs = [
            INPUT {
                r#type: INPUT_MOUSE,
                Anonymous: INPUT_0 {
                    mi: MOUSEINPUT {
                        dx: 0,
                        dy: 0,
                        mouseData: 0,
                        dwFlags: MOUSEEVENTF_LEFTDOWN,
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            },
            INPUT {
                r#type: INPUT_MOUSE,
                Anonymous: INPUT_0 {
                    mi: MOUSEINPUT {
                        dx: 0,
                        dy: 0,
                        mouseData: 0,
                        dwFlags: MOUSEEVENTF_LEFTUP,
                        time: 0,
                        dwExtraInfo: 0,
                    },
                },
            },
        ];

        let sent = SendInput(
            inputs.len() as u32,
            inputs.as_ptr(),
            std::mem::size_of::<INPUT>() as i32,
        );
        if sent != inputs.len() as u32 {
            return Err(format!("SendInput sent {sent}/{} events", inputs.len()));
        }
    }

    Ok(())
}

/// Simulate a left mouse click on Linux X11 using `xdotool`.
#[cfg(target_os = "linux")]
pub fn click_at(x: i32, y: i32) -> Result<(), String> {
    use std::process::Command;

    let is_wayland_only = std::env::var("XDG_SESSION_TYPE")
        .map(|value| value.eq_ignore_ascii_case("wayland"))
        .unwrap_or(false)
        && std::env::var_os("DISPLAY").is_none();

    if is_wayland_only {
        return Err("OS-level mouse click requires an X11 display session on Linux".to_string());
    }

    let status = Command::new("xdotool")
        .args([
            "mousemove",
            "--sync",
            &x.to_string(),
            &y.to_string(),
            "click",
            "1",
        ])
        .status()
        .map_err(|err| format!("Failed to invoke xdotool: {err}"))?;

    if !status.success() {
        return Err(format!("xdotool exited with status: {status}"));
    }

    Ok(())
}

/// Fallback stub for unsupported operating systems.
#[cfg(not(any(target_os = "windows", target_os = "linux")))]
pub fn click_at(_x: i32, _y: i32) -> Result<(), String> {
    Err("OS-level mouse click simulation is unsupported on this OS".to_string())
}
