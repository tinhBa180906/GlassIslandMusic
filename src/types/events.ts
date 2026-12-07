import type {
  ClipboardItem,
  EventSeverity,
  PlaybackSnapshot,
  QueueItem,
  SystemEventType,
} from "./domain";

export const EVENT_PLAYBACK_STATE = "playback:state" as const;
export const EVENT_QUEUE_UPDATED = "queue:updated" as const;
export const EVENT_ISLAND_SYSTEM = "island:system_event" as const;
export const EVENT_CLIPBOARD_CHANGED = "clipboard:changed" as const;

export interface QueueUpdatedEvent {
  current_queue_item_id: string | null;
  items: QueueItem[];
}

export interface IslandSystemEvent {
  kind: SystemEventType;
  message?: string;
  severity?: EventSeverity;
}

export interface AppEventMap {
  [EVENT_PLAYBACK_STATE]: PlaybackSnapshot;
  [EVENT_QUEUE_UPDATED]: QueueUpdatedEvent;
  [EVENT_ISLAND_SYSTEM]: IslandSystemEvent;
  [EVENT_CLIPBOARD_CHANGED]: ClipboardItem;
}
