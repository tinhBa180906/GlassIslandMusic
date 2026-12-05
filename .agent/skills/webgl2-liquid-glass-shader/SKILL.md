---
name: webgl2-liquid-glass-shader
description: Native WebGL2 and GLSL ES 3.00 implementation of Apple Liquid Glass effects (Dual Kawase Blur, SDF rounded-pill lens refraction, chromatic aberration, cursor-tracking Specular Rim Light, Ambient Glow, Adaptive Luminance contrast, and Eco CSS fallback) without Three.js. Use when building src/components/glass/* or shaders/*.glsl.
---

# WebGL2 Liquid Glass Shader Specialist — GlassIsland Music

## Core Mission
Render authentic, 60fps Apple Liquid Glass refraction on Windows using **raw WebGL2** (< 300 lines of TS + GLSL), zero third-party 3D libraries, and < 5% GPU utilization (`FR-B01`..`FR-B05`, `NFR-02`).

## 1. Rendering Pipeline Architecture (3 Lightweight Passes)
Do NOT run an expensive large-kernel single-pass Gaussian blur. Use a **Dual Kawase Blur + SDF Refraction Composite**:
1. **Texture Upload (Zero Allocation):**
   - Receive binary `dxgi_frame_channel` buffer (`280x140` RGBA + 8-byte header).
   - Update pre-allocated `WebGLTexture` via `gl.texSubImage2D(...)` (NEVER call `gl.texImage2D` every frame).
2. **Pass 1 & 2 — Dual Kawase Blur (Ping-Pong FBOs):**
   - Downsample pass (`140x70`) + Upsample pass (`280x140`) using 4-tap / 8-tap Kawase offsets.
   - Produces creamy, Apple-style frosted blur at a fraction of Gaussian cost.
3. **Pass 3 — Liquid Glass SDF Composite Shader (Full Canvas `560x280`):**
   - **Signed Distance Field (SDF) of Rounded Pill:**
     ```glsl
     float sdRoundedBox(vec2 p, vec2 b, float r) {
         vec2 q = abs(p) - b + r;
         return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
     }
     ```
   - **Edge Lens Refraction & Chromatic Aberration:**
     - Inside the pill (`d < 0.0`), compute smooth rim factor `rim = smoothstep(-u_rimWidth, 0.0, d)` where `u_rimWidth` is `10.0..14.0` px.
     - Derive outward normal via SDF gradient `vec2 n = normalize(vec2(dFdx(d), dFdy(d)))` (or analytical gradient).
     - Displace UV radially inward along `n * rim * rim * u_refractStrength` to simulate curved glass magnification along the bezel.
     - Sample R, G, B channels with subtle RGB offset (`±0.0025 * rim`) for optical chromatic dispersion.
   - **Specular Rim Light (Mouse Tracking):**
     - Pass `u_mousePos` (normalized in canvas space) via uniform updated directly in `requestAnimationFrame` — NO React state re-renders.
     - Illuminate the 1px–1.5px inner border (`smoothstep(-2.0, -0.5, d)`) modulated by directional alignment with `u_mousePos` + top-left ambient specular highlight.
   - **Ambient Album Glow:**
     - Smoothly cross-fade (`600ms` exponential lerp inside the render loop) `u_dominantColor` and `u_vibrantColor` extracted from album artwork (`FR-B04`), blended softly inside the glass volume at low alpha (`0.12–0.22`).

## 2. Adaptive Luminance & WCAG 2.1 AA Contrast (`FR-B03`, `NFR-06`)
- Read `avg_luminance` (`0.0..1.0`) from the DXGI binary packet header (updated every `200ms`).
- Apply hysteresis (`0.52` / `0.45` thresholds) + smooth lerp (`300ms`) to prevent flickering when dragging windows behind the Island:
  - **Bright Desktop (`L > 0.52`, e.g., white Word/Chrome):** Increase dark smoked glass tint (`rgba(15, 18, 28, 0.68)`), keep primary text crisp white `#FFFFFF` (ensuring contrast >= 7:1, well above WCAG AA 4.5:1) OR switch to light frosted tint with `#0F172A` text if user selects Adaptive Light theme.
  - **Dark Desktop (`L <= 0.45`, e.g., VS Code/Dark Desktop):** Use translucent deep glass (`rgba(18, 22, 34, 0.42)`) with crisp specular rim highlight.

## 3. Synchronization with Framer Motion Spring Geometry
- The WebGL2 canvas fills the fixed `560x280` transparent window (`pointer-events: none`).
- During state transitions (Compact <-> Expanded <-> Extended), read the pill's live animated `rect` (`width`, `height`, `borderRadius`, `centerX`, `centerY`) directly from Framer Motion `MotionValue` listeners (`on("change", ...)`) and write to WebGL uniforms `u_pillSize`, `u_pillRadius`, `u_pillCenter`.
- Result: The glass refraction boundary morphs in exact lockstep with the DOM controls at 60fps with zero visual lag.

## 4. Eco Glass Fallback & Split Pill (`FR-A05`, `FR-B05`)
- When `glassMode === 'ECO'` or WebGL2 context is lost (`webglcontextlost`), unmount/pause the WebGL2 render loop cleanly and render `EcoGlassLayer.tsx` using pure CSS (`rgba` surface + 1px directional specular border gradient + radial Ambient Glow) keeping GPU < 1%.
- For the **Split Activity Pill (`FR-A05`)**, either evaluate a smooth-minimum SDF union (`smin(dMainPill, dSplitCircle, k)`) directly inside the WebGL2 shader (preferred for Liquid mode!) or apply an SVG `<feGaussianBlur>` + `<feColorMatrix>` gooey filter in Eco mode.

## 5. Resource Hygiene
- Always clean up `WebGLBuffer`, `WebGLTexture`, `WebGLFramebuffer`, and `WebGLProgram` on unmount.
- Pause `requestAnimationFrame` completely when Island is in `HIDDEN` state or when `document.hidden` is true.
