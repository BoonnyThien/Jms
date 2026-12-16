use serde::{Deserialize, Serialize};

/// Supported mouse click kinds for macro steps.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ClickKind {
    Single,
    Double,
    Right,
}

impl ClickKind {
    pub fn from_action(action: &str) -> Self {
        match action {
            "double_click" => Self::Double,
            "right_click" => Self::Right,
            _ => Self::Single,
        }
    }
}

/// Simulate a mouse click at physical screen coordinates `(x, y)` on Windows.
#[cfg(target_os = "windows")]
pub fn perform_click(
    x: i32,
    y: i32,
    kind: ClickKind,
    press_duration_ms: u64,
) -> Result<(), String> {
    use std::thread::sleep;
    use std::time::Duration;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP,
        MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, MOUSEINPUT,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::SetCursorPos;

    let hold = Duration::from_millis(press_duration_ms.max(10));

    let send_button = |down_flag: u32, up_flag: u32| -> Result<(), String> {
        let down = INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx: 0,
                    dy: 0,
                    mouseData: 0,
                    dwFlags: down_flag,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let up = INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx: 0,
                    dy: 0,
                    mouseData: 0,
                    dwFlags: up_flag,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };

        unsafe {
            if SendInput(1, &down, std::mem::size_of::<INPUT>() as i32) != 1 {
                return Err("SendInput mouse down failed".to_string());
            }
            sleep(hold);
            if SendInput(1, &up, std::mem::size_of::<INPUT>() as i32) != 1 {
                return Err("SendInput mouse up failed".to_string());
            }
        }
        Ok(())
    };

    unsafe {
        if SetCursorPos(x, y) == 0 {
            return Err(format!("SetCursorPos failed for ({x}, {y})"));
        }
    }

    match kind {
        ClickKind::Single => send_button(MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP)?,
        ClickKind::Right => send_button(MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP)?,
        ClickKind::Double => {
            send_button(MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP)?;
            sleep(Duration::from_millis(50));
            send_button(MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP)?;
        }
    }

    Ok(())
}

/// Simulate Ctrl+V paste keystroke on Windows using Win32 `SendInput`.
#[cfg(target_os = "windows")]
pub fn send_paste_shortcut() -> Result<(), String> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_CONTROL,
    };

    const VK_V: u16 = 0x56;

    let make_key = |vk: u16, flags: u32| INPUT {
        r#type: INPUT_KEYBOARD,
        Anonymous: INPUT_0 {
            ki: KEYBDINPUT {
                wVk: vk,
                wScan: 0,
                dwFlags: flags,
                time: 0,
                dwExtraInfo: 0,
            },
        },
    };

    let inputs = [
        make_key(VK_CONTROL, 0),
        make_key(VK_V, 0),
        make_key(VK_V, KEYEVENTF_KEYUP),
        make_key(VK_CONTROL, KEYEVENTF_KEYUP),
    ];

    unsafe {
        let sent = SendInput(
            inputs.len() as u32,
            inputs.as_ptr(),
            std::mem::size_of::<INPUT>() as i32,
        );
        if sent != inputs.len() as u32 {
            return Err(format!(
                "SendInput Ctrl+V sent {sent}/{} events",
                inputs.len()
            ));
        }
    }

    Ok(())
}

/// Simulate a mouse click on Linux X11 using `xdotool`.
#[cfg(target_os = "linux")]
pub fn perform_click(
    x: i32,
    y: i32,
    kind: ClickKind,
    _press_duration_ms: u64,
) -> Result<(), String> {
    use std::process::Command;

    ensure_x11_session()?;

    let x_str = x.to_string();
    let y_str = y.to_string();

    let mut cmd = Command::new("xdotool");
    cmd.args(["mousemove", "--sync", &x_str, &y_str]);

    match kind {
        ClickKind::Single => {
            cmd.args(["click", "1"]);
        }
        ClickKind::Double => {
            cmd.args(["click", "--repeat", "2", "--delay", "50", "1"]);
        }
        ClickKind::Right => {
            cmd.args(["click", "3"]);
        }
    }

    let status = cmd
        .status()
        .map_err(|err| format!("Failed to invoke xdotool: {err}"))?;
    if !status.success() {
        return Err(format!("xdotool exited with status: {status}"));
    }

    Ok(())
}

/// Simulate Ctrl+V paste keystroke on Linux X11 using `xdotool`.
#[cfg(target_os = "linux")]
pub fn send_paste_shortcut() -> Result<(), String> {
    use std::process::Command;

    ensure_x11_session()?;

    let status = Command::new("xdotool")
        .args(["key", "--clearmodifiers", "ctrl+v"])
        .status()
        .map_err(|err| format!("Failed to invoke xdotool for Ctrl+V: {err}"))?;

    if !status.success() {
        return Err(format!("xdotool ctrl+v exited with status: {status}"));
    }

    Ok(())
}

#[cfg(target_os = "linux")]
fn ensure_x11_session() -> Result<(), String> {
    let is_wayland_only = std::env::var("XDG_SESSION_TYPE")
        .map(|value| value.eq_ignore_ascii_case("wayland"))
        .unwrap_or(false)
        && std::env::var_os("DISPLAY").is_none();

    if is_wayland_only {
        return Err("OS input simulation requires an X11 display session on Linux".to_string());
    }
    Ok(())
}

/// Fallback stub for unsupported operating systems.
#[cfg(not(any(target_os = "windows", target_os = "linux")))]
pub fn perform_click(
    _x: i32,
    _y: i32,
    _kind: ClickKind,
    _press_duration_ms: u64,
) -> Result<(), String> {
    Err("OS-level mouse click simulation is unsupported on this OS".to_string())
}

/// Fallback stub for unsupported operating systems.
#[cfg(not(any(target_os = "windows", target_os = "linux")))]
pub fn send_paste_shortcut() -> Result<(), String> {
    Err("OS-level Ctrl+V paste simulation is unsupported on this OS".to_string())
}

/// Convenience helper for single left click at `(x, y)`.
pub fn click_at(x: i32, y: i32) -> Result<(), String> {
    perform_click(x, y, ClickKind::Single, 50)
}
