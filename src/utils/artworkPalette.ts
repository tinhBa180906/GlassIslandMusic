export interface ArtworkPalette {
  primary: string;
  secondary: string;
}

/** Elegant cool slate/silver-indigo fallback for monochrome artwork or idle state (never static red). */
export const DEFAULT_NEUTRAL_PALETTE: ArtworkPalette = {
  primary: "#7C93B8",
  secondary: "#A8B8D0",
};

const PALETTE_CACHE_MAX = 128;
const HUE_BIN_COUNT = 18; // 20 degrees per bin
const HUE_BIN_DEGREES = 360 / HUE_BIN_COUNT;
const SAMPLE_CANVAS_SIZE = 32;

const paletteCache = new Map<string, ArtworkPalette>();

function rememberPalette(url: string, palette: ArtworkPalette): void {
  if (paletteCache.has(url)) {
    paletteCache.delete(url);
  } else if (paletteCache.size >= PALETTE_CACHE_MAX) {
    const oldestKey = paletteCache.keys().next().value;
    if (oldestKey !== undefined) {
      paletteCache.delete(oldestKey);
    }
  }
  paletteCache.set(url, palette);
}

export function rgbToHsl(
  r255: number,
  g255: number,
  b255: number,
): [number, number, number] {
  const r = r255 / 255;
  const g = g255 / 255;
  const b = b255 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;

  if (d === 0) {
    return [0, 0, l];
  }

  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) {
    h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
  } else if (max === g) {
    h = ((b - r) / d + 2) * 60;
  } else {
    h = ((r - g) / d + 4) * 60;
  }
  return [h % 360, s, l];
}

function hueToRgbChannel(p: number, q: number, tInput: number): number {
  let t = tInput;
  if (t < 0) t += 1;
  if (t > 1) t -= 1;
  if (t < 1 / 6) return p + (q - p) * 6 * t;
  if (t < 1 / 2) return q;
  if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
  return p;
}

export function hslToHex(hDeg: number, s: number, l: number): string {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const sat = Math.max(0, Math.min(1, s));
  const light = Math.max(0, Math.min(1, l));

  let r: number;
  let g: number;
  let b: number;

  if (sat === 0) {
    r = light;
    g = light;
    b = light;
  } else {
    const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
    const p = 2 * light - q;
    r = hueToRgbChannel(p, q, h + 1 / 3);
    g = hueToRgbChannel(p, q, h);
    b = hueToRgbChannel(p, q, h - 1 / 3);
  }

  const toHex = (v: number) =>
    Math.round(Math.max(0, Math.min(255, v * 255)))
      .toString(16)
      .padStart(2, "0")
      .toUpperCase();

  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function circularHueDistance(a: number, b: number): number {
  const diff = Math.abs(a - b) % 360;
  return diff > 180 ? 360 - diff : diff;
}

interface HueBin {
  count: number;
  sinSum: number;
  cosSum: number;
  satSum: number;
  lightSum: number;
}

/**
 * Pure pixel-scoring vibrant palette extractor (zero DOM dependencies, unit-testable in Node).
 * - Discards muddy grays, near-blacks (`L < 0.14`), and near-whites (`L > 0.88`).
 * - Quantizes into 18 hue bins (`20deg`), weighting by count, saturation, and mid-lightness.
 * - Clamps output lightness into `[0.42, 0.64]` and `S >= 0.35` so glass aura stays lush
 *   without washing out WCAG 2.1 AA text contrast.
 */
export function scorePaletteFromRgba(
  rgba: Uint8ClampedArray | Uint8Array,
): ArtworkPalette {
  const bins: HueBin[] = Array.from({ length: HUE_BIN_COUNT }, () => ({
    count: 0,
    sinSum: 0,
    cosSum: 0,
    satSum: 0,
    lightSum: 0,
  }));

  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3] ?? 0;
    if (a < 128) {
      continue;
    }
    const r = rgba[i] ?? 0;
    const g = rgba[i + 1] ?? 0;
    const b = rgba[i + 2] ?? 0;
    const [h, s, l] = rgbToHsl(r, g, b);

    if (l < 0.14 || l > 0.88 || s < 0.15) {
      continue;
    }

    const binIdx = Math.min(
      HUE_BIN_COUNT - 1,
      Math.floor(h / HUE_BIN_DEGREES),
    );
    const bin = bins[binIdx];
    if (!bin) {
      continue;
    }
    const rad = (h * Math.PI) / 180;
    bin.count += 1;
    bin.sinSum += Math.sin(rad);
    bin.cosSum += Math.cos(rad);
    bin.satSum += s;
    bin.lightSum += l;
  }

  interface ScoredBin {
    hue: number;
    sat: number;
    light: number;
    score: number;
  }

  const scored: ScoredBin[] = [];
  for (const bin of bins) {
    if (bin.count === 0) {
      continue;
    }
    const avgSat = bin.satSum / bin.count;
    const avgLight = bin.lightSum / bin.count;
    const avgHue =
      ((Math.atan2(bin.sinSum, bin.cosSum) * 180) / Math.PI + 360) % 360;
    const score =
      bin.count *
      (0.4 + Math.pow(avgSat, 1.5)) *
      Math.max(0.15, 1 - Math.abs(avgLight - 0.52));
    scored.push({ hue: avgHue, sat: avgSat, light: avgLight, score });
  }

  if (scored.length === 0) {
    return DEFAULT_NEUTRAL_PALETTE;
  }

  scored.sort((a, b) => b.score - a.score);
  const top = scored[0];
  if (!top) {
    return DEFAULT_NEUTRAL_PALETTE;
  }

  const primarySat = Math.max(0.35, Math.min(0.88, top.sat));
  const primaryLight = Math.max(0.42, Math.min(0.64, top.light));
  const primary = hslToHex(top.hue, primarySat, primaryLight);

  const distinct = scored.find(
    (candidate) => circularHueDistance(candidate.hue, top.hue) >= 35,
  );
  const secondary = distinct
    ? hslToHex(
        distinct.hue,
        Math.max(0.35, Math.min(0.86, distinct.sat)),
        Math.max(0.44, Math.min(0.68, distinct.light)),
      )
    : hslToHex(
        (top.hue + 32) % 360,
        Math.max(0.35, Math.min(0.84, primarySat * 0.92)),
        Math.min(0.7, primaryLight + 0.08),
      );

  return { primary, secondary };
}

function sampleDrawableToPalette(source: CanvasImageSource): ArtworkPalette | null {
  if (typeof document === "undefined") {
    return null;
  }
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_CANVAS_SIZE;
  canvas.height = SAMPLE_CANVAS_SIZE;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    return null;
  }
  ctx.drawImage(source, 0, 0, SAMPLE_CANVAS_SIZE, SAMPLE_CANVAS_SIZE);
  const imgData = ctx.getImageData(
    0,
    0,
    SAMPLE_CANVAS_SIZE,
    SAMPLE_CANVAS_SIZE,
  );
  return scorePaletteFromRgba(imgData.data);
}

function loadCorsImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("CORS image load failed"));
    img.src = url;
  });
}

/**
 * Extracts a vibrant `(primary, secondary)` hex palette from `artworkUrl` with:
 * 1. Bounded 128-entry LRU cache (`0ms` repeat hit)
 * 2. Fast direct `crossOrigin="anonymous"` canvas sampling
 * 3. CORS-safe Tauri `fetch_artwork_bytes` proxy fallback -> `createImageBitmap`
 */
export async function extractArtworkPalette(
  artworkUrl: string,
  fetchBytes?: (url: string) => Promise<Uint8Array>,
): Promise<ArtworkPalette | null> {
  const key = artworkUrl.trim();
  if (!key) {
    return null;
  }

  const cached = paletteCache.get(key);
  if (cached) {
    return cached;
  }

  // Step 1: Fast path via CORS-enabled Image
  try {
    const img = await loadCorsImage(key);
    const palette = sampleDrawableToPalette(img);
    if (palette) {
      rememberPalette(key, palette);
      return palette;
    }
  } catch {
    // Fall through to Rust byte proxy when CDN omits Access-Control-Allow-Origin
  }

  // Step 2: CORS-safe fallback via Rust reqwest proxy
  if (fetchBytes) {
    try {
      const bytes = await fetchBytes(key);
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy.buffer]);
      if (typeof createImageBitmap === "function") {
        const bitmap = await createImageBitmap(blob);
        try {
          const palette = sampleDrawableToPalette(bitmap);
          if (palette) {
            rememberPalette(key, palette);
            return palette;
          }
        } finally {
          bitmap.close();
        }
      }
    } catch {
      // Offline or non-allowlisted host -> caller keeps neutral fallback
    }
  }

  return null;
}
