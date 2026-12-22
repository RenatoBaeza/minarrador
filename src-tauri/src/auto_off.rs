//! Auto-off: shuts the PC down after a time picked in the window.
//!
//! One timer at a time, held in memory only — quitting Minarrador or restarting
//! the PC forgets it. The deadline is wall-clock time, and the machine is kept
//! from idling to sleep while it runs. A deadline that passed while the lid was
//! closed is dropped, not honoured late: nobody opens a laptop to have it turn
//! itself off. A recording in progress is sealed before Windows is asked.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::core::{core, Phase};
use crate::recording::{finalize_recording, write_resume_note};
use crate::types::{AutoOffState, Outcome};
use crate::ui::refresh_tray;
use crate::win::SleepBlocker;
use crate::windowing::{emit_library, notify, show_library};
use crate::{log_error, log_info};

/// A day is as far ahead as the timer goes.
pub const MAX_MINUTES: u32 = 24 * 60;
/// Minutes before the end at which a notification says so, soonest first.
const WARN_MINUTES: [u32; 2] = [1, 5];
/// This late means the machine was asleep at the deadline.
const MISSED_SECONDS: f64 = 60.0;

pub struct AutoOff {
    id: u64,
    ends_at: SystemTime,
    minutes: u32,
    warned: u32,
    _awake: SleepBlocker,
}

#[derive(Debug, PartialEq, Eq)]
enum Step {
    Wait,
    Warn(u32),
    Fire,
    Missed,
}

/// What a timer of `minutes` with `left` seconds to go should do now, having
/// last warned at `warned` minutes (`u32::MAX` for never).
fn step(left: f64, minutes: u32, warned: u32) -> Step {
    if left < -MISSED_SECONDS {
        return Step::Missed;
    }
    if left <= 0.0 {
        return Step::Fire;
    }
    WARN_MINUTES
        .into_iter()
        .find(|&m| left <= f64::from(m * 60))
        .filter(|&m| m < minutes && m < warned)
        .map_or(Step::Wait, Step::Warn)
}

fn seconds_left(ends_at: SystemTime) -> f64 {
    match ends_at.duration_since(SystemTime::now()) {
        Ok(left) => left.as_secs_f64(),
        Err(past) => -past.duration().as_secs_f64(),
    }
}

pub fn state() -> AutoOffState {
    let s = core().state();
    match &s.auto_off {
        Some(t) => AutoOffState {
            ends_at: t.ends_at.duration_since(UNIX_EPOCH).ok().map(|d| d.as_millis() as u64),
            minutes: t.minutes,
        },
        None => AutoOffState::default(),
    }
}

/// The time the PC goes off, for the tray; empty when no timer is set.
pub fn label() -> String {
    core()
        .state()
        .auto_off
        .as_ref()
        .map(|t| chrono::DateTime::<chrono::Local>::from(t.ends_at).format("%-I:%M %p").to_string())
        .unwrap_or_default()
}

fn changed() {
    emit_library("autooff:changed", state());
    refresh_tray();
}

/// Starts the timer, replacing one already running.
pub fn start(minutes: u32) -> Outcome {
    if !(1..=MAX_MINUTES).contains(&minutes) {
        return Outcome::no("Pick a time between 1 minute and 24 hours.");
    }
    // Asked for now, so a refusal is heard by whoever set the timer.
    if let Err(e) = crate::win::allow_power_off() {
        log_error!("auto-off refused: {e}");
        return Outcome::no("Windows does not allow this account to shut the PC down.");
    }
    let id = {
        let mut s = core().state();
        s.auto_off_generation += 1;
        let id = s.auto_off_generation;
        s.auto_off = Some(AutoOff {
            id,
            ends_at: SystemTime::now() + Duration::from_secs(u64::from(minutes) * 60),
            minutes,
            warned: u32::MAX,
            _awake: SleepBlocker::start(),
        });
        id
    };
    log_info!("auto-off set for {minutes} minutes from now");
    changed();
    tauri::async_runtime::spawn(run(id));
    Outcome::ok()
}

pub fn cancel() {
    if core().state().auto_off.take().is_some() {
        log_info!("auto-off cancelled");
        changed();
    }
}

async fn run(id: u64) {
    loop {
        tokio::time::sleep(Duration::from_secs(1)).await;
        // Decided under the lock, so a cancel lands either before the timer
        // fires or not at all.
        let next = {
            let mut s = core().state();
            let Some(t) = s.auto_off.as_mut().filter(|t| t.id == id) else { return };
            let next = step(seconds_left(t.ends_at), t.minutes, t.warned);
            match next {
                Step::Warn(m) => t.warned = m,
                Step::Fire | Step::Missed => s.auto_off = None,
                Step::Wait => {}
            }
            next
        };
        match next {
            Step::Wait => {}
            Step::Warn(m) => notify(
                &format!("Shutting down in {m} minute{}", if m == 1 { "" } else { "s" }),
                "Save your work: apps will be closed and anything unsaved is lost. Click to open Minarrador, where you can cancel.",
                Some(Box::new(|| show_library(Some("autooff")))),
            ),
            Step::Missed => {
                changed();
                notify("Auto-off cancelled", "The PC was asleep when the time ran out, so it was left on.", None);
                return;
            }
            Step::Fire => {
                changed();
                fire().await;
                return;
            }
        }
    }
}

async fn fire() {
    log_info!("auto-off: shutting the PC down");
    let c = core();
    if let Some((dir, _)) = finalize_recording().await {
        write_resume_note(&dir, "Auto-off shut the PC down while this meeting was still recording, so the audio was saved but the notes were never generated.");
    }
    // Someone else pressed Stop a moment ago: let them finish sealing the file.
    for _ in 0..50 {
        if c.state().phase != Phase::Recording {
            break;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    if cfg!(debug_assertions) && std::env::var_os("MINARRADOR_AUTO_OFF_DRY_RUN").is_some() {
        log_info!("auto-off: dry run, the PC stays on");
        notify("Auto-off (dry run)", "The PC would have shut down now.", None);
        return;
    }
    if let Err(e) = crate::win::power_off() {
        log_error!("auto-off failed: {e}");
        notify("Could not shut down", "Windows refused to shut the PC down, so it was left on.", None);
        return;
    }
    // Windows is closing everything; leave the way Quit does, so a meeting
    // mid-pipeline gets its note.
    crate::app::shutdown();
    c.app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    const NEVER: u32 = u32::MAX;

    #[test]
    fn warns_once_at_each_mark() {
        assert_eq!(step(301.0, 30, NEVER), Step::Wait);
        assert_eq!(step(300.0, 30, NEVER), Step::Warn(5));
        assert_eq!(step(299.0, 30, 5), Step::Wait);
        assert_eq!(step(60.0, 30, 5), Step::Warn(1));
        assert_eq!(step(59.0, 30, 1), Step::Wait);
    }

    #[test]
    fn a_short_timer_skips_warnings_it_starts_inside() {
        assert_eq!(step(299.0, 5, NEVER), Step::Wait);
        assert_eq!(step(60.0, 5, NEVER), Step::Warn(1));
        assert_eq!(step(59.0, 1, NEVER), Step::Wait);
    }

    #[test]
    fn fires_on_time_and_not_after_a_sleep() {
        assert_eq!(step(0.0, 30, 1), Step::Fire);
        assert_eq!(step(-2.0, 30, 1), Step::Fire);
        assert_eq!(step(-3600.0, 30, NEVER), Step::Missed);
    }
}
