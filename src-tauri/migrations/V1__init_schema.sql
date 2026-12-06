-- ==============================================================================
-- GlassIsland Music — V1 Initial Schema (SQLite WAL)
-- Authoritative Reference: docs/contracts/DB_SCHEMA.md
-- Enforces: ASM-01 (current_queue_item_id), ASM-02 (Ctrl+Shift+Space), NFR-04
-- ==============================================================================

-- 1. Connected music service accounts (secrets live in Windows DPAPI Vault only)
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

-- 2. Unified cached track metadata across providers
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

-- 3. Local and provider-synced playlists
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

-- 4. Ordered join between playlists and tracks
CREATE TABLE playlist_tracks (
    playlist_id    TEXT NOT NULL REFERENCES playlists(playlist_id) ON DELETE CASCADE,
    track_id       TEXT NOT NULL REFERENCES tracks(track_id) ON DELETE CASCADE,
    position_index INTEGER NOT NULL CHECK (position_index >= 0),
    added_at       TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (playlist_id, track_id)
);

-- 5. Active playback queue (supports duplicate track_id via unique queue_item_id)
CREATE TABLE playback_queue_items (
    queue_item_id  TEXT PRIMARY KEY,
    track_id       TEXT NOT NULL REFERENCES tracks(track_id) ON DELETE CASCADE,
    position_index INTEGER NOT NULL CHECK (position_index >= 0),
    added_at       TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 6. Strict singleton playback state (ASM-01: current_queue_item_id sole pointer)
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

-- 7. Cross-match cache (e.g., Spotify Free / SoundCloud Go+ -> YouTube Music)
CREATE TABLE cross_match_mappings (
    source_track_id  TEXT PRIMARY KEY REFERENCES tracks(track_id) ON DELETE CASCADE,
    target_track_id  TEXT NOT NULL REFERENCES tracks(track_id) ON DELETE CASCADE,
    match_method     TEXT NOT NULL CHECK (match_method IN ('ISRC', 'FUZZY', 'MANUAL')),
    confidence       REAL NOT NULL CHECK (confidence >= 0.0 AND confidence <= 1.0),
    verified_by_user INTEGER NOT NULL DEFAULT 0 CHECK (verified_by_user IN (0, 1)),
    created_at       TEXT NOT NULL DEFAULT (datetime('now')),
    CHECK (source_track_id <> target_track_id)
);

-- 8. Synced/plain lyrics cache with LRU eviction tracking
CREATE TABLE lyrics_cache (
    track_id         TEXT PRIMARY KEY REFERENCES tracks(track_id) ON DELETE CASCADE,
    synced           INTEGER NOT NULL DEFAULT 0 CHECK (synced IN (0, 1)),
    content_json     TEXT NOT NULL,
    source           TEXT NOT NULL,
    cached_at        TEXT NOT NULL DEFAULT (datetime('now')),
    last_accessed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 9. Chronological playback history
CREATE TABLE play_history (
    history_id  INTEGER PRIMARY KEY AUTOINCREMENT,
    track_id    TEXT NOT NULL REFERENCES tracks(track_id) ON DELETE CASCADE,
    played_at   TEXT NOT NULL DEFAULT (datetime('now')),
    listened_ms INTEGER NOT NULL DEFAULT 0 CHECK (listened_ms >= 0)
);

-- 10. Application settings grouped by category
CREATE TABLE app_settings (
    setting_key TEXT PRIMARY KEY,
    value       TEXT NOT NULL,
    category    TEXT NOT NULL CHECK (category IN ('UI', 'AUDIO', 'SYS')),
    updated_at  TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 11. Global hotkey bindings (ASM-02)
CREATE TABLE hotkey_bindings (
    action_id  TEXT PRIMARY KEY,
    shortcut   TEXT NOT NULL UNIQUE,
    enabled    INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ==============================================================================
-- Indexes
-- ==============================================================================
CREATE INDEX idx_tracks_isrc ON tracks(isrc_code) WHERE isrc_code IS NOT NULL;
CREATE INDEX idx_tracks_cached_at ON tracks(cached_at);
CREATE INDEX idx_playlists_account_id ON playlists(account_id);
CREATE INDEX idx_playlist_tracks_order ON playlist_tracks(playlist_id, position_index);
CREATE INDEX idx_queue_position ON playback_queue_items(position_index);
CREATE INDEX idx_lyrics_lru ON lyrics_cache(last_accessed_at);
CREATE INDEX idx_play_history_played_at ON play_history(played_at DESC);
CREATE INDEX idx_play_history_track_id ON play_history(track_id);

-- ==============================================================================
-- Default V1 Seed Rows (Idempotent)
-- ==============================================================================
INSERT OR IGNORE INTO playback_state (
    state_id, current_queue_item_id, position_ms, volume_pct, is_muted, shuffle_mode, repeat_mode
) VALUES (
    1, NULL, 0, 80, 0, 0, 'OFF'
);

INSERT OR IGNORE INTO playlists (
    playlist_id, name, source_type, account_id, is_system_liked
) VALUES (
    'local-liked', 'Liked Across Platforms', 'LOCAL', NULL, 1
);

INSERT OR IGNORE INTO app_settings (setting_key, value, category) VALUES
    ('glass_mode', 'AUTO', 'UI'),
    ('top_margin_px', '8', 'UI'),
    ('target_monitor_id', 'PRIMARY', 'UI'),
    ('fullscreen_hide', 'true', 'UI'),
    ('auto_start', 'false', 'SYS'),
    ('spotify_custom_client_id', '', 'SYS');

INSERT OR IGNORE INTO hotkey_bindings (action_id, shortcut, enabled) VALUES
    ('SEARCH', 'Ctrl+Shift+Space', 1),
    ('NEXT', 'Ctrl+Alt+Right', 1),
    ('PREV', 'Ctrl+Alt+Left', 1),
    ('TOGGLE_ISLAND', 'Ctrl+Alt+H', 1),
    ('TOGGLE_LYRICS', 'Ctrl+Alt+L', 1);
