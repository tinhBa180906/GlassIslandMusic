import type { ClipboardItem, NoteItem, ReminderItem } from "../types";
import { invokeCommand } from "./client";

// Clipboard
export function clipboardList(): Promise<ClipboardItem[]> {
  return invokeCommand<ClipboardItem[]>("clipboard_list");
}

export function clipboardCopy(id: string): Promise<ClipboardItem> {
  return invokeCommand<ClipboardItem, { id: string }>("clipboard_copy", { id });
}

export function clipboardWriteText(text: string): Promise<void> {
  return invokeCommand<void, { text: string }>("clipboard_write_text", {
    text,
  });
}

export function clipboardTogglePin(id: string): Promise<ClipboardItem> {
  return invokeCommand<ClipboardItem, { id: string }>("clipboard_toggle_pin", {
    id,
  });
}

export function clipboardDelete(id: string): Promise<void> {
  return invokeCommand<void, { id: string }>("clipboard_delete", { id });
}

export function clipboardClearUnpinned(): Promise<number> {
  return invokeCommand<number>("clipboard_clear_unpinned");
}

// Notes
export function noteList(): Promise<NoteItem[]> {
  return invokeCommand<NoteItem[]>("note_list");
}

export function noteCreate(title: string, body: string): Promise<NoteItem> {
  return invokeCommand<NoteItem, { title: string; body: string }>(
    "note_create",
    { title, body },
  );
}

export function noteUpdate(
  id: string,
  title: string,
  body: string,
): Promise<NoteItem> {
  return invokeCommand<NoteItem, { id: string; title: string; body: string }>(
    "note_update",
    { id, title, body },
  );
}

export function noteTogglePin(id: string): Promise<NoteItem> {
  return invokeCommand<NoteItem, { id: string }>("note_toggle_pin", { id });
}

export function noteDelete(id: string): Promise<void> {
  return invokeCommand<void, { id: string }>("note_delete", { id });
}

// Reminders
export function reminderList(): Promise<ReminderItem[]> {
  return invokeCommand<ReminderItem[]>("reminder_list");
}

export function reminderCreate(
  title: string,
  triggerAt: number,
): Promise<ReminderItem> {
  return invokeCommand<ReminderItem, { title: string; trigger_at: number }>(
    "reminder_create",
    { title, trigger_at: triggerAt },
  );
}

export function reminderMarkTriggered(id: string): Promise<ReminderItem> {
  return invokeCommand<ReminderItem, { id: string }>(
    "reminder_mark_triggered",
    { id },
  );
}

export function reminderSnooze(
  id: string,
  newTriggerAt: number,
): Promise<ReminderItem> {
  return invokeCommand<ReminderItem, { id: string; new_trigger_at: number }>(
    "reminder_snooze",
    { id, new_trigger_at: newTriggerAt },
  );
}

export function reminderDelete(id: string): Promise<void> {
  return invokeCommand<void, { id: string }>("reminder_delete", { id });
}
