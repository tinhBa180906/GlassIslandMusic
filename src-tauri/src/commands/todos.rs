use tauri::State;

use crate::core::{AppError, AppResult};
use crate::storage::repositories::todos::{TodoItem, TodosRepository};
use crate::AppState;

#[tauri::command(rename_all = "snake_case")]
pub fn todo_list(state: State<'_, AppState>) -> AppResult<Vec<TodoItem>> {
    TodosRepository::new(&state.db)
        .list()
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn todo_create(
    title: String,
    due_date: Option<String>,
    state: State<'_, AppState>,
) -> AppResult<TodoItem> {
    TodosRepository::new(&state.db)
        .create(&title, due_date.as_deref())
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn todo_toggle(id: String, state: State<'_, AppState>) -> AppResult<TodoItem> {
    TodosRepository::new(&state.db)
        .toggle(&id)
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn todo_delete(id: String, state: State<'_, AppState>) -> AppResult<()> {
    TodosRepository::new(&state.db)
        .delete(&id)
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn todo_clear_completed(state: State<'_, AppState>) -> AppResult<u64> {
    TodosRepository::new(&state.db)
        .clear_completed()
        .map_err(AppError::from)
}
