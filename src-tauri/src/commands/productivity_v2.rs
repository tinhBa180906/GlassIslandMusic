use tauri::State;

use crate::core::{AppError, AppResult, CoreError};
use crate::platform::windows::clipboard::write_clipboard_text;
use crate::storage::repositories::productivity_v2::{
    ClipboardItem, ClipboardRepository, NoteItem, NotesRepository, ReminderItem,
    RemindersRepository,
};
use crate::AppState;

// ============================================================================
// Clipboard Commands
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub fn clipboard_list(state: State<'_, AppState>) -> AppResult<Vec<ClipboardItem>> {
    ClipboardRepository::new(&state.db)
        .list()
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn clipboard_copy(id: String, state: State<'_, AppState>) -> AppResult<ClipboardItem> {
    let item = ClipboardRepository::new(&state.db)
        .get_by_id(&id)
        .map_err(AppError::from)?
        .ok_or_else(|| {
            AppError::from(CoreError::NotFound(format!(
                "Clipboard item not found: {id}"
            )))
        })?;

    state.clipboard_echo_guard.mark_written(&item.content);
    write_clipboard_text(&item.content).map_err(|err| AppError::from(CoreError::Win32(err)))?;
    Ok(item)
}

#[tauri::command(rename_all = "snake_case")]
pub fn clipboard_write_text(text: String, state: State<'_, AppState>) -> AppResult<()> {
    if text.is_empty() {
        return Err(AppError::from(CoreError::Validation(
            "Clipboard text cannot be empty".to_owned(),
        )));
    }
    state.clipboard_echo_guard.mark_written(&text);
    write_clipboard_text(&text).map_err(|err| AppError::from(CoreError::Win32(err)))?;
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub fn clipboard_toggle_pin(id: String, state: State<'_, AppState>) -> AppResult<ClipboardItem> {
    ClipboardRepository::new(&state.db)
        .toggle_pin(&id)
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn clipboard_delete(id: String, state: State<'_, AppState>) -> AppResult<()> {
    ClipboardRepository::new(&state.db)
        .delete(&id)
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn clipboard_clear_unpinned(state: State<'_, AppState>) -> AppResult<u64> {
    ClipboardRepository::new(&state.db)
        .clear_unpinned()
        .map_err(AppError::from)
}

// ============================================================================
// Notes Commands
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub fn note_list(state: State<'_, AppState>) -> AppResult<Vec<NoteItem>> {
    NotesRepository::new(&state.db)
        .list()
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn note_create(title: String, body: String, state: State<'_, AppState>) -> AppResult<NoteItem> {
    NotesRepository::new(&state.db)
        .create(&title, &body)
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn note_update(
    id: String,
    title: String,
    body: String,
    state: State<'_, AppState>,
) -> AppResult<NoteItem> {
    NotesRepository::new(&state.db)
        .update(&id, &title, &body)
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn note_toggle_pin(id: String, state: State<'_, AppState>) -> AppResult<NoteItem> {
    NotesRepository::new(&state.db)
        .toggle_pin(&id)
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn note_delete(id: String, state: State<'_, AppState>) -> AppResult<()> {
    NotesRepository::new(&state.db)
        .delete(&id)
        .map_err(AppError::from)
}

// ============================================================================
// Reminders Commands
// ============================================================================

#[tauri::command(rename_all = "snake_case")]
pub fn reminder_list(state: State<'_, AppState>) -> AppResult<Vec<ReminderItem>> {
    RemindersRepository::new(&state.db)
        .list()
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn reminder_create(
    title: String,
    trigger_at: i64,
    state: State<'_, AppState>,
) -> AppResult<ReminderItem> {
    RemindersRepository::new(&state.db)
        .create(&title, trigger_at)
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn reminder_mark_triggered(id: String, state: State<'_, AppState>) -> AppResult<ReminderItem> {
    RemindersRepository::new(&state.db)
        .mark_triggered(&id)
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn reminder_snooze(
    id: String,
    new_trigger_at: i64,
    state: State<'_, AppState>,
) -> AppResult<ReminderItem> {
    RemindersRepository::new(&state.db)
        .snooze(&id, new_trigger_at)
        .map_err(AppError::from)
}

#[tauri::command(rename_all = "snake_case")]
pub fn reminder_delete(id: String, state: State<'_, AppState>) -> AppResult<()> {
    RemindersRepository::new(&state.db)
        .delete(&id)
        .map_err(AppError::from)
}
