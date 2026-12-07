use std::io::ErrorKind;

use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{Decoder, DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo};
use symphonia::core::io::{MediaSource, MediaSourceStream};
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::units::{Time, TimeBase};
use tracing::debug;

use crate::core::CoreError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DecodeStep {
    Decoded { frames: usize, timestamp_ms: u64 },
    EndOfStream,
}

/// Pure-Rust multi-format audio decoder backed by `symphonia`
/// (MP3, AAC, M4A/isomp4, Ogg Vorbis, WAV/PCM, FLAC).
pub struct SymphoniaDecoder {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn Decoder>,
    track_id: u32,
    sample_rate: u32,
    channels: usize,
    duration_ms: Option<u64>,
    time_base: Option<TimeBase>,
    sample_buf: Option<SampleBuffer<f32>>,
}

impl SymphoniaDecoder {
    pub fn open(
        reader: Box<dyn MediaSource>,
        hint_ext: Option<&str>,
        duration_override_ms: Option<u64>,
    ) -> Result<Self, CoreError> {
        let mut hint = Hint::new();
        if let Some(ext) = hint_ext {
            if !ext.trim().is_empty() {
                hint.with_extension(ext.trim());
            }
        }

        let mss = MediaSourceStream::new(reader, Default::default());
        let probed = symphonia::default::get_probe()
            .format(
                &hint,
                mss,
                &FormatOptions {
                    enable_gapless: true,
                    ..Default::default()
                },
                &MetadataOptions::default(),
            )
            .map_err(|err| format_probe_error(&err))?;

        let format = probed.format;
        let track = format
            .tracks()
            .iter()
            .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
            .ok_or_else(|| {
                CoreError::Audio("No supported audio track found in stream".to_owned())
            })?;

        let track_id = track.id;
        let codec_params = track.codec_params.clone();
        let sample_rate = codec_params.sample_rate.ok_or_else(|| {
            CoreError::Audio("Audio track missing sample_rate metadata".to_owned())
        })?;
        let channels = codec_params
            .channels
            .map(|c| c.count())
            .filter(|&c| c > 0)
            .unwrap_or(2);
        let time_base = codec_params.time_base;

        let probed_duration_ms = codec_params.n_frames.map(|n_frames| {
            if let Some(tb) = time_base {
                time_to_ms(tb.calc_time(n_frames))
            } else {
                (n_frames.saturating_mul(1000)) / u64::from(sample_rate)
            }
        });
        let duration_ms = duration_override_ms.or(probed_duration_ms);

        let decoder = symphonia::default::get_codecs()
            .make(&codec_params, &DecoderOptions::default())
            .map_err(|err| {
                CoreError::Audio(format!("Failed to initialize audio decoder: {err}"))
            })?;

        Ok(Self {
            format,
            decoder,
            track_id,
            sample_rate,
            channels,
            duration_ms,
            time_base,
            sample_buf: None,
        })
    }

    pub fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    pub fn channels(&self) -> usize {
        self.channels
    }

    pub fn duration_ms(&self) -> Option<u64> {
        self.duration_ms
    }

    /// Decodes the next audio packet into interleaved `f32` samples appended to `out`.
    pub fn next_packet_interleaved(&mut self, out: &mut Vec<f32>) -> Result<DecodeStep, CoreError> {
        out.clear();

        loop {
            let packet = match self.format.next_packet() {
                Ok(packet) => packet,
                Err(SymphoniaError::IoError(err)) if err.kind() == ErrorKind::UnexpectedEof => {
                    return Ok(DecodeStep::EndOfStream);
                }
                Err(SymphoniaError::ResetRequired) => {
                    self.decoder.reset();
                    continue;
                }
                Err(err) => {
                    return Err(CoreError::Audio(format!(
                        "Failed to read audio packet: {err}"
                    )));
                }
            };

            if packet.track_id() != self.track_id {
                continue;
            }

            let timestamp_ms = self.packet_timestamp_ms(packet.ts());

            match self.decoder.decode(&packet) {
                Ok(decoded) => {
                    let frames = decoded.frames();
                    if frames == 0 {
                        continue;
                    }
                    let spec = *decoded.spec();
                    self.channels = spec.channels.count().max(1);
                    let capacity = decoded.capacity() as u64;

                    let sample_buf = self
                        .sample_buf
                        .get_or_insert_with(|| SampleBuffer::<f32>::new(capacity, spec));
                    if sample_buf.capacity() < decoded.capacity() * self.channels {
                        *sample_buf = SampleBuffer::<f32>::new(capacity, spec);
                    }
                    sample_buf.copy_interleaved_ref(decoded);
                    out.extend_from_slice(sample_buf.samples());

                    return Ok(DecodeStep::Decoded {
                        frames,
                        timestamp_ms,
                    });
                }
                Err(SymphoniaError::DecodeError(msg)) => {
                    // Recoverable corrupted frame; skip cleanly without crashing playback.
                    debug!(error = %msg, "Skipping recoverable audio decode error");
                    continue;
                }
                Err(SymphoniaError::ResetRequired) => {
                    self.decoder.reset();
                    continue;
                }
                Err(err) => {
                    return Err(CoreError::Audio(format!("Audio decode error: {err}")));
                }
            }
        }
    }

    /// Seeks the stream to `target_ms` and resets internal decoder state.
    pub fn seek_ms(&mut self, target_ms: u64) -> Result<u64, CoreError> {
        let clamped_ms = self.duration_ms.map_or(target_ms, |dur| target_ms.min(dur));
        let secs = clamped_ms / 1000;
        let frac = (clamped_ms % 1000) as f64 / 1000.0;

        let seeked = self
            .format
            .seek(
                SeekMode::Accurate,
                SeekTo::Time {
                    time: Time::new(secs, frac),
                    track_id: Some(self.track_id),
                },
            )
            .map_err(|err| CoreError::Audio(format!("Audio seek failed: {err}")))?;

        self.decoder.reset();
        Ok(self.packet_timestamp_ms(seeked.actual_ts))
    }

    fn packet_timestamp_ms(&self, ts: u64) -> u64 {
        if let Some(tb) = self.time_base {
            time_to_ms(tb.calc_time(ts))
        } else {
            (ts.saturating_mul(1000)) / u64::from(self.sample_rate)
        }
    }
}

fn format_probe_error(err: &SymphoniaError) -> CoreError {
    let raw = err.to_string();
    if raw.to_ascii_lowercase().contains("adts") {
        return CoreError::Audio(
            "Unsupported multi-frame AAC ADTS stream from source; try another track".to_owned(),
        );
    }
    CoreError::Audio(format!("Failed to probe audio container: {raw}"))
}

fn time_to_ms(time: Time) -> u64 {
    let whole_ms = time.seconds.saturating_mul(1000);
    let frac_ms = (time.frac * 1000.0).round() as u64;
    whole_ms.saturating_add(frac_ms)
}

#[cfg(test)]
pub(crate) mod test_helpers {
    use std::f32::consts::PI;

    /// Generates a valid in-memory 16-bit PCM stereo WAV buffer (zero external audio files needed).
    pub fn generate_wav_bytes(sample_rate: u32, duration_secs: f32, freq_hz: f32) -> Vec<u8> {
        let channels: u16 = 2;
        let bits_per_sample: u16 = 16;
        let num_frames = (sample_rate as f32 * duration_secs).round() as usize;
        let data_bytes = (num_frames * usize::from(channels) * 2) as u32;
        let byte_rate = sample_rate * u32::from(channels) * u32::from(bits_per_sample / 8);
        let block_align = channels * (bits_per_sample / 8);

        let mut buf = Vec::with_capacity(44 + data_bytes as usize);
        buf.extend_from_slice(b"RIFF");
        buf.extend_from_slice(&(36 + data_bytes).to_le_bytes());
        buf.extend_from_slice(b"WAVE");
        buf.extend_from_slice(b"fmt ");
        buf.extend_from_slice(&16u32.to_le_bytes());
        buf.extend_from_slice(&1u16.to_le_bytes()); // PCM
        buf.extend_from_slice(&channels.to_le_bytes());
        buf.extend_from_slice(&sample_rate.to_le_bytes());
        buf.extend_from_slice(&byte_rate.to_le_bytes());
        buf.extend_from_slice(&block_align.to_le_bytes());
        buf.extend_from_slice(&bits_per_sample.to_le_bytes());
        buf.extend_from_slice(b"data");
        buf.extend_from_slice(&data_bytes.to_le_bytes());

        for i in 0..num_frames {
            let t = i as f32 / sample_rate as f32;
            let sample = ((2.0 * PI * freq_hz * t).sin() * 0.75 * i16::MAX as f32) as i16;
            buf.extend_from_slice(&sample.to_le_bytes());
            buf.extend_from_slice(&sample.to_le_bytes());
        }

        buf
    }
}

#[cfg(test)]
mod tests {
    use super::test_helpers::generate_wav_bytes;
    use super::*;
    use std::io::Cursor;

    #[test]
    fn decodes_in_memory_wav_seeks_and_reaches_eos() {
        let wav = generate_wav_bytes(44_100, 1.0, 440.0);
        let mut decoder = SymphoniaDecoder::open(Box::new(Cursor::new(wav)), Some("wav"), None)
            .expect("open wav decoder");

        assert_eq!(decoder.sample_rate(), 44_100);
        assert_eq!(decoder.channels(), 2);
        let dur = decoder.duration_ms().expect("duration present");
        assert!((dur as i64 - 1000).abs() <= 5, "unexpected duration {dur}");

        let mut samples = Vec::new();
        let first = decoder
            .next_packet_interleaved(&mut samples)
            .expect("decode first packet");
        assert!(matches!(first, DecodeStep::Decoded { frames, .. } if frames > 0));
        assert!(!samples.is_empty());

        // Seek to 500ms
        let resolved_ms = decoder.seek_ms(500).expect("seek to 500ms");
        assert!(
            (resolved_ms as i64 - 500).abs() <= 50,
            "expected ~500ms after seek, got {resolved_ms}"
        );

        // Drain to EndOfStream
        let mut total_frames_after_seek = 0usize;
        loop {
            match decoder
                .next_packet_interleaved(&mut samples)
                .expect("decode next")
            {
                DecodeStep::Decoded { frames, .. } => total_frames_after_seek += frames,
                DecodeStep::EndOfStream => break,
            }
        }
        assert!(
            total_frames_after_seek > 15_000 && total_frames_after_seek < 30_000,
            "unexpected remaining frames after 500ms seek: {total_frames_after_seek}"
        );
    }
}
