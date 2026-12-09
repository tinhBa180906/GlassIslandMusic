//! Chunked disk streaming writer for Screen Video & Voice Audio recordings (`FEAT-3.6.0`).
//! Streams incoming WebM/WAV chunks straight to disk with zero RAM accumulation.

use std::collections::HashMap;
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::core::CoreError;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RecordingSessionInfo {
    pub session_id: String,
    pub file_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RecordingFinishResult {
    pub file_path: String,
    pub bytes_written: u64,
}

struct ActiveRecordingFile {
    file: File,
    file_path: PathBuf,
    bytes_written: u64,
}

fn active_recordings() -> &'static Mutex<HashMap<String, ActiveRecordingFile>> {
    static MAP: OnceLock<Mutex<HashMap<String, ActiveRecordingFile>>> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Builds a sanitized recording filename restricted to allowlisted `kind` (`"video" | "audio"`)
/// and `ext` (`"webm" | "wav"`).
pub fn build_recording_filename(kind: &str, ext: &str, timestamp_secs: u64) -> String {
    let safe_kind = if kind.trim().eq_ignore_ascii_case("audio") {
        "audio"
    } else {
        "video"
    };
    let clean_ext = ext.trim().trim_start_matches('.').to_ascii_lowercase();
    let safe_ext = if clean_ext == "wav" { "wav" } else { "webm" };
    format!("glassisland_{safe_kind}_{timestamp_secs}.{safe_ext}")
}

fn recordings_folder_for_kind(kind: &str) -> Result<PathBuf, CoreError> {
    let profile = std::env::var_os("USERPROFILE")
        .map(PathBuf::from)
        .ok_or_else(|| {
            CoreError::Internal("USERPROFILE environment variable missing".to_owned())
        })?;
    let parent = if kind.trim().eq_ignore_ascii_case("audio") {
        "Music"
    } else {
        "Videos"
    };
    Ok(profile.join(parent).join("GlassIsland Recordings"))
}

pub fn recording_start_file(
    kind: &str,
    extension: &str,
) -> Result<RecordingSessionInfo, CoreError> {
    let folder = recordings_folder_for_kind(kind)?;
    std::fs::create_dir_all(&folder)
        .map_err(|err| CoreError::Internal(format!("Failed to create recordings folder: {err}")))?;

    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let filename = build_recording_filename(kind, extension, ts);
    let file_path = folder.join(&filename);

    let file = OpenOptions::new()
        .create(true)
        .truncate(true)
        .write(true)
        .open(&file_path)
        .map_err(|err| CoreError::Internal(format!("Failed to open recording file: {err}")))?;

    let session_id = Uuid::new_v4().to_string();
    let path_str = file_path.to_string_lossy().into_owned();

    let mut guard = active_recordings()
        .lock()
        .map_err(|_| CoreError::Internal("Recording file registry mutex poisoned".to_owned()))?;
    guard.insert(
        session_id.clone(),
        ActiveRecordingFile {
            file,
            file_path,
            bytes_written: 0,
        },
    );

    Ok(RecordingSessionInfo {
        session_id,
        file_path: path_str,
    })
}

pub fn recording_append_chunk(session_id: &str, chunk: &[u8]) -> Result<u64, CoreError> {
    if session_id.trim().is_empty() {
        return Err(CoreError::Validation(
            "Empty recording session ID".to_owned(),
        ));
    }
    let mut guard = active_recordings()
        .lock()
        .map_err(|_| CoreError::Internal("Recording file registry mutex poisoned".to_owned()))?;
    let entry = guard
        .get_mut(session_id)
        .ok_or_else(|| CoreError::Validation(format!("Unknown recording session: {session_id}")))?;

    if !chunk.is_empty() {
        entry.file.write_all(chunk).map_err(|err| {
            CoreError::Internal(format!("Failed to write recording chunk: {err}"))
        })?;
        entry.bytes_written = entry.bytes_written.saturating_add(chunk.len() as u64);
    }

    Ok(entry.bytes_written)
}

pub fn recording_finish_file(
    session_id: &str,
    discard: bool,
) -> Result<RecordingFinishResult, CoreError> {
    let mut guard = active_recordings()
        .lock()
        .map_err(|_| CoreError::Internal("Recording file registry mutex poisoned".to_owned()))?;
    let mut entry = guard
        .remove(session_id)
        .ok_or_else(|| CoreError::Validation(format!("Unknown recording session: {session_id}")))?;
    drop(guard);

    let _ = entry.file.flush();
    let bytes_written = entry.bytes_written;
    let file_path = entry.file_path;
    drop(entry.file);

    if discard {
        let _ = std::fs::remove_file(&file_path);
    }

    Ok(RecordingFinishResult {
        file_path: file_path.to_string_lossy().into_owned(),
        bytes_written,
    })
}

/// Opens Windows Explorer selecting the given existing file (or opening it if it's a directory).
pub fn open_path_in_explorer(path: &str) -> Result<(), CoreError> {
    let trimmed = path.trim();
    let target = Path::new(trimmed);
    if trimmed.is_empty() || !target.exists() {
        return Err(CoreError::Validation(
            "Target file or folder does not exist".to_owned(),
        ));
    }

    let mut cmd = std::process::Command::new("explorer.exe");
    if target.is_file() {
        cmd.arg(format!("/select,{trimmed}"));
    } else {
        cmd.arg(trimmed);
    }
    cmd.spawn()
        .map_err(|err| CoreError::Win32(format!("Failed to launch Explorer: {err}")))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_sanitized_recording_filenames_from_allowlist() {
        assert_eq!(
            build_recording_filename("video", "webm", 1_700_000_000),
            "glassisland_video_1700000000.webm"
        );
        assert_eq!(
            build_recording_filename("audio", ".WAV", 1_700_000_123),
            "glassisland_audio_1700000123.wav"
        );
        // Untrusted kind/extension falls back cleanly to safe allowlist values
        assert_eq!(
            build_recording_filename("../../evil", "exe", 42),
            "glassisland_video_42.webm"
        );
    }
}
