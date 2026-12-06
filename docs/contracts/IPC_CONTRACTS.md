# GlassIsland Music — IPC & Binary Channel Contracts

> **Status:** Authoritative Single Source of Truth (Milestone 0 — Locked)
> **Version:** 1.0
> **Transport:** Tauri v2 `invoke` Commands, `Channel<InvokeResponseBody>` Binary Channels, and `Event` Emissions.

---

## 1. Unified Error Contract (`AppError`)

Every fallible Tauri command MUST return `Result<T, AppError>` serialized as JSON:

```ts
export interface AppError {
  code:
    | "INVALID_INPUT"
    | "NOT_FOUND"
    | "UNAUTHORIZED"
    | "RATE_LIMITED"
    | "NETWORK_ERROR"
    | "PROVIDER_ERROR"
    | "AUDIO_DEVICE_ERROR"
    | "DXGI_UNAVAILABLE"
    | "STORAGE_ERROR"
    | "INTERNAL_ERROR";
  message: string;
  retryable: boolean;
}
```

- Internal Rust errors use `thiserror` and map deterministically into `AppError`.
- Error messages MUST NEVER contain raw OAuth tokens, cookies, or secret credentials.

---

## 2. Shared Domain Types

```ts
export type ProviderId = "YTM" | "SC" | "SP";
export type AccountTier = "FREE" | "PREMIUM";
export type GlassMode = "AUTO" | "LIQUID" | "ECO";
export type RepeatMode = "OFF" | "ONE" | "ALL";
export type PlaybackStatus = "STOPPED" | "BUFFERING" | "PLAYING" | "PAUSED";
export type IslandState = "HIDDEN" | "PEEK" | "COMPACT" | "EXPANDED" | "EXTENDED";

export interface TrackDto {
  track_id: string;
  provider: ProviderId;
  provider_track_id: string;
  title: string;
  artist: string;
  album: string | null;
  duration_ms: number;
  artwork_url: string | null;
  isrc_code: string | null;
  is_preview: boolean; // ASM-06: SoundCloud Go+ 30s preview flag
  is_liked: boolean;
}

export interface QueueItemDto {
  queue_item_id: string;
  track: TrackDto;
  position_index: number;
  resolved_provider: ProviderId | null; // Non-null when cross-matched (e.g., SP Free -> YTM)
}
```

---

## 3. Tauri v2 Commands (`invoke`)

### 3.1 Health & Diagnostics
| Command | Window Scope | Request Payload | Response Payload |
| --- | --- | --- | --- |
| `ping` | `island`, `settings` | *(none)* | `{ status: "ok", app_version: string }` |

### 3.2 Window, Overlay & Graphics
| Command | Window Scope | Request Payload | Response Payload |
| --- | --- | --- | --- |
| `update_island_bounds` | `island` | `{ x: number, y: number, width: number, height: number, needs_focus: boolean }` *(logical px inside `560x280`)* | `void` |
| `set_glass_mode` | `island`, `settings` | `{ mode: GlassMode }` | `{ requested: GlassMode, effective: "LIQUID" \| "ECO", reason?: string }` |
| `list_monitors` | `settings` | *(none)* | `Array<{ monitor_id: string, name: string, width_px: number, height_px: number, dpi_scale: number, is_primary: boolean }>` |
| `set_target_monitor` | `settings` | `{ monitor_id: string }` | `void` |

### 3.3 Playback & Queue
| Command | Window Scope | Request Payload | Response Payload |
| --- | --- | --- | --- |
| `playback_play_track` | `island` | `{ track_id: string, replace_queue?: boolean, force_cross_match?: boolean }` | `{ queue_item_id: string }` |
| `playback_control` | `island` | `{ action: "PLAY" \| "PAUSE" \| "TOGGLE" \| "NEXT" \| "PREV" \| "SEEK" \| "VOLUME" \| "MUTE_TOGGLE" \| "SHUFFLE_TOGGLE" \| "REPEAT_CYCLE", position_ms?: number, volume_pct?: number }` | `void` |
| `queue_reorder` | `island` | `{ from_index: number, to_index: number }` | `void` |
| `queue_remove` | `island` | `{ queue_item_id: string }` | `void` |

### 3.4 Search, Library & Lyrics
| Command | Window Scope | Request Payload | Response Payload |
| --- | --- | --- | --- |
| `search_unified` | `island` | `{ query: string, providers?: ProviderId[], limit_per_provider?: number }` | `{ query: string, results: TrackDto[], provider_errors: Array<{ provider: ProviderId, error: AppError }> }` |
| `library_get_playlists` | `island`, `settings` | `{ include_tracks?: boolean }` | `Array<{ playlist_id: string, name: string, source_type: "LOCAL" \| "SYNC", provider: ProviderId \| null, track_count: number, tracks?: TrackDto[] }>` |
| `toggle_like_track` | `island` | `{ track_id: string }` | `{ track_id: string, is_liked: boolean }` |
| `lyrics_fetch` | `island` | `{ track_id: string }` | `{ track_id: string, synced: boolean, lines: Array<{ time_ms: number, text: string }>, source: string }` |

### 3.5 Authentication, Settings & Storage Maintenance
| Command | Window Scope | Request Payload | Response Payload |
| --- | --- | --- | --- |
| `auth_connect_provider` | `settings` | `{ provider: ProviderId, custom_client_id?: string }` *(opens system browser via OAuth 2.0 PKCE loopback)* | `{ account_id: string, provider: ProviderId, display_name: string, account_tier: AccountTier }` |
| `auth_disconnect` | `settings` | `{ account_id: string }` *(cascades `SYNC` playlists, preserves `LOCAL` playlists)* | `void` |
| `settings_get_all` | `island`, `settings` | *(none)* | `{ settings: Record<string, string>, hotkeys: Array<{ action_id: string, shortcut: string, enabled: boolean }> }` |
| `settings_update` | `settings` | `{ key: string, value: string, category: "UI" \| "AUDIO" \| "SYS" }` | `void` |
| `storage_clear_cache` | `settings` | *(none)* | `{ tracks_removed: number, lyrics_removed: number, bytes_reclaimed: number }` |
| `storage_factory_reset` | `settings` | `{ confirm: true }` | `void` |

---

## 4. High-Frequency Binary Channels (`tauri::ipc::Channel<InvokeResponseBody>`)

High-frequency visual and audio telemetry MUST NEVER use JSON events. Commands subscribe via `InvokeResponseBody::Raw(Vec<u8>)`.

### 4.1 `fft_channel` (16-Band Real-Time Spectrum)
- **Cadence:** `30 Hz` (Compact) / `60 Hz` (Expanded); paused when audio is paused and all bands decay to `0.0`.
- **Total Size:** **64 bytes** fixed.
- **Byte Layout (Little-Endian):**
  - Bytes `0..64`: `16 x f32` normalized magnitudes in `[0.0, 1.0]`, logarithmically spaced from `40 Hz` to `14,000 Hz`.
- **Frontend Parsing:** `new Float32Array(rawBytes.buffer, rawBytes.byteOffset, 16)` written directly into a `useRef` (zero React state updates).

### 4.2 `dxgi_frame_channel` (Downsampled Desktop ROI Capture)
- **Cadence:** `30 fps` on dynamic background, throttled to `10 fps` on static background; paused on `HIDDEN`, fullscreen, session lock, or Eco Mode.
- **Total Size:** **156,808 bytes** (`8-byte header` + `280 * 140 * 4` RGBA bytes).
- **Byte Layout (Little-Endian):**
  - Bytes `0..2`: `u16` — `width` (`280`)
  - Bytes `2..4`: `u16` — `height` (`140`)
  - Bytes `4..8`: `f32` — `avg_luminance` (`0.0..1.0`, perceptual `0.2126*R + 0.7152*G + 0.0722*B`, refreshed every 200ms)
  - Bytes `8..156808`: `Uint8Array` — raw `RGBA8` pixels (`280x140`, row-major top-to-bottom), uploaded via `gl.texSubImage2D(...)`.

---

## 5. Low-Frequency Tauri Events (`app.emit` / `listen`)

| Event Name | Direction | Payload |
| --- | --- | --- |
| `playback:state` | Rust -> Frontend | `{ status: PlaybackStatus, current_queue_item_id: string \| null, current_track: TrackDto \| null, position_ms: number, duration_ms: number, volume_pct: number, is_muted: boolean, shuffle_mode: boolean, repeat_mode: RepeatMode, is_cross_matched: boolean }` |
| `queue:updated` | Rust -> Frontend | `{ current_queue_item_id: string \| null, items: QueueItemDto[] }` |
| `island:system_event` | Rust -> Frontend | `{ kind: "FULLSCREEN_ENTER" \| "FULLSCREEN_EXIT" \| "GLASS_MODE_FALLBACK" \| "SPLIT_PILL_TOAST" \| "FOCUS_SEARCH" \| "TOGGLE_ISLAND" \| "TOGGLE_LYRICS", message?: string, severity?: "INFO" \| "WARN" \| "ERROR" }` |

---

## 6. Capability Isolation Summary

- `src-tauri/capabilities/island.json` (`"windows": ["island"]`): Permits event listening and window-safe playback/search/queue/lyrics/bounds/channel IPC only. Cannot disconnect accounts, modify system settings, or run factory reset.
- `src-tauri/capabilities/settings.json` (`"windows": ["settings"]`): Permits OAuth connect/disconnect, settings mutations, monitor selection, hotkey configuration, cache clearing, and factory reset.
