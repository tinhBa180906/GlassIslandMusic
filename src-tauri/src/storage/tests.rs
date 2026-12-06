use rusqlite::params;
use uuid::Uuid;

use crate::core::{
    AccountTier, CoreError, CrossMatchMethod, HotkeyBinding, LyricsData, PlaylistSourceType,
    ProviderKind, RepeatMode, SettingCategory, SyncedLyricLine,
};
use crate::storage::db::{backup_path_for, Database};
use crate::storage::maintenance::{clear_cache_with_limits, factory_reset};
use crate::storage::repositories::accounts::{AccountsRepository, UpsertAccountInput};
use crate::storage::repositories::cross_match::{CrossMatchRepository, UpsertCrossMatchInput};
use crate::storage::repositories::history::HistoryRepository;
use crate::storage::repositories::lyrics::LyricsRepository;
use crate::storage::repositories::playback_state::{
    PlaybackStateRepository, UpdatePlaybackStateInput,
};
use crate::storage::repositories::playlists::{
    PlaylistsRepository, UpsertSyncPlaylistInput, LOCAL_LIKED_PLAYLIST_ID,
};
use crate::storage::repositories::queue::QueueRepository;
use crate::storage::repositories::settings::SettingsRepository;
use crate::storage::repositories::tracks::{TracksRepository, UpsertTrackInput};

fn sample_track(provider: ProviderKind, ext_id: &str, title: &str) -> UpsertTrackInput {
    UpsertTrackInput {
        provider,
        provider_track_id: ext_id.to_owned(),
        title: title.to_owned(),
        artist: "Test Artist".to_owned(),
        album: Some("Test Album".to_owned()),
        duration_ms: 180_000,
        artwork_url: Some("https://example.com/art.jpg".to_owned()),
        isrc_code: Some(format!("USRC{ext_id}")),
        is_preview: false,
    }
}

#[test]
fn verifies_default_v1_seeds_and_migration_idempotency() {
    let db = Database::open_in_memory().expect("open in-memory db");

    // 1. Singleton playback_state
    let state = PlaybackStateRepository::new(&db)
        .get()
        .expect("get playback_state");
    assert_eq!(state.state_id, 1);
    assert_eq!(state.current_queue_item_id, None);
    assert_eq!(state.position_ms, 0);
    assert_eq!(state.volume_pct, 80);
    assert!(!state.is_muted);
    assert!(!state.shuffle_mode);
    assert_eq!(state.repeat_mode, RepeatMode::Off);

    // 2. Default local playlist "Liked Across Platforms"
    let playlists = PlaylistsRepository::new(&db)
        .list_all(false)
        .expect("list playlists");
    assert_eq!(playlists.len(), 1);
    assert_eq!(playlists[0].playlist_id, LOCAL_LIKED_PLAYLIST_ID);
    assert_eq!(playlists[0].name, "Liked Across Platforms");
    assert_eq!(playlists[0].source_type, PlaylistSourceType::Local);
    assert_eq!(playlists[0].provider, None);

    // 3. Default app_settings
    let settings_repo = SettingsRepository::new(&db);
    let glass_mode = settings_repo
        .get_by_key("glass_mode")
        .expect("get glass_mode")
        .expect("glass_mode seeded");
    assert_eq!(glass_mode.value, "AUTO");
    assert_eq!(glass_mode.category, SettingCategory::Ui);

    // 4. Default hotkey_bindings (ASM-02: Ctrl+Shift+Space)
    let hotkeys = settings_repo.list_hotkeys().expect("list hotkeys");
    assert_eq!(hotkeys.len(), 5);
    assert!(hotkeys
        .iter()
        .any(|hk| hk.action_id == "SEARCH" && hk.shortcut == "Ctrl+Shift+Space" && hk.enabled));
}

#[test]
fn file_backed_db_uses_wal_foreign_keys_and_creates_bak_before_migration() {
    let temp_dir = std::env::temp_dir().join(format!("glassisland_db_test_{}", Uuid::new_v4()));
    std::fs::create_dir_all(&temp_dir).expect("create temp dir");
    let db_path = temp_dir.join("app.db");
    let bak_path = backup_path_for(&db_path);

    // Seed a pre-existing non-empty SQLite file without refinery_schema_history
    {
        let raw_conn = rusqlite::Connection::open(&db_path).expect("create seed db file");
        raw_conn
            .execute_batch("CREATE TABLE legacy_placeholder (id INTEGER PRIMARY KEY);")
            .expect("write placeholder table");
    }
    assert!(!bak_path.exists());

    // Opening should create app.db.bak before applying V1 migration
    let db = Database::open(&db_path).expect("open file-backed db");
    assert!(bak_path.exists(), "expected pre-migration app.db.bak");

    let (journal_mode, foreign_keys): (String, i64) = db
        .with_conn(|conn| {
            let jm: String = conn
                .query_row("PRAGMA journal_mode;", [], |row| row.get(0))
                .map_err(|e| CoreError::Database(e.to_string()))?;
            let fk: i64 = conn
                .query_row("PRAGMA foreign_keys;", [], |row| row.get(0))
                .map_err(|e| CoreError::Database(e.to_string()))?;
            Ok((jm, fk))
        })
        .expect("query pragmas");

    assert_eq!(journal_mode.to_lowercase(), "wal");
    assert_eq!(foreign_keys, 1);

    // Re-opening an already-migrated DB is idempotent
    drop(db);
    let _reopened = Database::open(&db_path).expect("reopen migrated db");

    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn asm01_duplicate_track_in_queue_and_on_delete_set_null() {
    let db = Database::open_in_memory().expect("open in-memory db");
    let tracks_repo = TracksRepository::new(&db);
    let queue_repo = QueueRepository::new(&db);
    let state_repo = PlaybackStateRepository::new(&db);

    let track_id = tracks_repo
        .upsert(&sample_track(ProviderKind::Ytm, "yt1", "Duplicate Song"))
        .expect("upsert track");

    // Insert the SAME track_id twice into playback_queue_items
    let first_item_id = queue_repo.append_track(&track_id).expect("append 1st");
    let second_item_id = queue_repo.append_track(&track_id).expect("append 2nd");
    assert_ne!(first_item_id, second_item_id);

    // Point singleton playback_state to the 2nd queue item
    state_repo
        .update(&UpdatePlaybackStateInput {
            current_queue_item_id: Some(second_item_id.clone()),
            position_ms: 15_000,
            volume_pct: 70,
            is_muted: false,
            shuffle_mode: false,
            repeat_mode: RepeatMode::Off,
        })
        .expect("update playback_state");

    // Removing the 1st queue item must NOT affect current_queue_item_id
    assert!(queue_repo.remove_item(&first_item_id).expect("remove 1st"));
    let state_after_first = state_repo.get().expect("get state");
    assert_eq!(
        state_after_first.current_queue_item_id.as_deref(),
        Some(second_item_id.as_str())
    );

    // Removing the 2nd queue item triggers ON DELETE SET NULL
    assert!(queue_repo.remove_item(&second_item_id).expect("remove 2nd"));
    let state_after_second = state_repo.get().expect("get state");
    assert_eq!(state_after_second.current_queue_item_id, None);
}

#[test]
fn account_disconnect_cascades_sync_playlists_but_preserves_local_playlists() {
    let db = Database::open_in_memory().expect("open in-memory db");
    let accounts_repo = AccountsRepository::new(&db);
    let tracks_repo = TracksRepository::new(&db);
    let playlists_repo = PlaylistsRepository::new(&db);

    let account = accounts_repo
        .upsert(&UpsertAccountInput {
            provider: ProviderKind::Sp,
            external_user_id: "sp_user_1".into(),
            display_name: "Alice".into(),
            avatar_url: None,
            account_tier: AccountTier::Premium,
            credential_ref: "oauth_spotify_tokens".into(),
        })
        .expect("upsert account");

    let t1 = tracks_repo
        .upsert(&sample_track(ProviderKind::Sp, "sp1", "Liked Track"))
        .expect("upsert t1");
    let t2 = tracks_repo
        .upsert(&sample_track(ProviderKind::Sp, "sp2", "Synced Track"))
        .expect("upsert t2");

    // Add t1 to LOCAL liked playlist
    assert!(playlists_repo.toggle_like_track(&t1).expect("like t1"));

    // Create a SYNC playlist owned by Spotify account with t2
    let sync_pl_id = playlists_repo
        .upsert_sync_playlist(&UpsertSyncPlaylistInput {
            account_id: account.account_id.clone(),
            provider_playlist_id: "sp_pl_99".into(),
            name: "Discover Weekly".into(),
            artwork_url: None,
        })
        .expect("upsert sync playlist");
    playlists_repo
        .replace_tracks(&sync_pl_id, std::slice::from_ref(&t2))
        .expect("add track to sync playlist");

    // Disconnect account
    assert!(accounts_repo
        .delete_by_provider(ProviderKind::Sp)
        .expect("delete account"));

    // SYNC playlist must be gone, LOCAL playlist and its liked track must remain intact
    let remaining = playlists_repo.list_all(true).expect("list playlists");
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].playlist_id, LOCAL_LIKED_PLAYLIST_ID);
    assert_eq!(remaining[0].track_count, 1);
    assert_eq!(
        remaining[0].tracks.as_ref().expect("tracks loaded")[0].track_id,
        t1
    );
}

#[test]
fn enforces_check_and_unique_constraints() {
    let db = Database::open_in_memory().expect("open in-memory db");

    // 1. Invalid provider CHECK
    let bad_provider = db.with_conn(|conn| {
        conn.execute(
            "INSERT INTO tracks (track_id, provider, provider_track_id, title, artist, duration_ms)
             VALUES ('t-bad', 'APPLE', '1', 'x', 'y', 1000)",
            [],
        )
        .map_err(|e| CoreError::Database(e.to_string()))
    });
    assert!(bad_provider.is_err());

    // 2. Invalid repeat_mode CHECK
    let bad_repeat = db.with_conn(|conn| {
        conn.execute(
            "UPDATE playback_state SET repeat_mode = 'FOREVER' WHERE state_id = 1",
            [],
        )
        .map_err(|e| CoreError::Database(e.to_string()))
    });
    assert!(bad_repeat.is_err());

    // 3. Second playback_state row (state_id = 2) rejected
    let bad_singleton = db.with_conn(|conn| {
        conn.execute("INSERT INTO playback_state (state_id) VALUES (2)", [])
            .map_err(|e| CoreError::Database(e.to_string()))
    });
    assert!(bad_singleton.is_err());

    // 4. Out-of-range confidence CHECK in cross_match_mappings
    let tracks_repo = TracksRepository::new(&db);
    let src = tracks_repo
        .upsert(&sample_track(ProviderKind::Sp, "c1", "Src"))
        .expect("upsert src");
    let dst = tracks_repo
        .upsert(&sample_track(ProviderKind::Ytm, "c2", "Dst"))
        .expect("upsert dst");
    let bad_conf = CrossMatchRepository::new(&db).upsert(&UpsertCrossMatchInput {
        source_track_id: src,
        target_track_id: dst,
        match_method: CrossMatchMethod::Fuzzy,
        confidence: 1.5,
        verified_by_user: false,
    });
    assert!(bad_conf.is_err());

    // 5. Duplicate hotkey shortcut maps to CoreError::HotkeyConflict
    let conflict = SettingsRepository::new(&db).upsert_hotkey(&HotkeyBinding {
        action_id: "NEXT".into(),
        shortcut: "Ctrl+Shift+Space".into(), // already bound to SEARCH
        enabled: true,
    });
    assert!(matches!(conflict, Err(CoreError::HotkeyConflict(_))));
}

#[test]
fn cross_match_protects_verified_by_user_override() {
    let db = Database::open_in_memory().expect("open in-memory db");
    let tracks_repo = TracksRepository::new(&db);
    let cm_repo = CrossMatchRepository::new(&db);

    let src = tracks_repo
        .upsert(&sample_track(ProviderKind::Sp, "cm_src", "Source"))
        .expect("src");
    let manual_dst = tracks_repo
        .upsert(&sample_track(
            ProviderKind::Ytm,
            "cm_manual",
            "Manual Target",
        ))
        .expect("manual_dst");
    let auto_dst = tracks_repo
        .upsert(&sample_track(ProviderKind::Ytm, "cm_auto", "Auto Target"))
        .expect("auto_dst");

    // User manually verifies mapping
    cm_repo
        .upsert(&UpsertCrossMatchInput {
            source_track_id: src.clone(),
            target_track_id: manual_dst.clone(),
            match_method: CrossMatchMethod::Manual,
            confidence: 1.0,
            verified_by_user: true,
        })
        .expect("upsert manual");

    // Automatic matcher tries to overwrite -> must be ignored
    cm_repo
        .upsert(&UpsertCrossMatchInput {
            source_track_id: src.clone(),
            target_track_id: auto_dst,
            match_method: CrossMatchMethod::Fuzzy,
            confidence: 0.85,
            verified_by_user: false,
        })
        .expect("attempt auto overwrite");

    let stored = cm_repo
        .get_by_source_track_id(&src)
        .expect("query mapping")
        .expect("mapping exists");
    assert_eq!(stored.target_track_id, manual_dst);
    assert_eq!(stored.match_method, CrossMatchMethod::Manual);
}

#[test]
fn clear_cache_evicts_expired_orphans_and_prunes_lru_lyrics_safely() {
    let db = Database::open_in_memory().expect("open in-memory db");
    let tracks_repo = TracksRepository::new(&db);
    let playlists_repo = PlaylistsRepository::new(&db);
    let queue_repo = QueueRepository::new(&db);
    let cm_repo = CrossMatchRepository::new(&db);
    let lyrics_repo = LyricsRepository::new(&db);
    let history_repo = HistoryRepository::new(&db);

    let orphan_old = tracks_repo
        .upsert(&sample_track(ProviderKind::Ytm, "orphan_old", "Old Orphan"))
        .expect("orphan_old");
    let queued_old = tracks_repo
        .upsert(&sample_track(ProviderKind::Ytm, "queued_old", "Queued Old"))
        .expect("queued_old");
    let liked_old = tracks_repo
        .upsert(&sample_track(ProviderKind::Ytm, "liked_old", "Liked Old"))
        .expect("liked_old");
    let cm_src_old = tracks_repo
        .upsert(&sample_track(ProviderKind::Sp, "cm_src_old", "CM Src"))
        .expect("cm_src_old");
    let cm_dst_old = tracks_repo
        .upsert(&sample_track(ProviderKind::Ytm, "cm_dst_old", "CM Dst"))
        .expect("cm_dst_old");
    let recent_played_old = tracks_repo
        .upsert(&sample_track(ProviderKind::Sc, "recent_old", "Recent Play"))
        .expect("recent_old");

    // Reference protected tracks
    queue_repo.append_track(&queued_old).expect("queue");
    playlists_repo.toggle_like_track(&liked_old).expect("like");
    cm_repo
        .upsert(&UpsertCrossMatchInput {
            source_track_id: cm_src_old.clone(),
            target_track_id: cm_dst_old.clone(),
            match_method: CrossMatchMethod::Isrc,
            confidence: 1.0,
            verified_by_user: false,
        })
        .expect("cm");
    history_repo
        .record_play(&recent_played_old, 60_000)
        .expect("history");

    // Backdate ALL tracks to 45 days ago
    db.with_conn(|conn| {
        conn.execute(
            "UPDATE tracks SET cached_at = datetime('now', '-45 days')",
            [],
        )
        .map_err(|e| CoreError::Database(e.to_string()))
    })
    .expect("backdate tracks");

    // Insert 4 lyrics entries with distinct last_accessed_at timestamps
    for (idx, tid) in [&queued_old, &liked_old, &cm_src_old, &recent_played_old]
        .iter()
        .enumerate()
    {
        lyrics_repo
            .upsert(&LyricsData {
                track_id: (*tid).clone(),
                synced: true,
                lines: vec![SyncedLyricLine {
                    time_ms: 1000,
                    text: format!("Line {idx}"),
                }],
                source: "lrclib".into(),
            })
            .expect("upsert lyrics");
        db.with_conn(|conn| {
            conn.execute(
                "UPDATE lyrics_cache SET last_accessed_at = datetime('now', ?1) WHERE track_id = ?2",
                params![format!("-{} minutes", 10 - idx), tid],
            )
            .map_err(|e| CoreError::Database(e.to_string()))
        })
        .expect("set lru timestamp");
    }

    // Run clear_cache keeping at most 2 lyrics rows
    let report = clear_cache_with_limits(&db, 2).expect("clear_cache");
    assert_eq!(report.tracks_removed, 1);
    assert_eq!(report.lyrics_removed, 2);

    // Orphan removed; all 5 protected tracks preserved
    assert!(tracks_repo.get_by_id(&orphan_old).expect("q").is_none());
    assert!(tracks_repo.get_by_id(&queued_old).expect("q").is_some());
    assert!(tracks_repo.get_by_id(&liked_old).expect("q").is_some());
    assert!(tracks_repo.get_by_id(&cm_src_old).expect("q").is_some());
    assert!(tracks_repo.get_by_id(&cm_dst_old).expect("q").is_some());
    assert!(tracks_repo
        .get_by_id(&recent_played_old)
        .expect("q")
        .is_some());

    // Only the 2 most recently accessed lyrics remain
    assert_eq!(lyrics_repo.count().expect("count lyrics"), 2);
    assert!(lyrics_repo
        .get_by_track_id(&cm_src_old)
        .expect("l")
        .is_some());
    assert!(lyrics_repo
        .get_by_track_id(&recent_played_old)
        .expect("l")
        .is_some());
}

#[test]
fn factory_reset_clears_user_data_and_restores_defaults() {
    let db = Database::open_in_memory().expect("open in-memory db");
    let accounts_repo = AccountsRepository::new(&db);
    let tracks_repo = TracksRepository::new(&db);
    let settings_repo = SettingsRepository::new(&db);
    let state_repo = PlaybackStateRepository::new(&db);

    accounts_repo
        .upsert(&UpsertAccountInput {
            provider: ProviderKind::Ytm,
            external_user_id: "ytm_1".into(),
            display_name: "Bob".into(),
            avatar_url: None,
            account_tier: AccountTier::Free,
            credential_ref: "session_ytm_cookie".into(),
        })
        .expect("upsert account");
    let tid = tracks_repo
        .upsert(&sample_track(ProviderKind::Ytm, "t1", "Song"))
        .expect("upsert track");
    PlaylistsRepository::new(&db)
        .toggle_like_track(&tid)
        .expect("like");
    settings_repo
        .upsert("glass_mode", "ECO", SettingCategory::Ui)
        .expect("set ECO");
    state_repo.update_position(99_000).expect("set pos");

    factory_reset(&db).expect("factory_reset");

    assert!(accounts_repo.list_all().expect("accounts").is_empty());
    assert_eq!(
        settings_repo
            .get_by_key("glass_mode")
            .expect("get")
            .expect("exists")
            .value,
        "AUTO"
    );
    let state = state_repo.get().expect("state");
    assert_eq!(state.position_ms, 0);
    assert_eq!(state.volume_pct, 80);
    let pls = PlaylistsRepository::new(&db).list_all(false).expect("pls");
    assert_eq!(pls.len(), 1);
    assert_eq!(pls[0].playlist_id, LOCAL_LIKED_PLAYLIST_ID);
    assert_eq!(pls[0].track_count, 0);
}

#[test]
fn queue_reorder_and_play_next_work_transactionally() {
    let db = Database::open_in_memory().expect("open in-memory db");
    let tracks_repo = TracksRepository::new(&db);
    let queue_repo = QueueRepository::new(&db);

    let t1 = tracks_repo
        .upsert(&sample_track(ProviderKind::Ytm, "q1", "First"))
        .expect("t1");
    let t2 = tracks_repo
        .upsert(&sample_track(ProviderKind::Ytm, "q2", "Second"))
        .expect("t2");
    let t3 = tracks_repo
        .upsert(&sample_track(ProviderKind::Ytm, "q3", "Third"))
        .expect("t3");

    queue_repo
        .replace_queue(&[t1.clone(), t3.clone()])
        .expect("replace");
    queue_repo
        .insert_play_next(&t2, Some(0))
        .expect("play next");

    let items = queue_repo.list_ordered().expect("list");
    assert_eq!(
        items
            .iter()
            .map(|i| i.track.track_id.as_str())
            .collect::<Vec<_>>(),
        vec![t1.as_str(), t2.as_str(), t3.as_str()]
    );

    queue_repo.reorder(2, 0).expect("reorder 2 -> 0");
    let reordered = queue_repo.list_ordered().expect("list reordered");
    assert_eq!(
        reordered
            .iter()
            .map(|i| i.track.track_id.as_str())
            .collect::<Vec<_>>(),
        vec![t3.as_str(), t1.as_str(), t2.as_str()]
    );
}
