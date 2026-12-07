import type { TodoItem } from "../types";
import { invokeCommand } from "./client";

export function todoList(): Promise<TodoItem[]> {
  return invokeCommand<TodoItem[]>("todo_list");
}

export function todoCreate(
  title: string,
  dueDate?: string | null,
): Promise<TodoItem> {
  return invokeCommand<TodoItem, { title: string; due_date: string | null }>(
    "todo_create",
    {
      title,
      due_date: dueDate ?? null,
    },
  );
}

export function todoToggle(id: string): Promise<TodoItem> {
  return invokeCommand<TodoItem, { id: string }>("todo_toggle", { id });
}

export function todoDelete(id: string): Promise<void> {
  return invokeCommand<void, { id: string }>("todo_delete", { id });
}

export function todoClearCompleted(): Promise<number> {
  return invokeCommand<number>("todo_clear_completed");
}
