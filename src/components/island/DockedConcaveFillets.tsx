import type { ThemeMode } from "../../store";
import { computeGlassSurfaceTokens } from "../../utils/notchBehavior";

interface DockedConcaveFilletsProps {
  visible: boolean;
  themeMode: ThemeMode;
  transparentSurface: boolean;
  dominantColor: string;
  accentColor: string;
}

const LEFT_EAR_MASK =
  "radial-gradient(circle 12px at 0% 100%, transparent 11.7px, #000 12.1px)";
const RIGHT_EAR_MASK =
  "radial-gradient(circle 12px at 100% 100%, transparent 11.7px, #000 12.1px)";

/**
 * Seamless 12x12px hardware-style top concave fillets sharing the exact single-source-of-truth
 * glass surface tokens & edge-matched album tint as `EcoGlassLayer` (zero border seam).
 * - In WebGL2 Liquid Glass mode (`transparentSurface = true`), WebGL2 renders the continuous
 *   concave-ear refraction SDF underneath while these masked ears apply the exact same scrim
 *   and album wash as `EcoGlassLayer`.
 * - In Eco Glass mode (`transparentSurface = false`), these ears match `EcoGlassLayer` with
 *   matching frosted `backdrop-filter`, base color, and album wash.
 */
export function DockedConcaveFillets({
  visible,
  themeMode,
  transparentSurface,
  dominantColor,
  accentColor,
}: DockedConcaveFilletsProps) {
  if (!visible) {
    return null;
  }

  const tokens = computeGlassSurfaceTokens(
    themeMode,
    transparentSurface,
    false,
    dominantColor,
    accentColor,
  );

  const backdropStyle = transparentSurface
    ? undefined
    : "blur(20px) saturate(150%)";

  return (
    <>
      {/* Left 12x12 concave ear (0.5px overlap into body prevents HiDPI subpixel hairline gap) */}
      <div
        aria-hidden="true"
        style={{
          width: "12.5px",
          height: "12px",
          left: "-12px",
          backgroundColor: tokens.baseBackground,
          backgroundImage: tokens.leftEarTint,
          backdropFilter: backdropStyle,
          WebkitBackdropFilter: backdropStyle,
          maskImage: LEFT_EAR_MASK,
          WebkitMaskImage: LEFT_EAR_MASK,
          transition: "background-image 900ms ease-out",
        }}
        className="pointer-events-none absolute top-0 z-10"
      />
      {/* Right 12x12 concave ear */}
      <div
        aria-hidden="true"
        style={{
          width: "12.5px",
          height: "12px",
          right: "-12px",
          backgroundColor: tokens.baseBackground,
          backgroundImage: tokens.rightEarTint,
          backdropFilter: backdropStyle,
          WebkitBackdropFilter: backdropStyle,
          maskImage: RIGHT_EAR_MASK,
          WebkitMaskImage: RIGHT_EAR_MASK,
          transition: "background-image 900ms ease-out",
        }}
        className="pointer-events-none absolute top-0 z-10"
      />
    </>
  );
}
