/**
 * Pure, deterministic geometry & formatting helpers for the Music Scrubber (`FEAT-4.1.0`).
 * Zero DOM/React dependencies — unit-tested directly via `node --test`.
 */

export type MusicScrubberStyle = "liquid_wave" | "waveform" | "minimal";

export const DEFAULT_MUSIC_SCRUBBER_STYLE: MusicScrubberStyle = "liquid_wave";

export const MUSIC_SCRUBBER_STYLE_LABELS: Record<MusicScrubberStyle, string> = {
  liquid_wave: "Liquid Wave",
  waveform: "Waveform",
  minimal: "Minimal",
};

export function isMusicScrubberStyle(value: unknown): value is MusicScrubberStyle {
  return value === "liquid_wave" || value === "waveform" || value === "minimal";
}

/**
 * Cycles scrubber visual style: `liquid_wave -> waveform -> minimal -> liquid_wave`.
 */
export function cycleMusicScrubberStyle(
  current: MusicScrubberStyle,
): MusicScrubberStyle {
  if (current === "liquid_wave") return "waveform";
  if (current === "waveform") return "minimal";
  return "liquid_wave";
}

function fnv1aHash(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Generates `barCount` deterministic normalized acoustic waveform heights in `[0.22, 1.0]`
 * seeded from `title + artist` with a smooth musical envelope and neighbor blending.
 */
export function generateTrackWaveformBars(
  seed: string,
  barCount = 48,
): number[] {
  const count = Math.max(1, Math.min(256, Math.floor(barCount)));
  const cleanSeed = seed.trim() || "glassisland-default";
  let state = fnv1aHash(cleanSeed) || 0x9e3779b9;

  const nextRand = (): number => {
    // xorshift32 PRNG
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) % 10000) / 10000;
  };

  // Phase offsets seeded per track for organic phrasing swells
  const phase1 = nextRand() * Math.PI * 2;
  const phase2 = nextRand() * Math.PI * 2;

  const raw: number[] = [];
  for (let i = 0; i < count; i += 1) {
    const t = count > 1 ? i / (count - 1) : 0.5;
    // Gentle intro/outro taper + musical verse/chorus phrasing
    const edgeEnvelope = 0.58 + 0.42 * Math.sin(Math.PI * t);
    const phrase =
      0.5 +
      0.28 * Math.sin(t * Math.PI * 4.5 + phase1) +
      0.18 * Math.sin(t * Math.PI * 10.2 + phase2);
    const jitter = 0.62 + nextRand() * 0.38;
    raw.push(edgeEnvelope * phrase * jitter);
  }

  // Smooth neighbor blend (0.22 / 0.56 / 0.22) so bars flow musically rather than white noise
  const smoothed: number[] = [];
  let maxVal = 0.001;
  for (let i = 0; i < count; i += 1) {
    const prev = raw[Math.max(0, i - 1)] ?? raw[i] ?? 0.5;
    const curr = raw[i] ?? 0.5;
    const next = raw[Math.min(count - 1, i + 1)] ?? raw[i] ?? 0.5;
    const blended = prev * 0.22 + curr * 0.56 + next * 0.22;
    smoothed.push(blended);
    if (blended > maxVal) maxVal = blended;
  }

  return smoothed.map((val) => {
    const normalized = val / maxVal;
    const clamped = 0.22 + normalized * 0.78;
    return Math.round(Math.max(0.22, Math.min(1.0, clamped)) * 1000) / 1000;
  });
}

/**
 * Builds a seamless repeating SVG sine-wave path spanning `0..=(width + wavelength)`
 * vertically centered at `height / 2` so CSS `translate3d(0 -> -wavelength px)` loops seamlessly.
 * When `amplitude <= 0.05`, returns a crisp flat horizontal line.
 */
export function buildSineWaveSvgPath(
  width: number,
  height: number,
  wavelength: number,
  amplitude: number,
): string {
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 240;
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 14;
  const safeWave = Number.isFinite(wavelength) && wavelength >= 4 ? wavelength : 24;
  const safeAmp = Number.isFinite(amplitude) ? Math.max(0, amplitude) : 0;

  const midY = Math.round((safeHeight / 2) * 100) / 100;
  const totalWidth = Math.ceil(safeWidth + safeWave);

  if (safeAmp <= 0.05) {
    return `M 0 ${midY} L ${totalWidth} ${midY}`;
  }

  const maxAmp = Math.max(0.1, safeHeight / 2 - 1.2);
  const clampedAmp = Math.min(safeAmp, maxAmp);
  const halfWave = safeWave / 2;
  const quarterWave = safeWave / 4;
  const cycles = Math.ceil(totalWidth / safeWave) + 1;

  const parts: string[] = [`M 0 ${midY}`];
  for (let c = 0; c < cycles; c += 1) {
    const x0 = c * safeWave;
    const xQ1 = Math.round((x0 + quarterWave) * 100) / 100;
    const xHalf = Math.round((x0 + halfWave) * 100) / 100;
    const xQ3 = Math.round((x0 + halfWave + quarterWave) * 100) / 100;
    const xEnd = Math.round((x0 + safeWave) * 100) / 100;
    const yPeak = Math.round((midY - clampedAmp) * 100) / 100;
    const yTrough = Math.round((midY + clampedAmp) * 100) / 100;

    parts.push(`Q ${xQ1} ${yPeak} ${xHalf} ${midY}`);
    parts.push(`Q ${xQ3} ${yTrough} ${xEnd} ${midY}`);
  }

  return parts.join(" ");
}

export interface ScrubPreviewMetrics {
  ratio: number;
  targetSecs: number;
  clampedPercent: number;
}

/**
 * Computes pointer scrub ratio `[0, 1]`, target timestamp in seconds, and tooltip
 * horizontal percent clamped safely to `[8, 92]` so floating `MM:SS` pills never clip.
 */
export function computeScrubPreview(
  clientX: number,
  rectLeft: number,
  rectWidth: number,
  durationSecs: number,
): ScrubPreviewMetrics {
  if (
    !Number.isFinite(clientX) ||
    !Number.isFinite(rectLeft) ||
    !Number.isFinite(rectWidth) ||
    rectWidth <= 0
  ) {
    return { ratio: 0, targetSecs: 0, clampedPercent: 8 };
  }

  const rawRatio = (clientX - rectLeft) / rectWidth;
  const ratio = Math.max(0, Math.min(1, rawRatio));
  const safeDuration =
    Number.isFinite(durationSecs) && durationSecs > 0 ? durationSecs : 0;
  const targetSecs = ratio * safeDuration;
  const clampedPercent = Math.max(8, Math.min(92, ratio * 100));

  return { ratio, targetSecs, clampedPercent };
}

/**
 * Formats seconds into crisp `M:SS` or `H:MM:SS` (`"0:05"`, `"1:30"`, `"1:04:12"`).
 */
export function formatScrubTimestamp(secs: number): string {
  if (!Number.isFinite(secs) || secs <= 0) {
    return "0:00";
  }
  const total = Math.floor(secs);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const remSecs = total % 60;
  const ss = String(remSecs).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${ss}`;
  }
  return `${mins}:${ss}`;
}
