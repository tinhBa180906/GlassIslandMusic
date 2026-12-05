---
name: rust-realtime-audio-dsp
description: Real-time Rust audio decoding, resampling, lock-free playback, FFT frequency visualization, and unified multi-provider streaming (YouTube Music, SoundCloud, Spotify librespot/Cross-Match) using symphonia, rubato, ringbuf, cpal, and rustfft. Use when implementing src-tauri/src/audio/*, playback/*, or providers/*.
---

# Rust Real-Time Audio DSP & Unified Music Engine — GlassIsland Music

## Core Mission
Build a glitch-free, low-latency (`<= 300ms` control response) unified audio pipeline in Rust that plays YouTube Music, SoundCloud, and Spotify seamlessly through one audio device with genuine real-time 16-band FFT visualization (`FR-C01`..`FR-C06`, `NFR-02`, `NFR-03`).

## 1. Lock-Free Audio Pipeline Architecture
```text
[Network/librespot Stream]
        │
        ▼ (Tokio Async Buffer / Bounded Channel)
[Decoder & Resampler OS Thread]
  symphonia (Opus/M4A/MP3/AAC) ──► rubato (resample -> WASAPI rate, e.g., 48kHz)
        │                                       │
        │ (Lock-Free SPSC ringbuf: ~200ms)      └──► [FFT Tap Buffer (1024 samples)]
        ▼                                                  │
[cpal WASAPI Output Thread (Real-Time)]                    ▼ (rustfft @ 30-60Hz)
  Reads ringbuf -> applies smoothed gain/mute       16 log-spaced bands (f32[16])
  ZERO malloc, ZERO blocking Mutex, ZERO I/O        ──► Tauri Binary Channel (64B)
```

### Hard Real-Time Rules (cpal Callback)
- NEVER allocate memory (`Vec::new`, `String`, `Box`) inside the `cpal` data callback.
- NEVER lock a `std::sync::Mutex` or `tokio::sync::Mutex` inside the callback. Use `AtomicU32` (for f32 volume bits), `AtomicBool` (paused/muted), and lock-free `ringbuf::Consumer<f32>`.
- Apply short linear gain ramping (~10ms) on Play/Pause/Seek/Volume changes to eliminate audible clicks/pops.
- Handle WASAPI default output device changes (unplugging headphones / switching Bluetooth) by rebuilding the `cpal` stream cleanly without losing playback position.

## 2. Sample Rate Normalization (`rubato`)
- YouTube Music Opus streams are typically **48,000 Hz**; SoundCloud MP3/AAC and Spotify `librespot` PCM are typically **44,100 Hz**.
- Always inspect the decoded track's `sample_rate` and channel count, convert mono->stereo if needed, and resample via `rubato` to match the active `cpal` stream sample rate. Never restart the hardware audio device between tracks unless the hardware device itself changed.

## 3. 16-Band Real-Time FFT Visualizer (`FR-C02`)
- Window size: `1024` samples (Hann window applied before `rustfft` forward transform).
- Map magnitude spectrum to **16 logarithmically spaced frequency bins** emphasizing perceptual musical energy (`40 Hz` to `14,000 Hz`, boosting Bass & Mid readability for compact 5-bar / expanded 16-bar visualizers).
- Convert to dB scale, normalize to `[0.0, 1.0]`, and apply asymmetric attack/release smoothing (fast attack `0.75`, smooth decay `0.20`) so bars look fluid and decay gracefully to `0.0` upon Pause.
- Emit as raw `64 bytes` (`[f32; 16]` little-endian) over Tauri Binary Channel at `30Hz` (Compact) or `60Hz` (Expanded). Stop emitting when paused and bars reach zero.

## 4. Provider Trait & Resilience (`FR-C04`, `FR-C05`, `RSK-01`, `RSK-02`)
- All music sources implement `providers::traits::MusicProvider`:
  - **`YtmProvider`:** Native InnerTube API client for search & stream extraction; automatic fallback to sidecar `yt-dlp` extractor if signature/cipher fails (`ASM-04`).
  - **`SoundCloudProvider`:** SoundCloud API v2 with automatic `client_id` discovery/caching and HLS/progressive stream resolver; flag Go+ 30s preview tracks (`ASM-06`).
  - **`SpotifyHybridProvider`:**
    - Inspects `provider_accounts.account_tier`:
    - `PREMIUM`: streams PCM directly via `librespot` Spotify Connect session into the same `rubato -> ringbuf` pipeline (bypassing `symphonia` container demuxing).
    - `FREE`: uses Spotify Web API for search/playlists, then delegates audio resolution to `CrossMatcher`.
- **`CrossMatcher` Algorithm (`FR-C05`):**
  1. Check `cross_match_mappings` in SQLite by `source_track_id` (`< 10ms` instant hit).
  2. Cache miss -> search YouTube Music using `isrc_code` first (`confidence = 1.0`).
  3. Fallback -> normalized fuzzy query `"{title} {artist} audio"` filtered by duration delta `<= 5000ms` and excluding unrelated remixes/live versions (`confidence = 0.75..0.95`).
  4. Persist target track in `tracks` and mapping in `cross_match_mappings`.
- **Retry & Offline Handling (`NFR-05`):** Retry transient network/expired-URL failures with Exponential Backoff (`2s -> 4s -> 8s`, max `30s`). After exhaustion, emit `SPLIT_PILL_TOAST` error and advance cleanly to next queue item.

## 5. Verification & Unit Testing
- Unit test `ringbuf` + `rubato` resampling (44.1kHz -> 48kHz sine wave test without NaN/clipping).
- Unit test `rustfft` output with synthetic 440Hz sine wave verifying peak energy lands in the expected mid-band bin and decays to 0 on silence.
- Unit test `CrossMatcher` scoring logic with mock ISRC hits, fuzzy matches, and duration-mismatch rejections.
