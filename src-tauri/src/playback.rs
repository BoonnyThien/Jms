use crate::input::{self, ClickKind};
use crate::logger;
use crate::storage::{self, CodeQueueState};
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, WebviewWindow};
use tauri_plugin_clipboard_manager::ClipboardExt;

fn default_action() -> String {
    "single_click".to_string()
}

fn default_delay() -> u64 {
    500
}

fn default_press_duration() -> u64 {
    60
}

fn default_key_combo() -> String {
    "Enter".to_string()
}

fn default_paste_mode() -> String {
    "ctrl_v_safe".to_string()
}

fn default_after_paste_key() -> String {
    "Enter".to_string()
}

/// A single step in a recorded or edited macro sequence.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct MacroStep {
    pub step: usize,
    pub name: String,
    #[serde(default = "default_action")]
    pub action: String,
    pub x: i32,
    pub y: i32,
    #[serde(default = "default_delay")]
    pub delay: u64,
    #[serde(default = "default_press_duration", alias = "press_duration")]
    pub press_duration: u64,
    #[serde(default = "default_key_combo", alias = "key_combo")]
    pub key_combo: String,
    #[serde(default = "default_paste_mode", alias = "paste_mode")]
    pub paste_mode: String,
    #[serde(default = "default_after_paste_key", alias = "after_paste_key")]
    pub after_paste_key: String,
}

impl Default for MacroStep {
    fn default() -> Self {
        Self {
            step: 0,
            name: String::new(),
            action: default_action(),
            x: 0,
            y: 0,
            delay: default_delay(),
            press_duration: default_press_duration(),
            key_combo: default_key_combo(),
            paste_mode: default_paste_mode(),
            after_paste_key: default_after_paste_key(),
        }
    }
}

/// Explicit 3-state playback lifecycle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PlaybackStatus {
    Idle,
    Running,
    Paused,
}

/// Playback progress payload emitted to the frontend.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackProgress {
    pub current: usize,
    pub total: usize,
    pub run_id: u64,
}

/// Playback state transition payload emitted to the frontend.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackStateEvent {
    pub status: PlaybackStatus,
    pub run_id: u64,
}

/// Playback completion payload emitted to the frontend.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackDoneEvent {
    pub run_id: u64,
}

/// Playback error payload emitted to the frontend.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaybackErrorEvent {
    pub message: String,
    pub run_id: u64,
}

/// Live code-queue update payload emitted during Code Paste mode.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CodeQueueUpdate {
    pub list1: Vec<String>,
    pub list2: Vec<String>,
    pub initial_batch: Vec<String>,
    pub active_code: Option<String>,
}

struct PlaybackInner {
    status: PlaybackStatus,
    active_run_id: u64,
    worker_running: bool,
    stop_requested: bool,
    sequence: Vec<MacroStep>,
    repeat_after_cycle: bool,
}

impl Default for PlaybackInner {
    fn default() -> Self {
        Self {
            status: PlaybackStatus::Idle,
            active_run_id: 0,
            worker_running: false,
            stop_requested: false,
            sequence: Vec::new(),
            repeat_after_cycle: false,
        }
    }
}

/// Coordinates playback state transitions, monotonic `run_id` cancellation,
/// and instant `Condvar` wakeup on Pause / Resume / Emergency Stop.
#[derive(Default)]
pub struct PlaybackCoordinator {
    inner: Mutex<PlaybackInner>,
    cv: Condvar,
}

impl PlaybackCoordinator {
    pub fn status(&self) -> PlaybackStatus {
        self.inner
            .lock()
            .unwrap_or_else(|err| err.into_inner())
            .status
    }

    pub fn begin_run(&self, sequence: Vec<MacroStep>, repeat_after_cycle: bool) -> Option<u64> {
        let mut guard = self.inner.lock().unwrap_or_else(|err| err.into_inner());
        if guard.status != PlaybackStatus::Idle {
            return None;
        }

        // Wait briefly if a just-stopped worker is finishing modifier cleanup (< 250ms).
        let deadline = Instant::now() + Duration::from_millis(250);
        while guard.worker_running {
            let remaining = deadline.checked_duration_since(Instant::now())?;
            if remaining.is_zero() {
                return None;
            }
            let (next_guard, _) = self
                .cv
                .wait_timeout(guard, remaining)
                .unwrap_or_else(|err| err.into_inner());
            guard = next_guard;
        }

        if guard.status != PlaybackStatus::Idle {
            return None;
        }

        guard.active_run_id = guard.active_run_id.wrapping_add(1).max(1);
        let run_id = guard.active_run_id;
        guard.status = PlaybackStatus::Running;
        guard.worker_running = true;
        guard.stop_requested = false;
        guard.sequence = sequence;
        guard.repeat_after_cycle = repeat_after_cycle;
        Some(run_id)
    }

    pub fn pause_run(&self) -> Option<u64> {
        let mut guard = self.inner.lock().unwrap_or_else(|err| err.into_inner());
        if guard.status != PlaybackStatus::Running {
            return None;
        }
        guard.status = PlaybackStatus::Paused;
        let run_id = guard.active_run_id;
        self.cv.notify_all();
        Some(run_id)
    }

    pub fn resume_run(
        &self,
        updated_sequence: Option<Vec<MacroStep>>,
        updated_repeat: Option<bool>,
    ) -> Option<u64> {
        let mut guard = self.inner.lock().unwrap_or_else(|err| err.into_inner());
        if guard.status != PlaybackStatus::Paused {
            return None;
        }
        if let Some(seq) = updated_sequence {
            if !seq.is_empty() {
                guard.sequence = seq;
            }
        }
        if let Some(repeat) = updated_repeat {
            guard.repeat_after_cycle = repeat;
        }
        guard.status = PlaybackStatus::Running;
        let run_id = guard.active_run_id;
        self.cv.notify_all();
        Some(run_id)
    }

    pub fn stop_run(&self) -> (bool, u64) {
        let mut guard = self.inner.lock().unwrap_or_else(|err| err.into_inner());
        let old_run_id = guard.active_run_id;
        let was_active = guard.status != PlaybackStatus::Idle || guard.worker_running;
        guard.stop_requested = true;
        guard.status = PlaybackStatus::Idle;
        guard.active_run_id = guard.active_run_id.wrapping_add(1).max(1);
        self.cv.notify_all();
        (was_active, old_run_id)
    }

    pub fn pause_from_step(&self, run_id: u64) -> bool {
        let mut guard = self.inner.lock().unwrap_or_else(|err| err.into_inner());
        if guard.active_run_id != run_id || guard.stop_requested {
            return false;
        }
        guard.status = PlaybackStatus::Paused;
        self.cv.notify_all();
        true
    }

    pub fn step_at(&self, run_id: u64, index: usize) -> Option<(MacroStep, usize)> {
        let guard = self.inner.lock().unwrap_or_else(|err| err.into_inner());
        if guard.active_run_id != run_id || guard.stop_requested {
            return None;
        }
        let total = guard.sequence.len();
        guard.sequence.get(index).cloned().map(|step| (step, total))
    }

    pub fn repeat_after_cycle(&self, run_id: u64) -> bool {
        let guard = self.inner.lock().unwrap_or_else(|err| err.into_inner());
        guard.active_run_id == run_id && !guard.stop_requested && guard.repeat_after_cycle
    }

    /// Wait while paused or sleep `duration_ms` with instant cancellation via `Condvar`.
    pub fn wait_or_sleep(&self, run_id: u64, duration_ms: u64) -> bool {
        let mut guard = self.inner.lock().unwrap_or_else(|err| err.into_inner());
        let mut remaining = Duration::from_millis(duration_ms);

        loop {
            if guard.active_run_id != run_id || guard.stop_requested {
                return false;
            }

            while guard.status == PlaybackStatus::Paused {
                if guard.active_run_id != run_id || guard.stop_requested {
                    return false;
                }
                guard = self.cv.wait(guard).unwrap_or_else(|err| err.into_inner());
            }

            if guard.active_run_id != run_id || guard.stop_requested {
                return false;
            }

            if remaining.is_zero() {
                return true;
            }

            let started = Instant::now();
            let (next_guard, _) = self
                .cv
                .wait_timeout(guard, remaining)
                .unwrap_or_else(|err| err.into_inner());
            guard = next_guard;
            remaining = remaining.saturating_sub(started.elapsed());
        }
    }

    /// Mark worker finished; returns `true` only if this worker still owns `active_run_id`.
    pub fn finish_worker(&self, run_id: u64) -> bool {
        let mut guard = self.inner.lock().unwrap_or_else(|err| err.into_inner());
        guard.worker_running = false;
        let is_owner = guard.active_run_id == run_id;
        if is_owner {
            guard.status = PlaybackStatus::Idle;
            guard.stop_requested = false;
        }
        self.cv.notify_all();
        is_owner
    }
}

/// RAII cleanup guard (Rust equivalent of `try/finally`) guaranteeing modifier keys
/// are released and overlay/state cleanup runs on normal completion, error, or abort.
struct WorkerCleanupGuard {
    app: AppHandle,
    window: WebviewWindow,
    coordinator: Arc<PlaybackCoordinator>,
    run_id: u64,
}

impl Drop for WorkerCleanupGuard {
    fn drop(&mut self) {
        input::release_all_modifiers();
        let should_emit_idle = self.coordinator.finish_worker(self.run_id);
        let _ = self.window.set_ignore_cursor_events(true);
        if should_emit_idle {
            logger::append_log(&self.app, "INFO", &format!("Playback finished (runId={})", self.run_id));
            let _ = self.app.emit(
                "playback-state",
                PlaybackStateEvent {
                    status: PlaybackStatus::Idle,
                    run_id: self.run_id,
                },
            );
            let _ = self.app.emit(
                "playback-done",
                PlaybackDoneEvent { run_id: self.run_id },
            );
        }
    }
}

pub fn cycle_queue_if_needed(queue: &mut CodeQueueState) -> bool {
    if queue.list1.is_empty() && !queue.list2.is_empty() {
        queue.list1 = std::mem::take(&mut queue.list2);
        return true;
    }
    false
}

#[allow(clippy::too_many_arguments)]
pub fn spawn_playback_worker(
    app: AppHandle,
    window: WebviewWindow,
    coordinator: Arc<PlaybackCoordinator>,
    shared_queue: Arc<Mutex<CodeQueueState>>,
    is_recording: Arc<AtomicBool>,
    sequence: Vec<MacroStep>,
    run_mode: String,
    code_queue: CodeQueueState,
    repeat_after_cycle: bool,
) -> Result<bool, String> {
    if sequence.is_empty() || is_recording.load(Ordering::SeqCst) {
        return Ok(false);
    }

    let total_steps = sequence.len();
    let Some(run_id) = coordinator.begin_run(sequence, repeat_after_cycle) else {
        return Ok(false);
    };

    let is_code_mode = run_mode == "code_paste";
    let mut initial_snapshot_update: Option<CodeQueueUpdate> = None;

    if let Ok(mut guard) = shared_queue.lock() {
        *guard = code_queue;
        if is_code_mode {
            storage::snapshot_initial_batch(&mut guard, true);
            let _ = storage::save_code_queue(&app, &guard);
            initial_snapshot_update = Some(CodeQueueUpdate {
                list1: guard.list1.clone(),
                list2: guard.list2.clone(),
                initial_batch: guard.initial_batch.clone(),
                active_code: None,
            });
        }
    }

    if let Some(update) = initial_snapshot_update {
        let _ = app.emit("code-queue-updated", update);
    }

    let _ = window.set_ignore_cursor_events(true);

    logger::append_log(
        &app,
        "INFO",
        &format!("Playback started (runId={run_id}, mode={run_mode}, steps={total_steps})"),
    );
    let _ = app.emit(
        "playback-state",
        PlaybackStateEvent {
            status: PlaybackStatus::Running,
            run_id,
        },
    );

    std::thread::spawn(move || {
        let _guard = WorkerCleanupGuard {
            app: app.clone(),
            window: window.clone(),
            coordinator: Arc::clone(&coordinator),
            run_id,
        };

        let emit_error = |msg: String| {
            let _ = app.emit(
                "playback-error",
                PlaybackErrorEvent {
                    message: msg,
                    run_id,
                },
            );
        };

        'cycle: loop {
            if !coordinator.wait_or_sleep(run_id, 0) {
                break;
            }

            let mut consumed_code_in_pass = false;
            let mut idx = 0usize;

            loop {
                if !coordinator.wait_or_sleep(run_id, 0) {
                    break 'cycle;
                }

                let Some((step, total)) = coordinator.step_at(run_id, idx) else {
                    break;
                };

                let _ = app.emit(
                    "playback-step",
                    PlaybackProgress {
                        current: idx + 1,
                        total,
                        run_id,
                    },
                );

                if idx > 0 && !coordinator.wait_or_sleep(run_id, step.delay) {
                    break 'cycle;
                }

                if !coordinator.wait_or_sleep(run_id, 0) {
                    break 'cycle;
                }

                // Re-read step in case the user edited or reordered steps while paused mid-delay.
                let Some((step, total)) = coordinator.step_at(run_id, idx) else {
                    break;
                };
                let _ = app.emit(
                    "playback-step",
                    PlaybackProgress {
                        current: idx + 1,
                        total,
                        run_id,
                    },
                );

                let mut wait_fn = |ms: u64| -> bool { coordinator.wait_or_sleep(run_id, ms) };

                match step.action.as_str() {
                    "pause_macro" => {
                        if !coordinator.pause_from_step(run_id) {
                            break 'cycle;
                        }
                        let _ = app.emit(
                            "playback-state",
                            PlaybackStateEvent {
                                status: PlaybackStatus::Paused,
                                run_id,
                            },
                        );
                        logger::append_log(
                            &app,
                            "INFO",
                            &format!("Playback paused at step {} (runId={run_id})", idx + 1),
                        );
                        if !coordinator.wait_or_sleep(run_id, 0) {
                            break 'cycle;
                        }
                    }
                    "key_press" => {
                        let combo = if input::is_none_key_combo(&step.key_combo) {
                            "Enter".to_string()
                        } else {
                            step.key_combo.clone()
                        };
                        match input::send_key_combo(&combo, step.press_duration.max(35), &mut wait_fn)
                        {
                            Ok(true) => {}
                            Ok(false) => break 'cycle,
                            Err(err) => {
                                logger::append_log(
                                    &app,
                                    "ERROR",
                                    &format!("Key press \"{combo}\" failed at step {}: {err}", idx + 1),
                                );
                                emit_error(err);
                                break 'cycle;
                            }
                        }
                    }
                    "paste_next_code" => {
                        if !is_code_mode {
                            idx += 1;
                            continue;
                        }

                        let next_code = match shared_queue.lock() {
                            Ok(mut guard) => {
                                if guard.list1.is_empty() {
                                    None
                                } else {
                                    Some(guard.list1.remove(0))
                                }
                            }
                            Err(_) => None,
                        };

                        let Some(code) = next_code else {
                            break;
                        };

                        if step.x != 0 || step.y != 0 {
                            match input::perform_click_cancellable(
                                step.x,
                                step.y,
                                ClickKind::Single,
                                step.press_duration,
                                &mut wait_fn,
                            ) {
                                Ok(true) => {
                                    if !wait_fn(100) {
                                        if let Ok(mut guard) = shared_queue.lock() {
                                            guard.list1.insert(0, code);
                                        }
                                        break 'cycle;
                                    }
                                }
                                Ok(false) => {
                                    if let Ok(mut guard) = shared_queue.lock() {
                                        guard.list1.insert(0, code);
                                    }
                                    break 'cycle;
                                }
                                Err(err) => {
                                    if let Ok(mut guard) = shared_queue.lock() {
                                        guard.list1.insert(0, code);
                                    }
                                    logger::append_log(
                                        &app,
                                        "ERROR",
                                        &format!(
                                            "Pre-paste focus click ({}, {}) failed at step {}: {err}",
                                            step.x,
                                            step.y,
                                            idx + 1
                                        ),
                                    );
                                    emit_error(err);
                                    break 'cycle;
                                }
                            }
                        } else {
                            let _ = input::restore_external_foreground_window();
                        }

                        let paste_ok = if step.paste_mode == "type_text" {
                            input::type_text_interruptible(&code, &mut wait_fn)
                        } else {
                            if let Err(err) = app.clipboard().write_text(code.clone()) {
                                if let Ok(mut guard) = shared_queue.lock() {
                                    guard.list1.insert(0, code);
                                }
                                let err_msg = err.to_string();
                                logger::append_log(
                                    &app,
                                    "ERROR",
                                    &format!(
                                        "Clipboard write failed at step {}: {err_msg}",
                                        idx + 1
                                    ),
                                );
                                emit_error(err_msg);
                                break 'cycle;
                            }

                            if !wait_fn(100) {
                                // Restore code to front of List 1 if cancelled before pasting
                                if let Ok(mut guard) = shared_queue.lock() {
                                    guard.list1.insert(0, code);
                                }
                                break 'cycle;
                            }

                            input::send_paste_ctrl_v_safe(&mut wait_fn)
                        };

                        match paste_ok {
                            Ok(true) => {}
                            Ok(false) => {
                                if let Ok(mut guard) = shared_queue.lock() {
                                    guard.list1.insert(0, code);
                                }
                                break 'cycle;
                            }
                            Err(err) => {
                                if let Ok(mut guard) = shared_queue.lock() {
                                    guard.list1.insert(0, code);
                                }
                                logger::append_log(
                                    &app,
                                    "ERROR",
                                    &format!(
                                        "Paste ({}) failed at step {}: {err}",
                                        step.paste_mode,
                                        idx + 1
                                    ),
                                );
                                emit_error(err);
                                break 'cycle;
                            }
                        }

                        consumed_code_in_pass = true;

                        if let Ok(mut guard) = shared_queue.lock() {
                            guard.list2.push(code.clone());
                            let _ = storage::save_code_queue(&app, &guard);
                            let _ = app.emit(
                                "code-queue-updated",
                                CodeQueueUpdate {
                                    list1: guard.list1.clone(),
                                    list2: guard.list2.clone(),
                                    initial_batch: guard.initial_batch.clone(),
                                    active_code: Some(code),
                                },
                            );
                        }

                        if !input::is_none_key_combo(&step.after_paste_key) {
                            if !wait_fn(40) {
                                break 'cycle;
                            }
                            match input::send_key_combo(
                                &step.after_paste_key,
                                40,
                                &mut wait_fn,
                            ) {
                                Ok(true) => {}
                                Ok(false) => break 'cycle,
                                Err(err) => {
                                    logger::append_log(
                                        &app,
                                        "ERROR",
                                        &format!(
                                            "After-paste key \"{}\" failed at step {}: {err}",
                                            step.after_paste_key,
                                            idx + 1
                                        ),
                                    );
                                    emit_error(err);
                                    break 'cycle;
                                }
                            }
                        }
                    }
                    other_action => {
                        let _ = window.set_ignore_cursor_events(true);
                        let kind = ClickKind::from_action(other_action);
                        match input::perform_click_cancellable(
                            step.x,
                            step.y,
                            kind,
                            step.press_duration,
                            &mut wait_fn,
                        ) {
                            Ok(true) => {}
                            Ok(false) => break 'cycle,
                            Err(err) => {
                                logger::append_log(
                                    &app,
                                    "ERROR",
                                    &format!("Playback click failed at step {}: {err}", idx + 1),
                                );
                                emit_error(err);
                                break 'cycle;
                            }
                        }
                    }
                }

                idx += 1;
            }

            if !is_code_mode {
                break;
            }

            let repeat_enabled = coordinator.repeat_after_cycle(run_id);
            let mut should_continue = false;
            if let Ok(mut guard) = shared_queue.lock() {
                if !guard.list1.is_empty() && consumed_code_in_pass {
                    should_continue = true;
                } else if cycle_queue_if_needed(&mut guard) {
                    let count = guard.list1.len();
                    let _ = storage::save_code_queue(&app, &guard);
                    let _ = app.emit(
                        "code-queue-updated",
                        CodeQueueUpdate {
                            list1: guard.list1.clone(),
                            list2: guard.list2.clone(),
                            initial_batch: guard.initial_batch.clone(),
                            active_code: None,
                        },
                    );
                    logger::append_log(
                        &app,
                        "INFO",
                        &format!("Code cycle completed: moved {count} codes from List 2 to List 1"),
                    );
                    should_continue = repeat_enabled && consumed_code_in_pass;
                }
            }

            if !should_continue || !coordinator.wait_or_sleep(run_id, 250) {
                break;
            }
        }
    });

    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn coordinator_cancels_sleep_immediately_and_isolates_run_ids() {
        let coord = Arc::new(PlaybackCoordinator::default());
        let run1 = coord
            .begin_run(vec![MacroStep::default()], false)
            .expect("first run starts");
        assert_eq!(coord.status(), PlaybackStatus::Running);

        let coord_clone = Arc::clone(&coord);
        let t0 = Instant::now();
        let handle = std::thread::spawn(move || coord_clone.wait_or_sleep(run1, 5_000));

        std::thread::sleep(Duration::from_millis(30));
        let (was_active, stopped_id) = coord.stop_run();
        assert!(was_active);
        assert_eq!(stopped_id, run1);

        let res = handle.join().expect("thread should join");
        assert!(!res);
        assert!(t0.elapsed() < Duration::from_millis(500));

        // Stale worker finishing run1 must NOT overwrite a newer state
        assert!(!coord.finish_worker(run1));
    }

    #[test]
    fn pause_and_resume_with_updated_steps() {
        let coord = PlaybackCoordinator::default();
        let run_id = coord
            .begin_run(vec![MacroStep::default()], false)
            .expect("run starts");
        assert_eq!(coord.pause_run(), Some(run_id));
        assert_eq!(coord.status(), PlaybackStatus::Paused);

        let mut edited = MacroStep::default();
        edited.delay = 123;
        edited.action = "key_press".into();
        edited.key_combo = "Tab".into();

        assert_eq!(coord.resume_run(Some(vec![edited]), Some(true)), Some(run_id));
        assert_eq!(coord.status(), PlaybackStatus::Running);
        let (step, total) = coord.step_at(run_id, 0).expect("step exists");
        assert_eq!(total, 1);
        assert_eq!(step.delay, 123);
        assert_eq!(step.key_combo, "Tab");
        assert!(coord.repeat_after_cycle(run_id));
    }
}
