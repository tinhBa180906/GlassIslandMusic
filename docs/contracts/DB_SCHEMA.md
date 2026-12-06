# GlassIsland Music — SQLite WAL Database Schema Contract

> **Status:** Authoritative Single Source of Truth (Milestone 0 — Locked)
> **Version:** 1.0
> **Engine:** SQLite 3 (bundled via `rusqlite`) + `refinery` versioned migrations (`src-tauri/migrations/V1__init_schema.sql`)

---

## 1. Database Location & Mandatory Connection PRAGMAs

- **File Path:** `%LOCALAPPDATA%\GlassIslandMusic\app.db` (resolved via Tauri `app.path().app_local_data_dir()`).
- **Backup Rule:** Before applying any pending `refinery` migration on an existing database, copy `app.db` to `app.db.bak`.
- **Mandatory PRAGMAs (executed on every connection open):**

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 5000;
PRAGMA temp_store = MEMORY;
```

---

## 2. Core Data Invariants

1. **Single Source of Truth (`ASM-01`):** `playback_state` is a strict singleton (`state_id = 1`) pointing to `current_queue_item_id` (FK -> `playback_queue_items.queue_item_id ON DELETE SET NULL`). NEVER introduce `current_track_id` or `is_current` booleans.
2. **Account Cascade vs Local Preservation (`ASM-01`):** `playlists.account_id` references `provider_accounts(account_id) ON DELETE CASCADE`. Disconnecting a provider account automatically removes its `SYNC` playlists while preserving all `LOCAL` playlists (`account_id IS NULL`).
3. **Zero Plain-Text Secrets (`NFR-04`):** `provider_accounts` stores ONLY `credential_ref` (a key alias inside Windows Credential Manager / DPAPI Vault). No tokens or cookies ever touch SQLite.
4. **Parameterized Queries Only:** 100% of queries MUST use `rusqlite::params![]` or `named_params!{}`.

---

## 3. Authoritative 11-Table Schema (`V1__init_schema.sql`)

### 3.1 `provider_accounts`
Connected music service accounts (secrets stored in DPAPI Vault).
```sql
CREATE TABLE provider_accounts (
    account_id       TEXT PRIMARY KEY,
    provider         TEXT NOT NULL UNIQUE CHECK (provider IN ('YTM', 'SC', 'SP')),
    external_user_id TEXT NOT NULL,
    display_name     TEXT NOT NULL,
    avatar_url       TEXT,
    account_tier     TEXT NOT NULL DEFAULT 'FREE' CHECK (account_tier IN ('FREE', 'PREMIUM')),
    credential_ref   TEXT NOT NULL UNIQUE,
    connected_at     TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at       TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (provider, external_user_id)
);
```

### 3.2 `tracks`
Unified cached track metadata across all providers.
```sql
CREATE TABLE tracks (
    track_id           TEXT PRIMARY KEY,
    provider           TEXT NOT NULL CHECK (provider IN ('YTM', 'SC', 'SP')),
    provider_track_id  TEXT NOT NULL,
    title              TEXT NOT NULL,
    artist             TEXT NOT NULL,
    album              TEXT,
    duration_ms        INTEGER NOT NULL CHECK (duration_ms >= 0),
    artwork_url        TEXT,
    isrc_code          TEXT,
    is_preview         INTEGER NOT NULL DEFAULT 0 CHECK (is_preview IN (0, 1)),
    dominant_color_hex TEXT,
    cached_at          TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (provider, provider_track_id)
);
```

### 3.3 `playlists`
Both user-curated `LOCAL` playlists (including `"Liked Across Platforms"`) and provider-synced `SYNC` playlists.
```sql
CREATE TABLE playlists (
    playlist_id          TEXT PRIMARY KEY,
    name                 TEXT NOT NULL,
    source_type          TEXT NOT NULL CHECK (source_type IN ('LOCAL', 'SYNC')),
    account_id           TEXT REFERENCES provider_accounts(account_id) ON DELETE CASCADE,
    provider_playlist_id TEXT,
    artwork_url          TEXT,
    is_system_liked      INTEGER NOT NULL DEFAULT 0 CHECK (is_system_liked IN (0, 1)),
    created_at           TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at           TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (
        (source_type = 'LOCAL' AND account_id IS NULL) OR
        (source_type = 'SYNC'  AND account_id IS NOT NULL)
    )
);
```

### 3.4 `playlist_tracks`
Ordered many-to-many join between `playlists` and `tracks`.
```sql
CREATE TABLE playlist_tracks (
    playlist_id    TEXT NOT NULL REFERENCES playlists(playlist_id) ON DELETE CASCADE,
    track_id       TEXT NOT NULL REFERENCES tracks(track_id) ON DELETE CASCADE,
    position_index INTEGER NOT NULL CHECK (position_index >= 0),
    added_at       TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (playlist_id, track_id)
);
```

### 3.5 `playback_queue_items`
Active playback queue supporting duplicate `track_id` entries via unique `queue_item_id`.
```sql
CREATE TABLE playback_queue_items (
    queue_item_id  TEXT PRIMARY KEY,
    track_id       TEXT NOT NULL REFERENCES tracks(track_id) ON DELETE CASCADE,
    position_index INTEGER NOT NULL CHECK (position_index >= 0),
    added_at       TEXT NOT NULL DEFAULT (datetime('now'))
);
```

### 3.6 `playback_state`
Strict singleton row (`state_id = 1`) holding active playback session state (`ASM-01`).
```sql
CREATE TABLE playback_state (
    state_id              INTEGER PRIMARY KEY CHECK (state_id = 1),
    current_queue_item_id TEXT REFERENCES playback_queue_items(queue_item_id) ON DELETE SET NULL,
    position_ms           INTEGER NOT NULL DEFAULT 0 CHECK (position_ms >= 0),
    volume_pct            INTEGER NOT NULL DEFAULT 80 CHECK (volume_pct BETWEEN 0 AND 100),
    is_muted              INTEGER NOT NULL DEFAULT 0 CHECK (is_muted IN (0, 1)),
    shuffle_mode          INTEGER NOT NULL DEFAULT 0 CHECK (shuffle_mode IN (0, 1)),
    repeat_mode           TEXT NOT NULL DEFAULT 'OFF' CHECK (repeat_mode IN ('OFF', 'ONE', 'ALL')),
    updated_at            TEXT NOT NULL DEFAULT (datetime('now'))
);
```

### 3.7 `cross_match_mappings`
Persistent cache mapping unplayable/preview source tracks (e.g., Spotify Free or SoundCloud Go+) to resolved playback targets (e.g., YouTube Music).
```sql
CREATE TABLE cross_match_mappings (
    source_track_id  TEXT PRIMARY KEY REFERENCES tracks(track_id) ON DELETE CASCADE,
    target_track_id  TEXT NOT NULL REFERENCES tracks(track_id) ON DELETE CASCADE,
    match_method     TEXT NOT NULL CHECK (match_method IN ('ISRC', 'FUZZY', 'MANUAL')),
    confidence       REAL NOT NULL CHECK (confidence >= 0.0 AND confidence <= 1.0),
    verified_by_user INTEGER NOT NULL DEFAULT 0 CHECK (verified_by_user IN (0, 1)),
    created_at       TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (source_track_id <> target_track_id)
);
```

### 3.8 `lyrics_cache`
Cached synced (LRC) and plain lyrics with LRU eviction tracking via `last_accessed_at`.
```sql
CREATE TABLE lyrics_cache (
    track_id         TEXT PRIMARY KEY REFERENCES tracks(track_id) ON DELETE CASCADE,
    synced           INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1)),
    content_json     TEXT NOT NULL,
    source           TEXT NOT NULL,
    cached_at        TEXT NOT NULL DEFAULT (datetime('now')),
    last_accessed_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

### 3.9 `play_history`
Chronological playback audit log for recents and cache-retention protection.
```sql
CREATE TABLE play_history (
    history_id     INTEGER PRIMARY KEY AUTOINCREMENT,
    track_id       TEXT NOT NULL REFERENCES tracks(track_id) ON DELETE CASCADE,
    played_at      TEXT NOT NULL DEFAULT (datetime('now')),
    listened_ms    INTEGER NOT NULL DEFAULT 0 CHECK (listened_ms >= 0)
);
```

### 3.10 `app_settings`
Typed key-value configuration store grouped by `category`.
```sql
CREATE TABLE app_settings (
    setting_key TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    category    TEXT NOT NULL CHECK (category IN ('UI', 'AUDIO', 'SYS')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
```

### 3.11 `hotkey_bindings`
Global keyboard shortcut registrations (`ASM-02`).
```sql
CREATE TABLE hotkey_bindings (
    action_id  TEXT PRIMARY KEY,
    shortcut   TEXT NOT NULL UNIQUE,
    enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
```

---

## 4. Required Indexes

```sql
CREATE INDEX idx_tracks_isrc ON tracks(isrc_code) WHERE isrc_code IS NOT NULL;
CREATE INDEX idx_tracks_cached_at ON tracks(cached_at);
CREATE INDEX idx_playlists_account_id ON playlists(account_id);
CREATE INDEX idx_playlist_tracks_order ON playlist_tracks(playlist_id, position_index);
CREATE INDEX idx_queue_position ON playback_queue_items(position_index);
CREATE INDEX idx_lyrics_lru ON lyrics_cache(last_accessed_at);
CREATE INDEX idx_play_history_played_at ON play_history(played_at DESC);
CREATE INDEX idx_play_history_track_id ON play_history(track_id);
```

---

## 5. Mandatory `V1` Seed Rows

1. **Singleton `playback_state`:**
   - `(state_id = 1, current_queue_item_id = NULL, position_ms = 0, volume_pct = 80, is_muted = 0, shuffle_mode = 0, repeat_mode = 'OFF')`
2. **Default Local Playlist:**
   - `(playlist_id = 'local-liked', name = 'Liked Across Platforms', source_type = 'LOCAL', account_id = NULL, is_system_liked = 1)`
3. **Default `app_settings`:**
   - `('glass_mode', 'AUTO', 'UI')`
   - `('top_margin_px', '8', 'UI')`
   - `('target_monitor_id', 'PRIMARY', 'UI')`
   - `('fullscreen_hide', 'true', 'UI')`
   - `('auto_start', 'false', 'SYS')`
   - `('spotify_custom_client_id', '', 'SYS')` *(BYOK — `ASM-05`)*
4. **Default `hotkey_bindings` (`ASM-02`):**
   - `('SEARCH', 'Ctrl+Shift+Space', 1)`
   - `('NEXT', 'Ctrl+Alt+Right', 1)`
   - `('PREV', 'Ctrl+Alt+Left', 1)`
   - `('TOGGLE_ISLAND', 'Ctrl+Alt+H', 1)`
   - `('TOGGLE_LYRICS', 'Ctrl+Alt+L', 1)`

---

## 6. Persistence Throttling & TTL / LRU Maintenance Rules (`FR-E01`, `FR-E03`)

- **Session Persistence Throttling:** Persist `playback_state.position_ms` at most once every **5 seconds** during active playback, plus immediately on `Pause`, `Seek`, `TrackChange`, and `AppShutdown`.
- **Orphan Track Eviction (30-Day TTL):** Delete rows from `tracks` where `cached_at < datetime('now', '-30 days')` AND `track_id` is NOT referenced by `playlist_tracks`, `playback_queue_items`, `cross_match_mappings` (source or target), or `play_history` within the last 30 days.
- **Lyrics LRU Pruning:** Keep at most **2,000** rows in `lyrics_cache`, deleting oldest rows by `last_accessed_at ASC`.
- **Manual `storage_clear_cache`:** Executes orphan track eviction + lyrics LRU prune + `VACUUM` while strictly preserving `provider_accounts`, `LOCAL` playlists, `app_settings`, and `hotkey_bindings`.
