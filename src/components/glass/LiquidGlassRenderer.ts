import type { DxgiFrame } from "../../ipc";
import type { SmoothedContrastState } from "../../hooks/useAdaptiveContrast";
import type { SplitBlobUniforms } from "../island/splitPillLogic";
import { parseHexToRgb } from "./adaptiveContrast";
import fullscreenQuadVert from "./shaders/fullscreenQuad.vert.glsl?raw";
import kawaseDownFrag from "./shaders/kawaseDown.frag.glsl?raw";
import kawaseUpFrag from "./shaders/kawaseUp.frag.glsl?raw";
import liquidGlassFrag from "./shaders/liquidGlass.frag.glsl?raw";

const SRC_WIDTH = 280;
const SRC_HEIGHT = 140;
const DOWN_WIDTH = 140;
const DOWN_HEIGHT = 70;
const AMBIENT_GLOW_LERP_MS = 600;

export interface PillGeometry {
  centerX: number;
  centerY: number;
  width: number;
  height: number;
  borderRadius: number;
  docked?: boolean;
  filletRadius?: number;
}

export interface PointerState {
  x: number;
  y: number;
  active: boolean;
}

export interface LiquidGlassColors {
  dominantHex: string;
  accentHex: string;
}

interface KawaseProgramInfo {
  program: WebGLProgram;
  uTex: WebGLUniformLocation | null;
  uHalfPixel: WebGLUniformLocation | null;
  uOffset: WebGLUniformLocation | null;
}

interface CompositeProgramInfo {
  program: WebGLProgram;
  uBlurredTex: WebGLUniformLocation | null;
  uResolution: WebGLUniformLocation | null;
  uPillCenter: WebGLUniformLocation | null;
  uPillSize: WebGLUniformLocation | null;
  uPillRadius: WebGLUniformLocation | null;
  uDocked: WebGLUniformLocation | null;
  uFilletRadius: WebGLUniformLocation | null;
  uSplitActive: WebGLUniformLocation | null;
  uSplitCenter: WebGLUniformLocation | null;
  uSplitRadius: WebGLUniformLocation | null;
  uRimWidth: WebGLUniformLocation | null;
  uRefractStrength: WebGLUniformLocation | null;
  uTintColor: WebGLUniformLocation | null;
  uTintAlpha: WebGLUniformLocation | null;
  uDominantColor: WebGLUniformLocation | null;
  uAccentColor: WebGLUniformLocation | null;
  uMousePos: WebGLUniformLocation | null;
  uMouseActive: WebGLUniformLocation | null;
  uRimIntensity: WebGLUniformLocation | null;
}

function compileShader(
  gl: WebGL2RenderingContext,
  type: number,
  source: string,
): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) {
    throw new Error("WebGL2 createShader returned null");
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? "unknown shader compile error";
    gl.deleteShader(shader);
    throw new Error(`WebGL2 shader compile failed: ${log}`);
  }
  return shader;
}

function linkProgram(
  gl: WebGL2RenderingContext,
  vertSource: string,
  fragSource: string,
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSource);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSource);
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    throw new Error("WebGL2 createProgram returned null");
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);

  gl.deleteShader(vs);
  gl.deleteShader(fs);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? "unknown program link error";
    gl.deleteProgram(program);
    throw new Error(`WebGL2 program link failed: ${log}`);
  }
  return program;
}

function createRgbaTexture(
  gl: WebGL2RenderingContext,
  width: number,
  height: number,
): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) {
    throw new Error("WebGL2 createTexture returned null");
  }
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA8,
    width,
    height,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    null,
  );
  gl.bindTexture(gl.TEXTURE_2D, null);
  return tex;
}

function createFbo(
  gl: WebGL2RenderingContext,
  tex: WebGLTexture,
): WebGLFramebuffer {
  const fbo = gl.createFramebuffer();
  if (!fbo) {
    throw new Error("WebGL2 createFramebuffer returned null");
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(
    gl.FRAMEBUFFER,
    gl.COLOR_ATTACHMENT0,
    gl.TEXTURE_2D,
    tex,
    0,
  );
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  return fbo;
}

/**
 * Pure WebGL2 Liquid Glass rendering engine (`FR-B01`..`FR-B04`, `NFR-02`).
 * - Zero third-party 3D libraries.
 * - Pre-allocates all textures & FBOs once at initialization; uses `texSubImage2D` per frame.
 * - Only re-runs Dual Kawase Blur FBO passes when a fresh DXGI frame arrives (`blurDirty`).
 */
export class LiquidGlassRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly vao: WebGLVertexArrayObject;
  private readonly sourceTex: WebGLTexture;
  private readonly downTex: WebGLTexture;
  private readonly downFbo: WebGLFramebuffer;
  private readonly upTex: WebGLTexture;
  private readonly upFbo: WebGLFramebuffer;
  private readonly kawaseDown: KawaseProgramInfo;
  private readonly kawaseUp: KawaseProgramInfo;
  private readonly composite: CompositeProgramInfo;

  private logicalWidth = 600;
  private logicalHeight = 360;
  private blurDirty = false;
  private hasFrame = false;
  private lastRenderMs = 0;

  private dominantRgb: [number, number, number] = [0.22, 0.74, 0.97];
  private accentRgb: [number, number, number] = [0.39, 0.4, 0.95];
  private lastDominantHex = "";
  private lastAccentHex = "";
  private targetDominantRgb: [number, number, number] = [0.22, 0.74, 0.97];
  private targetAccentRgb: [number, number, number] = [0.39, 0.4, 0.95];
  private smoothMouseActive = 0;
  private disposed = false;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: "low-power",
    });

    if (!gl) {
      throw new Error("WebGL2 context is unavailable");
    }

    const vao = gl.createVertexArray();
    if (!vao) {
      throw new Error("WebGL2 createVertexArray returned null");
    }

    this.gl = gl;
    this.vao = vao;

    const downProg = linkProgram(gl, fullscreenQuadVert, kawaseDownFrag);
    const upProg = linkProgram(gl, fullscreenQuadVert, kawaseUpFrag);
    const compProg = linkProgram(gl, fullscreenQuadVert, liquidGlassFrag);

    this.kawaseDown = {
      program: downProg,
      uTex: gl.getUniformLocation(downProg, "u_tex"),
      uHalfPixel: gl.getUniformLocation(downProg, "u_halfPixel"),
      uOffset: gl.getUniformLocation(downProg, "u_offset"),
    };

    this.kawaseUp = {
      program: upProg,
      uTex: gl.getUniformLocation(upProg, "u_tex"),
      uHalfPixel: gl.getUniformLocation(upProg, "u_halfPixel"),
      uOffset: gl.getUniformLocation(upProg, "u_offset"),
    };

    this.composite = {
      program: compProg,
      uBlurredTex: gl.getUniformLocation(compProg, "u_blurredTex"),
      uResolution: gl.getUniformLocation(compProg, "u_resolution"),
      uPillCenter: gl.getUniformLocation(compProg, "u_pillCenter"),
      uPillSize: gl.getUniformLocation(compProg, "u_pillSize"),
      uPillRadius: gl.getUniformLocation(compProg, "u_pillRadius"),
      uDocked: gl.getUniformLocation(compProg, "u_docked"),
      uFilletRadius: gl.getUniformLocation(compProg, "u_filletRadius"),
      uSplitActive: gl.getUniformLocation(compProg, "u_splitActive"),
      uSplitCenter: gl.getUniformLocation(compProg, "u_splitCenter"),
      uSplitRadius: gl.getUniformLocation(compProg, "u_splitRadius"),
      uRimWidth: gl.getUniformLocation(compProg, "u_rimWidth"),
      uRefractStrength: gl.getUniformLocation(compProg, "u_refractStrength"),
      uTintColor: gl.getUniformLocation(compProg, "u_tintColor"),
      uTintAlpha: gl.getUniformLocation(compProg, "u_tintAlpha"),
      uDominantColor: gl.getUniformLocation(compProg, "u_dominantColor"),
      uAccentColor: gl.getUniformLocation(compProg, "u_accentColor"),
      uMousePos: gl.getUniformLocation(compProg, "u_mousePos"),
      uMouseActive: gl.getUniformLocation(compProg, "u_mouseActive"),
      uRimIntensity: gl.getUniformLocation(compProg, "u_rimIntensity"),
    };

    this.sourceTex = createRgbaTexture(gl, SRC_WIDTH, SRC_HEIGHT);
    this.downTex = createRgbaTexture(gl, DOWN_WIDTH, DOWN_HEIGHT);
    this.downFbo = createFbo(gl, this.downTex);
    this.upTex = createRgbaTexture(gl, SRC_WIDTH, SRC_HEIGHT);
    this.upFbo = createFbo(gl, this.upTex);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  }

  public resize(logicalW: number, logicalH: number, dpr: number): void {
    if (this.disposed) {
      return;
    }
    const safeDpr = Number.isFinite(dpr) && dpr > 0 ? Math.min(dpr, 3) : 1;
    this.logicalWidth = logicalW;
    this.logicalHeight = logicalH;

    const canvas = this.gl.canvas;
    if (canvas instanceof HTMLCanvasElement) {
      const targetW = Math.max(1, Math.round(logicalW * safeDpr));
      const targetH = Math.max(1, Math.round(logicalH * safeDpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    }
  }

  /**
   * Zero-allocation per-frame DXGI RGBA upload using `texSubImage2D`.
   */
  public uploadFrame(frame: DxgiFrame): void {
    if (this.disposed || this.gl.isContextLost()) {
      return;
    }
    if (frame.width !== SRC_WIDTH || frame.height !== SRC_HEIGHT) {
      return;
    }

    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      SRC_WIDTH,
      SRC_HEIGHT,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      frame.pixels,
    );
    gl.bindTexture(gl.TEXTURE_2D, null);

    this.blurDirty = true;
    this.hasFrame = true;
  }

  public render(
    nowMs: number,
    geometry: PillGeometry,
    splitGeometry: SplitBlobUniforms,
    pointer: PointerState,
    targetColors: LiquidGlassColors,
    contrast: SmoothedContrastState,
  ): void {
    if (this.disposed || !this.hasFrame || this.gl.isContextLost()) {
      return;
    }

    const dtMs =
      this.lastRenderMs > 0 ? Math.min(100, Math.max(0, nowMs - this.lastRenderMs)) : 16;
    this.lastRenderMs = nowMs;

    if (targetColors.dominantHex !== this.lastDominantHex) {
      this.lastDominantHex = targetColors.dominantHex;
      const parsed = parseHexToRgb(targetColors.dominantHex);
      this.targetDominantRgb = [parsed[0], parsed[1], parsed[2]];
    }
    if (targetColors.accentHex !== this.lastAccentHex) {
      this.lastAccentHex = targetColors.accentHex;
      const parsed = parseHexToRgb(targetColors.accentHex);
      this.targetAccentRgb = [parsed[0], parsed[1], parsed[2]];
    }

    // Smooth 600ms Ambient Album Glow cross-fade (FR-B04)
    const glowK = 1 - Math.exp(-dtMs / (AMBIENT_GLOW_LERP_MS * 0.35));
    for (let i = 0; i < 3; i += 1) {
      this.dominantRgb[i] =
        (this.dominantRgb[i] ?? 0) +
        ((this.targetDominantRgb[i] ?? 0) - (this.dominantRgb[i] ?? 0)) * glowK;
      this.accentRgb[i] =
        (this.accentRgb[i] ?? 0) +
        ((this.targetAccentRgb[i] ?? 0) - (this.accentRgb[i] ?? 0)) * glowK;
    }

    const mouseTarget = pointer.active ? 1 : 0;
    const mouseK = 1 - Math.exp(-dtMs / 65);
    this.smoothMouseActive += (mouseTarget - this.smoothMouseActive) * mouseK;

    const gl = this.gl;
    gl.bindVertexArray(this.vao);

    // Run Dual Kawase Blur FBO passes ONLY when a new DXGI frame arrived
    if (this.blurDirty) {
      this.runKawaseBlurPasses();
      this.blurDirty = false;
    }

    // Pass 3: HiDPI SDF Rounded Pill Liquid Glass Composite
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);

    gl.useProgram(this.composite.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.upTex);
    gl.uniform1i(this.composite.uBlurredTex, 0);

    gl.uniform2f(this.composite.uResolution, this.logicalWidth, this.logicalHeight);
    gl.uniform2f(this.composite.uPillCenter, geometry.centerX, geometry.centerY);
    gl.uniform2f(this.composite.uPillSize, geometry.width, geometry.height);
    gl.uniform1f(this.composite.uPillRadius, geometry.borderRadius);
    gl.uniform1f(this.composite.uDocked, geometry.docked ? 1.0 : 0.0);
    gl.uniform1f(
      this.composite.uFilletRadius,
      geometry.docked ? (geometry.filletRadius ?? 0.0) : 0.0,
    );

    // Live WBS-4.1 Split Activity Pill SDF smooth union (zero React re-renders)
    gl.uniform1f(this.composite.uSplitActive, splitGeometry.active);
    gl.uniform2f(
      this.composite.uSplitCenter,
      splitGeometry.centerX,
      splitGeometry.centerY,
    );
    gl.uniform1f(this.composite.uSplitRadius, splitGeometry.radius);

    gl.uniform1f(this.composite.uRimWidth, 12.0);
    gl.uniform1f(this.composite.uRefractStrength, 0.022);

    gl.uniform3f(
      this.composite.uTintColor,
      contrast.tintR,
      contrast.tintG,
      contrast.tintB,
    );
    gl.uniform1f(this.composite.uTintAlpha, contrast.tintAlpha);
    gl.uniform3f(
      this.composite.uDominantColor,
      this.dominantRgb[0],
      this.dominantRgb[1],
      this.dominantRgb[2],
    );
    gl.uniform3f(
      this.composite.uAccentColor,
      this.accentRgb[0],
      this.accentRgb[1],
      this.accentRgb[2],
    );
    gl.uniform2f(this.composite.uMousePos, pointer.x, pointer.y);
    gl.uniform1f(this.composite.uMouseActive, this.smoothMouseActive);
    gl.uniform1f(this.composite.uRimIntensity, contrast.rimIntensity);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindVertexArray(null);
  }

  private runKawaseBlurPasses(): void {
    const gl = this.gl;

    // Pass 1: Downsample 280x140 -> 140x70
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.downFbo);
    gl.viewport(0, 0, DOWN_WIDTH, DOWN_HEIGHT);
    gl.useProgram(this.kawaseDown.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.sourceTex);
    gl.uniform1i(this.kawaseDown.uTex, 0);
    gl.uniform2f(
      this.kawaseDown.uHalfPixel,
      0.5 / SRC_WIDTH,
      0.5 / SRC_HEIGHT,
    );
    gl.uniform1f(this.kawaseDown.uOffset, 1.5);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // Pass 2: Upsample 140x70 -> 280x140
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.upFbo);
    gl.viewport(0, 0, SRC_WIDTH, SRC_HEIGHT);
    gl.useProgram(this.kawaseUp.program);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.downTex);
    gl.uniform1i(this.kawaseUp.uTex, 0);
    gl.uniform2f(
      this.kawaseUp.uHalfPixel,
      0.5 / DOWN_WIDTH,
      0.5 / DOWN_HEIGHT,
    );
    gl.uniform1f(this.kawaseUp.uOffset, 1.75);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    const gl = this.gl;
    gl.deleteFramebuffer(this.downFbo);
    gl.deleteFramebuffer(this.upFbo);
    gl.deleteTexture(this.sourceTex);
    gl.deleteTexture(this.downTex);
    gl.deleteTexture(this.upTex);
    gl.deleteProgram(this.kawaseDown.program);
    gl.deleteProgram(this.kawaseUp.program);
    gl.deleteProgram(this.composite.program);
    gl.deleteVertexArray(this.vao);
  }
}
