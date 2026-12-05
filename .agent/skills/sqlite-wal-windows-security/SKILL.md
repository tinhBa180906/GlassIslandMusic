---
name: sqlite-wal-windows-security
description: SQLite WAL embedded database design, refinery migrations, repository patterns, TTL/LRU maintenance, Windows Credential Manager (DPAPI) secret storage, and OAuth 2.0 PKCE loopback authentication for GlassIsland Music. Use when implementing src-tauri/migrations/*, src-tauri/src/storage/*, or OAuth flows.
---

# SQLite WAL & Windows Security Specialist — GlassIsland Music

## Core Mission
Guarantee ACID local persistence (< 5ms queries, zero corruption on abrupt Windows shutdown) and zero plain-text credential leakage across all 11 SQLite tables and Windows DPAPI Vault (`FR-E01`..`FR-E03`, `NFR-04`, `ASM-01`).

## 1. SQLite Engine Configuration & Schema Rules
- **Location:** `%LOCALAPPDATA%\GlassIslandMusic\app.db` (resolve via Tauri `app.path().app_local_data_dir()`).
- **Mandatory Startup PRAGMAs (execute on every connection open):**
  ```sql
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  PRAGMA temp_store = MEMORY;
  ```
- **Schema Integrity (`ASM-01` & `GAP-02`):**
  - `playback_state` is a strict singleton (`state_id INTEGER PRIMARY KEY CHECK (state_id = 1)`) referencing `current_queue_item_id TEXT REFERENCES playback_queue_items(queue_item_id) ON DELETE SET NULL`. NEVER store `current_track_id` or redundant `is_current` booleans.
  - Enforce explicit `CHECK` constraints for all enums:
    - `provider IN ('YTM', 'SC', 'SP')`
    - `account_tier IN ('FREE', 'PREMIUM')`
    - `source_type IN ('LOCAL', 'SYNC')`
    - `repeat_mode IN ('OFF', 'ONE', 'ALL')`
    - `category IN ('UI', 'AUDIO', 'SYS')`
  - Enforce explicit `ON DELETE` rules:
    - `playlists.account_id -> provider_accounts(account_id) ON DELETE CASCADE` (disconnecting an account removes its `SYNC` playlists while preserving `LOCAL` playlists where `account_id IS NULL`).
    - `playlist_tracks`, `playback_queue_items`, `cross_match_mappings`, `lyrics_cache`, `play_history` -> `ON DELETE CASCADE` on `track_id`.
- **Migrations (`refinery`):**
  - Store versioned SQL files in `src-tauri/migrations/V1__init_schema.sql`, `V2__...`.
  - Before applying any pending migration on an existing DB, copy `app.db` to `app.db.bak`.
  - Seed default rows in `V1`:
    1. Singleton `playback_state` (`state_id = 1, volume_pct = 80, shuffle_mode = 0, repeat_mode = 'OFF'`).
    2. Default local playlist `"Liked Across Platforms"` (`source_type = 'LOCAL', account_id = NULL`).
    3. Default `app_settings` (`glass_mode = 'AUTO'`, `top_margin_px = 8`, `auto_start = false`, `fullscreen_hide = true`).
    4. Default `hotkey_bindings` (`SEARCH = 'Ctrl+Shift+Space'`, `NEXT = 'Ctrl+Alt+Right'`, `PREV = 'Ctrl+Alt+Left'`, `TOGGLE_ISLAND = 'Ctrl+Alt+H'`, `TOGGLE_LYRICS = 'Ctrl+Alt+L'`).

## 2. Parameterized Queries & Maintenance Jobs
- **SQL Injection Prevention:** 100% of SQL statements MUST use `rusqlite::params![]` or `named_params!{}`. Never interpolate user input (search terms, track titles, playlist names) into SQL strings.
- **Session Persistence Throttling (`FR-E01`):** Write `position_ms` to `playback_state` at most once every `5 seconds` during playback, plus immediately on `Pause`, `Seek`, `TrackChange`, and `AppShutdown` (avoids unnecessary SSD wear).
- **Cache Eviction & LRU (`FR-E03`):**
  - Delete orphaned `tracks` older than 30 days (`cached_at < datetime('now', '-30 days')`) that are NOT referenced by `playlist_tracks`, `playback_queue_items`, `cross_match_mappings`, or recent `play_history` (30 days).
  - Prune `lyrics_cache` beyond 2,000 entries ordered by `last_accessed_at ASC`.
  - Provide `clear_cache()` (runs orphan cleanup + lyrics prune + `VACUUM`) without deleting user settings, accounts, or `LOCAL` playlists.

## 3. Windows Credential Manager (DPAPI) Vault (`NFR-04`)
- Wrap the `keyring` crate in `src-tauri/src/storage/dpapi_vault.rs` under service name `"GlassIslandMusic"`.
- Store secrets strictly under deterministic keys such as `"oauth_spotify_tokens"`, `"session_ytm_cookie"`, `"oauth_soundcloud_tokens"`.
- In `provider_accounts`, store ONLY the key alias in `credential_ref`.
- **Log Redaction Rule:** Implement custom `Debug` (or `secrecy::SecretString`) for all token structs so `tracing::info!` / `tracing::error!` NEVER prints raw tokens, cookies, or authorization codes.

## 4. OAuth 2.0 PKCE Loopback Flow (Spotify & Providers)
- Generate cryptographically secure `code_verifier` (64 bytes via `rand::rngs::OsRng`) and SHA-256 base64url `code_challenge` plus random CSRF `state`.
- Bind an ephemeral TCP listener on `127.0.0.1:0` (or configured callback port) with a 120-second timeout.
- Open the authorization URL in the user's **system default browser** via `tauri-plugin-opener` (never embed OAuth login forms inside WebView2).
- Validate returned `state` strictly, exchange code for tokens via `reqwest`, save tokens into DPAPI Vault, close the loopback listener immediately, and return a clean HTML "Connected — you may close this tab" page.
- Support optional user-supplied `custom_client_id` (BYOK — `ASM-05`) stored in `app_settings`.

## 5. Verification Tests
- Write Rust integration tests using in-memory / temp-file SQLite databases verifying:
  - Migration idempotency & seed rows present.
  - `ON DELETE CASCADE` on account disconnect preserves `LOCAL` playlists and deletes `SYNC` playlists.
  - `playback_state.current_queue_item_id` handles duplicate `track_id` entries in `playback_queue_items` unambiguously.
  - `clear_cache()` removes expired orphan tracks while preserving queued/liked/cross-matched tracks.
