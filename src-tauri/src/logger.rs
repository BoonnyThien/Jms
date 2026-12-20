use std::fs::{create_dir_all, rename, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};

pub const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024; // 5 MiB (max ~10 MiB with jms.log.1)

#[derive(Default)]
struct LogFileState {
    logs_dir: Option<PathBuf>,
    file: Option<File>,
    written_bytes: u64,
}

static LOGGER_STATE: OnceLock<Mutex<LogFileState>> = OnceLock::new();

fn logger_state() -> &'static Mutex<LogFileState> {
    LOGGER_STATE.get_or_init(|| Mutex::new(LogFileState::default()))
}

/// Format Unix epoch milliseconds into ISO-8601 UTC with millisecond precision.
pub fn format_utc_timestamp_ms(epoch_ms: u128) -> String {
    let epoch_secs = (epoch_ms / 1_000) as u64;
    let millis = (epoch_ms % 1_000) as u32;

    let days = (epoch_secs / 86_400) as i64;
    let secs_of_day = epoch_secs % 86_400;
    let hour = secs_of_day / 3_600;
    let minute = (secs_of_day % 3_600) / 60;
    let second = secs_of_day % 60;

    // Civil date from days since 1970-01-01 (Howard Hinnant algorithm).
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if month <= 2 { 1 } else { 0 };

    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

fn sanitize_log_line(message: &str) -> String {
    message.replace(['\r', '\n'], " ")
}

fn open_or_rotate(logs_dir: &Path, state: &mut LogFileState, next_len: u64, max_bytes: u64) {
    let active_path = logs_dir.join("jms.log");
    let rotated_path = logs_dir.join("jms.log.1");

    if state.file.is_some() && state.written_bytes.saturating_add(next_len) > max_bytes {
        state.file = None;
        let _ = rename(&active_path, &rotated_path);
        state.written_bytes = 0;
    }

    if state.file.is_none() {
        let _ = create_dir_all(logs_dir);
        let initial_len = std::fs::metadata(&active_path)
            .map(|m| m.len())
            .unwrap_or(0);
        if initial_len > max_bytes {
            let _ = rename(&active_path, &rotated_path);
            state.written_bytes = 0;
        } else {
            state.written_bytes = initial_len;
        }
        state.file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&active_path)
            .ok();
    }
}

fn append_line_with_rotation(
    logs_dir: &Path,
    state: &mut LogFileState,
    formatted_line: &str,
    max_bytes: u64,
) {
    let line_bytes = (formatted_line.len() as u64).saturating_add(1);
    open_or_rotate(logs_dir, state, line_bytes, max_bytes);

    let write_ok = if let Some(file) = state.file.as_mut() {
        writeln!(file, "{formatted_line}").is_ok()
    } else {
        false
    };

    if write_ok {
        state.written_bytes = state.written_bytes.saturating_add(line_bytes);
        return;
    }

    // Retry once if the cached handle became stale (e.g., folder removed externally).
    state.file = None;
    open_or_rotate(logs_dir, state, line_bytes, max_bytes);
    if let Some(file) = state.file.as_mut() {
        if writeln!(file, "{formatted_line}").is_ok() {
            state.written_bytes = state.written_bytes.saturating_add(line_bytes);
        }
    }
}

/// Resolve and ensure the runtime log file path under `app_data_dir()/logs/jms.log`.
pub fn log_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(guard) = logger_state().lock() {
        if let Some(dir) = guard.logs_dir.as_ref() {
            return Ok(dir.join("jms.log"));
        }
    }

    let base_dir = app
        .path()
        .app_data_dir()
        .map_err(|err| format!("Failed to resolve app data directory: {err}"))?;
    let logs_dir = base_dir.join("logs");
    create_dir_all(&logs_dir)
        .map_err(|err| format!("Failed to create logs directory: {err}"))?;

    if let Ok(mut guard) = logger_state().lock() {
        guard.logs_dir = Some(logs_dir.clone());
    }
    Ok(logs_dir.join("jms.log"))
}

/// Append a timestamped (millisecond UTC) runtime log entry with cached handle & size rotation.
pub fn append_log(app: &AppHandle, level: &str, message: &str) {
    let epoch_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    let timestamp = format_utc_timestamp_ms(epoch_ms);
    let sanitized = sanitize_log_line(message);
    let line = format!("[{timestamp}] [{level}] {sanitized}");

    let Ok(mut guard) = logger_state().lock() else {
        return;
    };

    if guard.logs_dir.is_none() {
        let Ok(base_dir) = app.path().app_data_dir() else {
            return;
        };
        let logs_dir = base_dir.join("logs");
        let _ = create_dir_all(&logs_dir);
        guard.logs_dir = Some(logs_dir);
    }

    let Some(logs_dir) = guard.logs_dir.clone() else {
        return;
    };
    append_line_with_rotation(&logs_dir, &mut guard, &line, MAX_LOG_BYTES);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_utc_timestamp_ms_formats_epoch_and_millis() {
        assert_eq!(format_utc_timestamp_ms(0), "1970-01-01T00:00:00.000Z");
        // 2026-12-20T00:00:00.000Z -> compute exact ms via chrono-free arithmetic check
        let sample_ms: u128 = 1_766_188_800_005; // 2025-12-20T00:00:00.005Z
        assert_eq!(
            format_utc_timestamp_ms(sample_ms),
            "2025-12-20T00:00:00.005Z"
        );
        assert_eq!(
            format_utc_timestamp_ms(sample_ms + 994),
            "2025-12-20T00:00:00.999Z"
        );
    }

    #[test]
    fn append_line_with_rotation_caps_file_size_and_sanitizes_newlines() {
        let ts = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("jms_logger_test_{ts}"));
        create_dir_all(&dir).expect("temp logs dir");
        let mut state = LogFileState::default();

        let sanitized = sanitize_log_line("hello\r\nworld");
        assert_eq!(sanitized, "hello  world");

        let max_bytes = 62;
        append_line_with_rotation(&dir, &mut state, "123456789012345678901234567890", max_bytes);
        append_line_with_rotation(&dir, &mut state, "abcdefghijklmnopqrstuvwxyz1234", max_bytes);
        // Next line exceeds 60 bytes -> triggers rotation to jms.log.1
        append_line_with_rotation(&dir, &mut state, "after-rotation-line", max_bytes);
        state.file = None;

        let active = std::fs::read_to_string(dir.join("jms.log")).expect("active log exists");
        let rotated = std::fs::read_to_string(dir.join("jms.log.1")).expect("rotated log exists");
        assert!(active.contains("after-rotation-line"));
        assert!(rotated.contains("abcdefghijklmnopqrstuvwxyz1234"));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
