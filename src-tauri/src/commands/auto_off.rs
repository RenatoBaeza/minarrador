//! autooff:* — the timer that shuts the PC down.

use tauri::WebviewWindow;

use super::from_library;
use crate::auto_off;
use crate::types::{AutoOffState, Outcome};

#[tauri::command]
pub fn autooff_get(window: WebviewWindow) -> AutoOffState {
    if !from_library(&window) {
        return AutoOffState::default();
    }
    auto_off::state()
}

#[tauri::command]
pub async fn autooff_start(window: WebviewWindow, minutes: u32) -> Outcome {
    if !from_library(&window) {
        return Outcome::quiet();
    }
    auto_off::start(minutes)
}

#[tauri::command]
pub async fn autooff_cancel(window: WebviewWindow) -> AutoOffState {
    if !from_library(&window) {
        return AutoOffState::default();
    }
    auto_off::cancel();
    auto_off::state()
}
