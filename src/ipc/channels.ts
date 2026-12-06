import { Channel, invoke } from "@tauri-apps/api/core";

export const FFT_BAND_COUNT = 16;
export const FFT_FRAME_BYTES = FFT_BAND_COUNT * 4;
export const DXGI_HEADER_BYTES = 8;

export interface DecodedDxgiFrame {
  width: number;
  height: number;
  avgLuminance: number;
  pixels: Uint8Array;
}

export type DxgiFrame = DecodedDxgiFrame;

export interface DxgiSubscribeStatus {
  supported: boolean;
  active: boolean;
}

function toUint8View(raw: ArrayBuffer | Uint8Array): Uint8Array {
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw);
}

/**
 * Decodes a 64-byte little-endian `fft_channel` binary payload into 16 `f32` bands.
 */
export function decodeFftFrame(raw: ArrayBuffer | Uint8Array): Float32Array {
  const bytes = toUint8View(raw);
  if (bytes.byteLength !== FFT_FRAME_BYTES) {
    throw new RangeError(
      `Invalid fft_channel frame size: expected ${FFT_FRAME_BYTES} bytes, got ${bytes.byteLength}`,
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const bands = new Float32Array(FFT_BAND_COUNT);
  for (let i = 0; i < FFT_BAND_COUNT; i += 1) {
    bands[i] = view.getFloat32(i * 4, true);
  }
  return bands;
}

/**
 * Decodes a `dxgi_frame_channel` binary payload:
 * - Bytes 0..2: `u16` LE width
 * - Bytes 2..4: `u16` LE height
 * - Bytes 4..8: `f32` LE avg_luminance
 * - Bytes 8..end: RGBA8 pixel buffer (`width * height * 4` bytes)
 */
export function decodeDxgiFrame(raw: ArrayBuffer | Uint8Array): DecodedDxgiFrame {
  const bytes = toUint8View(raw);
  if (bytes.byteLength < DXGI_HEADER_BYTES) {
    throw new RangeError(
      `Invalid dxgi_frame_channel payload: expected at least ${DXGI_HEADER_BYTES} bytes, got ${bytes.byteLength}`,
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, DXGI_HEADER_BYTES);
  const width = view.getUint16(0, true);
  const height = view.getUint16(2, true);
  const avgLuminance = view.getFloat32(4, true);

  const expectedPayloadBytes = width * height * 4;
  const actualPayloadBytes = bytes.byteLength - DXGI_HEADER_BYTES;
  if (actualPayloadBytes !== expectedPayloadBytes) {
    throw new RangeError(
      `Invalid dxgi_frame_channel pixel buffer size for ${width}x${height}: expected ${expectedPayloadBytes} bytes, got ${actualPayloadBytes}`,
    );
  }

  const pixels = new Uint8Array(
    bytes.buffer,
    bytes.byteOffset + DXGI_HEADER_BYTES,
    expectedPayloadBytes,
  );

  return {
    width,
    height,
    avgLuminance,
    pixels,
  };
}

/**
 * Subscribes to the Rust `fft_channel` binary stream (`subscribe_fft_channel`).
 * Invokes `onBands` directly with a decoded 16-element `Float32Array` (zero JSON parsing).
 */
export async function subscribeFftChannel(
  onBands: (bands: Float32Array) => void,
  fps?: number,
): Promise<() => void> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    return () => {};
  }

  let active = true;
  const channel = new Channel<ArrayBuffer | Uint8Array>();
  channel.onmessage = (payload) => {
    if (!active) {
      return;
    }
    try {
      const bands = decodeFftFrame(payload);
      onBands(bands);
    } catch {
      // Ignore malformed frames defensively
    }
  };

  await invoke<void>("subscribe_fft_channel", {
    channel,
    fps,
  });

  return () => {
    active = false;
  };
}

export interface DxgiSubscription {
  unsubscribe: () => void;
  status: DxgiSubscribeStatus;
}

/**
 * Subscribes to the Rust `dxgi_frame_channel` binary stream (`subscribe_dxgi_channel`).
 * Invokes `onFrame` directly with a decoded `280x140` RGBA8 frame + perceptual luminance
 * (zero JSON parsing, ready for WebGL2 `gl.texSubImage2D`).
 */
export async function subscribeDxgiChannel(
  onFrame: (frame: DxgiFrame) => void,
): Promise<DxgiSubscription> {
  if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) {
    return {
      unsubscribe: () => {},
      status: { supported: false, active: false },
    };
  }

  let active = true;
  const channel = new Channel<ArrayBuffer | Uint8Array>();
  channel.onmessage = (payload) => {
    if (!active) {
      return;
    }
    try {
      const frame = decodeDxgiFrame(payload);
      onFrame(frame);
    } catch {
      // Ignore malformed frames defensively
    }
  };

  const status = await invoke<DxgiSubscribeStatus>("subscribe_dxgi_channel", {
    channel,
  });

  return {
    status,
    unsubscribe: () => {
      active = false;
      void invoke<void>("unsubscribe_dxgi_channel").catch(() => {
        // Ignore disconnect errors during window teardown
      });
    },
  };
}
