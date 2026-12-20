use serde::{Deserialize, Serialize};

/// Centralized input automation timing constants.
/// Paste hold values respect the 30–50 ms reliability floor required by desktop `.exe` targets (e.g., J&T JMS PC).
pub mod timing {
    pub const CLIPBOARD_SETTLE_MS: u64 = 100;
    pub const PRE_KEY_RELEASE_MS: u64 = 10;
    pub const CTRL_HOLD_MS: u64 = 35;
    pub const V_HOLD_MS: u64 = 35;
    pub const POST_COMBO_RELEASE_MS: u64 = 12;
    pub const AFTER_PASTE_KEY_DELAY_MS: u64 = 35;
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub const KEY_MOD_HOLD_MS: u64 = 25;
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub const DOUBLE_CLICK_GAP_MS: u64 = 50;
    pub const CLICK_DEFAULT_HOLD_MS: u64 = 50;
    pub const RECORD_CLICK_PRE_MS: u64 = 30;
    pub const RECORD_CLICK_POST_MS: u64 = 50;
    pub const TYPE_CHAR_HOLD_MS: u64 = 10;
    pub const TYPE_CHAR_GAP_MS: u64 = 10;
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub const RESTORE_FG_POLL_MS: u64 = 8;
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    pub const RESTORE_FG_MAX_MS: u64 = 80;
}

/// Chunk segment emitted by `split_type_chunks` for batched Linux `xdotool type`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TypeChunk {
    Text(String),
    Enter,
    Tab,
}

/// Split text into interruptible chunks at `\n` / `\t` boundaries (capped at `max_chunk_chars`)
/// so Linux `xdotool` types whole codes in 1 process instead of spawning per character.
#[allow(dead_code)]
pub fn split_type_chunks(text: &str, max_chunk_chars: usize) -> Vec<TypeChunk> {
    let limit = max_chunk_chars.max(1);
    let mut chunks = Vec::new();
    let mut buf = String::new();
    let mut buf_chars = 0usize;

    for ch in text.chars() {
        if ch == '\n' {
            if !buf.is_empty() {
                chunks.push(TypeChunk::Text(std::mem::take(&mut buf)));
                buf_chars = 0;
            }
            chunks.push(TypeChunk::Enter);
        } else if ch == '\t' {
            if !buf.is_empty() {
                chunks.push(TypeChunk::Text(std::mem::take(&mut buf)));
                buf_chars = 0;
            }
            chunks.push(TypeChunk::Tab);
        } else {
            buf.push(ch);
            buf_chars += 1;
            if buf_chars >= limit {
                chunks.push(TypeChunk::Text(std::mem::take(&mut buf)));
                buf_chars = 0;
            }
        }
    }

    if !buf.is_empty() {
        chunks.push(TypeChunk::Text(buf));
    }
    chunks
}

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

/// Normalized representation of a single key or modifier+key combination.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedKeyCombo {
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
    pub super_key: bool,
    pub main_key: String,
}

pub fn is_none_key_combo(raw: &str) -> bool {
    let trimmed = raw.trim();
    trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("none")
        || trimmed.eq_ignore_ascii_case("không")
}

fn canonicalize_key_token(token: &str) -> Option<String> {
    let t = token.trim();
    if t.is_empty() {
        return None;
    }

    let lower = t.to_ascii_lowercase();
    let mapped = match lower.as_str() {
        "enter" | "return" | "↵" => "Enter".to_string(),
        "tab" | "⇥" => "Tab".to_string(),
        "space" | "spacebar" | " " => "Space".to_string(),
        "esc" | "escape" => "Escape".to_string(),
        "backspace" | "bksp" => "Backspace".to_string(),
        "del" | "delete" => "Delete".to_string(),
        "ins" | "insert" => "Insert".to_string(),
        "home" => "Home".to_string(),
        "end" => "End".to_string(),
        "pageup" | "pgup" | "prior" => "PageUp".to_string(),
        "pagedown" | "pgdn" | "next" => "PageDown".to_string(),
        "arrowup" | "up" => "ArrowUp".to_string(),
        "arrowdown" | "down" => "ArrowDown".to_string(),
        "arrowleft" | "left" => "ArrowLeft".to_string(),
        "arrowright" | "right" => "ArrowRight".to_string(),
        "capslock" => "CapsLock".to_string(),
        "numlock" => "NumLock".to_string(),
        "printscreen" => "PrintScreen".to_string(),
        "plus" => "=".to_string(),
        "-" | "=" | "[" | "]" | ";" | "'" | "," | "." | "/" | "\\" | "`" => lower,
        _ => {
            if let Some(num) = lower.strip_prefix('f') {
                if let Ok(n) = num.parse::<u8>() {
                    if (1..=24).contains(&n) {
                        return Some(format!("F{n}"));
                    }
                }
            }
            if t.chars().count() == 1 {
                let ch = t.chars().next()?;
                if ch.is_ascii_alphanumeric() {
                    return Some(ch.to_ascii_uppercase().to_string());
                }
            }
            return None;
        }
    };

    Some(mapped)
}

/// Parse an accelerator/combo string such as `"Enter"`, `"Ctrl+V"`, `"Shift+Enter"`, or `"F8"`.
pub fn parse_key_combo(raw: &str) -> Result<ParsedKeyCombo, String> {
    let trimmed = raw.trim();
    if is_none_key_combo(trimmed) {
        return Err("Tổ hợp phím đang để trống".to_string());
    }

    let mut ctrl = false;
    let mut shift = false;
    let mut alt = false;
    let mut super_key = false;
    let mut main_key: Option<String> = None;

    for part in trimmed.split('+') {
        let token = part.trim();
        if token.is_empty() {
            continue;
        }
        match token.to_ascii_lowercase().as_str() {
            "ctrl" | "control" | "commandorcontrol" | "cmdorctrl" => ctrl = true,
            "shift" => shift = true,
            "alt" | "option" => alt = true,
            "super" | "win" | "meta" | "cmd" | "command" => super_key = true,
            _ => {
                let canonical = canonicalize_key_token(token).ok_or_else(|| {
                    format!("Phím không được hỗ trợ: \"{token}\" trong \"{trimmed}\"")
                })?;
                if main_key.is_some() {
                    return Err(format!(
                        "Tổ hợp phím \"{trimmed}\" chứa nhiều hơn một phím chính"
                    ));
                }
                main_key = Some(canonical);
            }
        }
    }

    let Some(key) = main_key else {
        return Err(format!("Tổ hợp phím \"{trimmed}\" thiếu phím chính"));
    };

    Ok(ParsedKeyCombo {
        ctrl,
        shift,
        alt,
        super_key,
        main_key: key,
    })
}

/// Normalize a key combo string for comparison/conflict detection; returns `None` for empty/"None".
#[allow(dead_code)]
pub fn normalize_key_combo(raw: &str) -> Option<String> {
    let parsed = parse_key_combo(raw).ok()?;
    let mut parts = Vec::new();
    if parsed.ctrl {
        parts.push("Ctrl");
    }
    if parsed.alt {
        parts.push("Alt");
    }
    if parsed.shift {
        parts.push("Shift");
    }
    if parsed.super_key {
        parts.push("Super");
    }
    parts.push(&parsed.main_key);
    Some(parts.join("+"))
}

// ═══════════════════════════════════════════════════════════════════════════
// Windows Implementation (`SendInput` + Scan Code + Modifier Safety Guards)
// ═══════════════════════════════════════════════════════════════════════════

#[cfg(target_os = "windows")]
mod os_impl {
    use super::{parse_key_combo, ClickKind, ParsedKeyCombo};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        MapVirtualKeyW, SendInput, VkKeyScanW, INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE,
        KEYBDINPUT, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, MAPVK_VK_TO_VSC,
        MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP,
        MOUSEINPUT, VK_BACK, VK_CONTROL, VK_DELETE, VK_DOWN, VK_END, VK_ESCAPE, VK_F1, VK_HOME,
        VK_INSERT, VK_LCONTROL, VK_LEFT, VK_LMENU, VK_LSHIFT, VK_LWIN, VK_MENU, VK_NEXT,
        VK_OEM_1, VK_OEM_2, VK_OEM_3, VK_OEM_4, VK_OEM_5, VK_OEM_6, VK_OEM_7, VK_OEM_COMMA,
        VK_OEM_MINUS, VK_OEM_PERIOD, VK_OEM_PLUS, VK_PRIOR, VK_RCONTROL, VK_RETURN, VK_RIGHT,
        VK_RMENU, VK_RSHIFT, VK_RWIN, VK_SHIFT, VK_SPACE, VK_TAB, VK_UP,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::SetCursorPos;

    fn make_vk_input(vk: u16, key_up: bool, extended: bool) -> INPUT {
        let scan = unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) } as u16;
        let mut flags = 0u32;
        if extended {
            flags |= KEYEVENTF_EXTENDEDKEY;
        }
        if key_up {
            flags |= KEYEVENTF_KEYUP;
        }
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: scan,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn make_unicode_input(utf16_unit: u16, key_up: bool) -> INPUT {
        let mut flags = KEYEVENTF_UNICODE;
        if key_up {
            flags |= KEYEVENTF_KEYUP;
        }
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: 0,
                    wScan: utf16_unit,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn send_single_input(input: &INPUT, context: &str) -> Result<(), String> {
        let sent = unsafe { SendInput(1, input, std::mem::size_of::<INPUT>() as i32) };
        if sent != 1 {
            return Err(format!("{context}: SendInput failed"));
        }
        Ok(())
    }

    /// Always release all system modifier keys (`Ctrl`, `Shift`, `Alt`, `Win`) to prevent stuck keys.
    pub fn release_all_modifiers() {
        let release_list: [(u16, bool); 11] = [
            (VK_LCONTROL, false),
            (VK_RCONTROL, true),
            (VK_CONTROL, false),
            (VK_LSHIFT, false),
            (VK_RSHIFT, false),
            (VK_SHIFT, false),
            (VK_LMENU, false),
            (VK_RMENU, true),
            (VK_MENU, false),
            (VK_LWIN, true),
            (VK_RWIN, true),
        ];
        let inputs: Vec<INPUT> = release_list
            .iter()
            .map(|&(vk, ext)| make_vk_input(vk, true, ext))
            .collect();
        unsafe {
            let _ = SendInput(
                inputs.len() as u32,
                inputs.as_ptr(),
                std::mem::size_of::<INPUT>() as i32,
            );
        }
    }

    struct WinModifierGuard;
    impl Drop for WinModifierGuard {
        fn drop(&mut self) {
            release_all_modifiers();
        }
    }

    /// If our own overlay currently holds keyboard focus on Windows, restore focus
    /// to the topmost visible external application window directly beneath it.
    pub fn restore_external_foreground_window() -> Result<bool, String> {
        use std::thread::sleep;
        use std::time::Duration;
        use windows_sys::Win32::Foundation::{BOOL, HWND, LPARAM};
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            EnumWindows, GetClassNameW, GetForegroundWindow, GetWindowLongW, GetWindowTextLengthW,
            GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow, GWL_EXSTYLE,
            WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        };

        let own_pid = std::process::id();

        let fg = unsafe { GetForegroundWindow() };
        if !fg.is_null() {
            let mut fg_pid: u32 = 0;
            unsafe {
                GetWindowThreadProcessId(fg, &mut fg_pid);
            }
            if fg_pid != 0 && fg_pid != own_pid {
                return Ok(false);
            }
        }

        struct SearchState {
            own_pid: u32,
            found: HWND,
        }

        unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let state = &mut *(lparam as *mut SearchState);
            if IsWindowVisible(hwnd) == 0 || IsIconic(hwnd) != 0 {
                return 1;
            }

            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, &mut pid);
            if pid == 0 || pid == state.own_pid {
                return 1;
            }

            let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
            if (ex_style & WS_EX_TOOLWINDOW) != 0 || (ex_style & WS_EX_NOACTIVATE) != 0 {
                return 1;
            }

            if GetWindowTextLengthW(hwnd) <= 0 {
                return 1;
            }

            let mut class_buf = [0u16; 128];
            let class_len = GetClassNameW(hwnd, class_buf.as_mut_ptr(), class_buf.len() as i32);
            if class_len > 0 {
                let class_name = String::from_utf16_lossy(&class_buf[..class_len as usize]);
                if matches!(
                    class_name.as_str(),
                    "Shell_TrayWnd"
                        | "Shell_SecondaryTrayWnd"
                        | "Progman"
                        | "WorkerW"
                        | "Windows.UI.Core.CoreWindow"
                ) {
                    return 1;
                }
            }

            state.found = hwnd;
            0
        }

        let mut search = SearchState {
            own_pid,
            found: std::ptr::null_mut(),
        };

        unsafe {
            EnumWindows(Some(enum_proc), &mut search as *mut SearchState as LPARAM);
            if !search.found.is_null() && SetForegroundWindow(search.found) != 0 {
                let start = std::time::Instant::now();
                let max_wait = Duration::from_millis(super::timing::RESTORE_FG_MAX_MS);
                let poll = Duration::from_millis(super::timing::RESTORE_FG_POLL_MS);
                while start.elapsed() < max_wait {
                    if GetForegroundWindow() == search.found {
                        break;
                    }
                    sleep(poll);
                }
                return Ok(true);
            }
        }

        Ok(false)
    }

    fn send_mouse_button(
        down_flag: u32,
        up_flag: u32,
        hold_ms: u64,
        wait_fn: &mut dyn FnMut(u64) -> bool,
    ) -> Result<bool, String> {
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

        send_single_input(&down, "Mouse down")?;
        let continued = wait_fn(hold_ms);
        // Always release mouse button even when cancelled mid-click
        let _ = send_single_input(&up, "Mouse up");
        Ok(continued)
    }

    pub fn perform_click_cancellable(
        x: i32,
        y: i32,
        kind: ClickKind,
        press_duration_ms: u64,
        wait_fn: &mut dyn FnMut(u64) -> bool,
    ) -> Result<bool, String> {
        let hold_ms = press_duration_ms.max(10);

        unsafe {
            if SetCursorPos(x, y) == 0 {
                let os_err = std::io::Error::last_os_error();
                if os_err.raw_os_error() == Some(5) {
                    return Err(format!(
                        "Windows chặn SetCursorPos({x}, {y}) do cửa sổ đích đang chạy quyền Administrator (UIPI). Hãy bấm \"Chạy Admin\"."
                    ));
                }
                return Err(format!("SetCursorPos failed for ({x}, {y}): {os_err}"));
            }
        }

        match kind {
            ClickKind::Single => {
                send_mouse_button(MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, hold_ms, wait_fn)
            }
            ClickKind::Right => {
                send_mouse_button(MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, hold_ms, wait_fn)
            }
            ClickKind::Double => {
                if !send_mouse_button(MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, hold_ms, wait_fn)? {
                    return Ok(false);
                }
                if !wait_fn(super::timing::DOUBLE_CLICK_GAP_MS) {
                    return Ok(false);
                }
                send_mouse_button(MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, hold_ms, wait_fn)
            }
        }
    }

    /// Safe sequential `Ctrl+V`: clear stale modifiers -> Ctrl down -> V down -> V up -> Ctrl up.
    pub fn send_paste_ctrl_v_safe(
        wait_fn: &mut dyn FnMut(u64) -> bool,
    ) -> Result<bool, String> {
        const VK_V: u16 = 0x56;

        release_all_modifiers();
        if !wait_fn(super::timing::PRE_KEY_RELEASE_MS) {
            return Ok(false);
        }

        let _guard = WinModifierGuard;

        send_single_input(&make_vk_input(VK_LCONTROL, false, false), "Ctrl down")?;
        if !wait_fn(super::timing::CTRL_HOLD_MS) {
            return Ok(false);
        }

        send_single_input(&make_vk_input(VK_V, false, false), "V down")?;
        let held_ok = wait_fn(super::timing::V_HOLD_MS);
        let _ = send_single_input(&make_vk_input(VK_V, true, false), "V up");
        if !held_ok {
            return Ok(false);
        }

        let _ = wait_fn(super::timing::POST_COMBO_RELEASE_MS);
        send_single_input(&make_vk_input(VK_LCONTROL, true, false), "Ctrl up")?;
        Ok(true)
    }

    /// Type text character-by-character for desktop apps blocking virtual `Ctrl+V`.
    pub fn type_text_interruptible(
        text: &str,
        wait_fn: &mut dyn FnMut(u64) -> bool,
    ) -> Result<bool, String> {
        release_all_modifiers();
        if !wait_fn(super::timing::PRE_KEY_RELEASE_MS) {
            return Ok(false);
        }

        let _guard = WinModifierGuard;

        for ch in text.chars() {
            if !wait_fn(0) {
                return Ok(false);
            }

            if ch.is_ascii_digit() {
                let vk = ch as u16;
                send_single_input(&make_vk_input(vk, false, false), "Digit down")?;
                let ok = wait_fn(super::timing::TYPE_CHAR_HOLD_MS);
                let _ = send_single_input(&make_vk_input(vk, true, false), "Digit up");
                if !ok {
                    return Ok(false);
                }
            } else if ch.is_ascii_lowercase() {
                let vk = ch.to_ascii_uppercase() as u16;
                send_single_input(&make_vk_input(vk, false, false), "Char down")?;
                let ok = wait_fn(super::timing::TYPE_CHAR_HOLD_MS);
                let _ = send_single_input(&make_vk_input(vk, true, false), "Char up");
                if !ok {
                    return Ok(false);
                }
            } else if ch.is_ascii_uppercase() {
                let vk = ch as u16;
                send_single_input(&make_vk_input(VK_LSHIFT, false, false), "Shift down")?;
                if !wait_fn(super::timing::TYPE_CHAR_HOLD_MS) {
                    return Ok(false);
                }
                send_single_input(&make_vk_input(vk, false, false), "Upper char down")?;
                let ok = wait_fn(super::timing::TYPE_CHAR_HOLD_MS);
                let _ = send_single_input(&make_vk_input(vk, true, false), "Upper char up");
                let _ = send_single_input(&make_vk_input(VK_LSHIFT, true, false), "Shift up");
                if !ok {
                    return Ok(false);
                }
            } else if ch == '\n' {
                send_single_input(&make_vk_input(VK_RETURN, false, false), "Enter down")?;
                let ok = wait_fn(super::timing::TYPE_CHAR_HOLD_MS);
                let _ = send_single_input(&make_vk_input(VK_RETURN, true, false), "Enter up");
                if !ok {
                    return Ok(false);
                }
            } else if ch == '\t' {
                send_single_input(&make_vk_input(VK_TAB, false, false), "Tab down")?;
                let ok = wait_fn(super::timing::TYPE_CHAR_HOLD_MS);
                let _ = send_single_input(&make_vk_input(VK_TAB, true, false), "Tab up");
                if !ok {
                    return Ok(false);
                }
            } else {
                let mut utf16 = [0u16; 2];
                let units = ch.encode_utf16(&mut utf16);
                for &unit in units.iter() {
                    send_single_input(&make_unicode_input(unit, false), "Unicode down")?;
                    let ok = wait_fn(super::timing::TYPE_CHAR_HOLD_MS);
                    let _ = send_single_input(&make_unicode_input(unit, true), "Unicode up");
                    if !ok {
                        return Ok(false);
                    }
                }
            }

            if !wait_fn(super::timing::TYPE_CHAR_GAP_MS) {
                return Ok(false);
            }
        }

        Ok(true)
    }

    fn key_name_to_vk(name: &str) -> Result<(u16, bool), String> {
        let pair = match name {
            "Enter" => (VK_RETURN, false),
            "Tab" => (VK_TAB, false),
            "Space" => (VK_SPACE, false),
            "Escape" => (VK_ESCAPE, false),
            "Backspace" => (VK_BACK, false),
            "Delete" => (VK_DELETE, true),
            "Insert" => (VK_INSERT, true),
            "Home" => (VK_HOME, true),
            "End" => (VK_END, true),
            "PageUp" => (VK_PRIOR, true),
            "PageDown" => (VK_NEXT, true),
            "ArrowUp" => (VK_UP, true),
            "ArrowDown" => (VK_DOWN, true),
            "ArrowLeft" => (VK_LEFT, true),
            "ArrowRight" => (VK_RIGHT, true),
            "-" => (VK_OEM_MINUS, false),
            "=" => (VK_OEM_PLUS, false),
            "[" => (VK_OEM_4, false),
            "]" => (VK_OEM_6, false),
            ";" => (VK_OEM_1, false),
            "'" => (VK_OEM_7, false),
            "," => (VK_OEM_COMMA, false),
            "." => (VK_OEM_PERIOD, false),
            "/" => (VK_OEM_2, false),
            "\\" => (VK_OEM_5, false),
            "`" => (VK_OEM_3, false),
            other => {
                if let Some(num) = other.strip_prefix('F') {
                    if let Ok(n) = num.parse::<u16>() {
                        if (1..=24).contains(&n) {
                            return Ok((VK_F1 + (n - 1), false));
                        }
                    }
                }
                if other.len() == 1 {
                    let b = other.as_bytes()[0];
                    if b.is_ascii_alphanumeric() {
                        return Ok((b.to_ascii_uppercase() as u16, false));
                    }
                    let scanned = unsafe { VkKeyScanW(b as u16) };
                    if scanned != -1 {
                        return Ok(((scanned & 0xFF) as u16, false));
                    }
                }
                return Err(format!("Không ánh xạ được phím \"{other}\" sang Windows VK"));
            }
        };
        Ok(pair)
    }

    pub fn send_key_combo(
        combo: &str,
        hold_ms: u64,
        wait_fn: &mut dyn FnMut(u64) -> bool,
    ) -> Result<bool, String> {
        let ParsedKeyCombo {
            ctrl,
            shift,
            alt,
            super_key,
            main_key,
        } = parse_key_combo(combo)?;
        let (main_vk, main_ext) = key_name_to_vk(&main_key)?;

        release_all_modifiers();
        if !wait_fn(super::timing::PRE_KEY_RELEASE_MS) {
            return Ok(false);
        }

        let _guard = WinModifierGuard;

        let mut mods: Vec<(u16, bool)> = Vec::new();
        if ctrl {
            mods.push((VK_LCONTROL, false));
        }
        if alt {
            mods.push((VK_LMENU, false));
        }
        if shift {
            mods.push((VK_LSHIFT, false));
        }
        if super_key {
            mods.push((VK_LWIN, true));
        }

        for &(vk, ext) in &mods {
            send_single_input(&make_vk_input(vk, false, ext), "Modifier down")?;
        }
        if !mods.is_empty() && !wait_fn(super::timing::KEY_MOD_HOLD_MS) {
            return Ok(false);
        }

        send_single_input(&make_vk_input(main_vk, false, main_ext), "Key down")?;
        let held_ok = wait_fn(hold_ms.clamp(25, 120));
        let _ = send_single_input(&make_vk_input(main_vk, true, main_ext), "Key up");

        if !mods.is_empty() {
            let _ = wait_fn(super::timing::POST_COMBO_RELEASE_MS);
            for &(vk, ext) in mods.iter().rev() {
                let _ = send_single_input(&make_vk_input(vk, true, ext), "Modifier up");
            }
        }

        Ok(held_ok)
    }
}

// ═══════════════════════════════════════════════════════════════════════════
// Linux X11 Implementation (`xdotool`)
// ═══════════════════════════════════════════════════════════════════════════

#[cfg(target_os = "linux")]
mod os_impl {
    use super::{parse_key_combo, ClickKind, ParsedKeyCombo};
    use std::process::Command;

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

    /// Release all common X11 modifier keys so interrupted playback never leaves sticky keys.
    pub fn release_all_modifiers() {
        if ensure_x11_session().is_err() {
            return;
        }
        let _ = Command::new("xdotool")
            .args([
                "keyup",
                "Control_L",
                "Control_R",
                "Shift_L",
                "Shift_R",
                "Alt_L",
                "Alt_R",
                "Super_L",
                "Super_R",
            ])
            .status();
    }

    struct LinuxModifierGuard;
    impl Drop for LinuxModifierGuard {
        fn drop(&mut self) {
            release_all_modifiers();
        }
    }

    fn run_xdotool(args: &[&str]) -> Result<(), String> {
        let status = Command::new("xdotool")
            .args(args)
            .status()
            .map_err(|err| format!("Failed to invoke xdotool: {err}"))?;
        if !status.success() {
            return Err(format!("xdotool exited with status: {status}"));
        }
        Ok(())
    }

    pub fn restore_external_foreground_window() -> Result<bool, String> {
        Ok(false)
    }

    pub fn perform_click_cancellable(
        x: i32,
        y: i32,
        kind: ClickKind,
        _press_duration_ms: u64,
        wait_fn: &mut dyn FnMut(u64) -> bool,
    ) -> Result<bool, String> {
        ensure_x11_session()?;
        if !wait_fn(0) {
            return Ok(false);
        }

        let x_str = x.to_string();
        let y_str = y.to_string();

        let mut cmd = Command::new("xdotool");
        cmd.args(["mousemove", "--sync", &x_str, &y_str]);

        match kind {
            ClickKind::Single => {
                cmd.args(["click", "1"]);
            }
            ClickKind::Double => {
                let gap = super::timing::DOUBLE_CLICK_GAP_MS.to_string();
                cmd.args(["click", "--repeat", "2", "--delay", &gap, "1"]);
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

        Ok(wait_fn(0))
    }

    pub fn send_paste_ctrl_v_safe(
        wait_fn: &mut dyn FnMut(u64) -> bool,
    ) -> Result<bool, String> {
        ensure_x11_session()?;
        release_all_modifiers();
        if !wait_fn(super::timing::PRE_KEY_RELEASE_MS) {
            return Ok(false);
        }

        let _guard = LinuxModifierGuard;
        run_xdotool(&["keydown", "--clearmodifiers", "Control_L"])?;
        if !wait_fn(super::timing::CTRL_HOLD_MS) {
            return Ok(false);
        }

        run_xdotool(&["keydown", "v"])?;
        let held_ok = wait_fn(super::timing::V_HOLD_MS);
        let _ = run_xdotool(&["keyup", "v"]);
        if !held_ok {
            return Ok(false);
        }

        let _ = wait_fn(super::timing::POST_COMBO_RELEASE_MS);
        run_xdotool(&["keyup", "Control_L"])?;
        Ok(true)
    }

    pub fn type_text_interruptible(
        text: &str,
        wait_fn: &mut dyn FnMut(u64) -> bool,
    ) -> Result<bool, String> {
        ensure_x11_session()?;
        release_all_modifiers();
        if !wait_fn(super::timing::PRE_KEY_RELEASE_MS) {
            return Ok(false);
        }

        let _guard = LinuxModifierGuard;
        let delay_str = super::timing::TYPE_CHAR_HOLD_MS.to_string();
        for chunk in super::split_type_chunks(text, 16) {
            if !wait_fn(0) {
                return Ok(false);
            }
            match chunk {
                super::TypeChunk::Enter => {
                    run_xdotool(&["key", "--clearmodifiers", "Return"])?;
                }
                super::TypeChunk::Tab => {
                    run_xdotool(&["key", "--clearmodifiers", "Tab"])?;
                }
                super::TypeChunk::Text(s) => {
                    run_xdotool(&["type", "--clearmodifiers", "--delay", &delay_str, "--", &s])?;
                }
            }
            if !wait_fn(super::timing::TYPE_CHAR_GAP_MS) {
                return Ok(false);
            }
        }
        Ok(true)
    }

    fn key_name_to_keysym(name: &str) -> Result<String, String> {
        let mapped = match name {
            "Enter" => "Return",
            "Tab" => "Tab",
            "Space" => "space",
            "Escape" => "Escape",
            "Backspace" => "BackSpace",
            "Delete" => "Delete",
            "Insert" => "Insert",
            "Home" => "Home",
            "End" => "End",
            "PageUp" => "Prior",
            "PageDown" => "Next",
            "ArrowUp" => "Up",
            "ArrowDown" => "Down",
            "ArrowLeft" => "Left",
            "ArrowRight" => "Right",
            "CapsLock" => "Caps_Lock",
            "NumLock" => "Num_Lock",
            "PrintScreen" => "Print",
            "-" => "minus",
            "=" => "equal",
            "[" => "bracketleft",
            "]" => "bracketright",
            ";" => "semicolon",
            "'" => "apostrophe",
            "," => "comma",
            "." => "period",
            "/" => "slash",
            "\\" => "backslash",
            "`" => "grave",
            other => {
                if other.starts_with('F') && other.len() <= 3 {
                    return Ok(other.to_string());
                }
                if other.len() == 1 && other.as_bytes()[0].is_ascii_alphanumeric() {
                    return Ok(other.to_ascii_lowercase());
                }
                return Err(format!("Không ánh xạ được phím \"{other}\" sang X11 keysym"));
            }
        };
        Ok(mapped.to_string())
    }

    pub fn send_key_combo(
        combo: &str,
        hold_ms: u64,
        wait_fn: &mut dyn FnMut(u64) -> bool,
    ) -> Result<bool, String> {
        ensure_x11_session()?;
        let ParsedKeyCombo {
            ctrl,
            shift,
            alt,
            super_key,
            main_key,
        } = parse_key_combo(combo)?;
        let keysym = key_name_to_keysym(&main_key)?;

        release_all_modifiers();
        if !wait_fn(10) {
            return Ok(false);
        }

        let _guard = LinuxModifierGuard;
        let mut mods: Vec<&str> = Vec::new();
        if ctrl {
            mods.push("Control_L");
        }
        if alt {
            mods.push("Alt_L");
        }
        if shift {
            mods.push("Shift_L");
        }
        if super_key {
            mods.push("Super_L");
        }

        for m in &mods {
            run_xdotool(&["keydown", m])?;
        }
        if !mods.is_empty() && !wait_fn(25) {
            return Ok(false);
        }

        run_xdotool(&["keydown", &keysym])?;
        let held_ok = wait_fn(hold_ms.clamp(25, 120));
        let _ = run_xdotool(&["keyup", &keysym]);

        if !mods.is_empty() {
            let _ = wait_fn(15);
            for m in mods.iter().rev() {
                let _ = run_xdotool(&["keyup", m]);
            }
        }

        Ok(held_ok)
    }
}

#[cfg(not(any(target_os = "windows", target_os = "linux")))]
mod os_impl {
    use super::ClickKind;

    pub fn release_all_modifiers() {}

    pub fn restore_external_foreground_window() -> Result<bool, String> {
        Ok(false)
    }

    pub fn perform_click_cancellable(
        _x: i32,
        _y: i32,
        _kind: ClickKind,
        _press_duration_ms: u64,
        _wait_fn: &mut dyn FnMut(u64) -> bool,
    ) -> Result<bool, String> {
        Err("OS-level mouse click simulation is unsupported on this OS".to_string())
    }

    pub fn send_paste_ctrl_v_safe(
        _wait_fn: &mut dyn FnMut(u64) -> bool,
    ) -> Result<bool, String> {
        Err("OS-level Ctrl+V paste simulation is unsupported on this OS".to_string())
    }

    pub fn type_text_interruptible(
        _text: &str,
        _wait_fn: &mut dyn FnMut(u64) -> bool,
    ) -> Result<bool, String> {
        Err("OS-level text typing simulation is unsupported on this OS".to_string())
    }

    pub fn send_key_combo(
        _combo: &str,
        _hold_ms: u64,
        _wait_fn: &mut dyn FnMut(u64) -> bool,
    ) -> Result<bool, String> {
        Err("OS-level key simulation is unsupported on this OS".to_string())
    }
}

pub use os_impl::{
    perform_click_cancellable, release_all_modifiers, restore_external_foreground_window,
    send_key_combo, send_paste_ctrl_v_safe, type_text_interruptible,
};

/// Convenience helper for recording pass-through clicks.
pub fn click_at(x: i32, y: i32) -> Result<(), String> {
    let mut never_cancel = |ms: u64| -> bool {
        if ms > 0 {
            std::thread::sleep(std::time::Duration::from_millis(ms));
        }
        true
    };
    let _ = perform_click_cancellable(
        x,
        y,
        ClickKind::Single,
        timing::CLICK_DEFAULT_HOLD_MS,
        &mut never_cancel,
    )?;
    Ok(())
}

/// Convenience helper for manual "Copy & Paste next" action outside playback loop.
#[allow(dead_code)]
pub fn send_paste_shortcut() -> Result<(), String> {
    let mut never_cancel = |ms: u64| -> bool {
        if ms > 0 {
            std::thread::sleep(std::time::Duration::from_millis(ms));
        }
        true
    };
    let _ = send_paste_ctrl_v_safe(&mut never_cancel)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_single_and_combo_keys() {
        let enter = parse_key_combo("enter").expect("enter should parse");
        assert_eq!(enter.main_key, "Enter");
        assert!(!enter.ctrl && !enter.shift);

        let combo = parse_key_combo("Ctrl + Shift + Enter").expect("combo should parse");
        assert!(combo.ctrl && combo.shift && !combo.alt);
        assert_eq!(combo.main_key, "Enter");

        assert_eq!(
            normalize_key_combo("control+v").as_deref(),
            Some("Ctrl+V")
        );
        assert!(is_none_key_combo("Không"));
        assert!(is_none_key_combo("None"));
        assert!(parse_key_combo("F12").is_ok());
    }

    #[test]
    fn timing_constants_respect_safe_paste_floor() {
        assert!((30..=50).contains(&timing::CTRL_HOLD_MS));
        assert!((30..=50).contains(&timing::V_HOLD_MS));
        assert!(timing::CLIPBOARD_SETTLE_MS >= 80);
        assert!(timing::RESTORE_FG_POLL_MS < timing::RESTORE_FG_MAX_MS);
    }

    #[test]
    fn split_type_chunks_preserves_newlines_tabs_and_chunk_limit() {
        let chunks = split_type_chunks("812345678901\tOK\n12345678901234567890", 16);
        assert_eq!(
            chunks,
            vec![
                TypeChunk::Text("812345678901".to_string()),
                TypeChunk::Tab,
                TypeChunk::Text("OK".to_string()),
                TypeChunk::Enter,
                TypeChunk::Text("1234567890123456".to_string()),
                TypeChunk::Text("7890".to_string()),
            ]
        );
    }
}
