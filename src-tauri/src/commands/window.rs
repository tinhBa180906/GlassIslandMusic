use tauri::State;

use crate::core::{AppError, AppResult, IslandBounds};
use crate::AppState;

#[tauri::command(rename_all = "snake_case")]
pub fn update_island_bounds(
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    needs_focus: bool,
    state: State<'_, AppState>,
) -> AppResult<()> {
    let bounds = IslandBounds {
        x,
        y,
        width,
        height,
        needs_focus,
    };
    state.island_bounds.update(bounds).map_err(AppError::from)
}
