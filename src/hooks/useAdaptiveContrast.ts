import { useMemo, useRef } from "react";
import {
  computeAdaptiveGlassSurface,
  type AdaptiveGlassSurface,
  type BackgroundTone,
} from "../components/glass/adaptiveContrast";

export interface SmoothedContrastState {
  tone: BackgroundTone;
  tintR: number;
  tintG: number;
  tintB: number;
  tintAlpha: number;
  rimIntensity: number;
  target: AdaptiveGlassSurface;
}

const TINT_SMOOTH_MS = 360;

/**
 * Ref-driven adaptive contrast smoother (`FR-B03`, `NFR-06`).
 * Smooths smoked tint alpha and rim intensity over `~360ms` inside `requestAnimationFrame`
 * with ZERO React `useState` updates at 60Hz and referentially stable object identity.
 */
export function useAdaptiveContrast() {
  const initialTarget = computeAdaptiveGlassSurface(0.15, "DARK");
  const stateRef = useRef<SmoothedContrastState>({
    tone: initialTarget.tone,
    tintR: initialTarget.tintRgbNorm[0],
    tintG: initialTarget.tintRgbNorm[1],
    tintB: initialTarget.tintRgbNorm[2],
    tintAlpha: initialTarget.tintAlpha,
    rimIntensity: initialTarget.rimIntensity,
    target: initialTarget,
  });

  return useMemo(() => {
    const updateLuminance = (avgLuminance: number) => {
      const cur = stateRef.current;
      const nextTarget = computeAdaptiveGlassSurface(avgLuminance, cur.tone);
      cur.tone = nextTarget.tone;
      cur.target = nextTarget;
    };

    const step = (dtMs: number): SmoothedContrastState => {
      const cur = stateRef.current;
      const k = 1 - Math.exp(-Math.max(0, dtMs) / (TINT_SMOOTH_MS * 0.35));
      const [tr, tg, tb] = cur.target.tintRgbNorm;

      cur.tintR += (tr - cur.tintR) * k;
      cur.tintG += (tg - cur.tintG) * k;
      cur.tintB += (tb - cur.tintB) * k;
      cur.tintAlpha += (cur.target.tintAlpha - cur.tintAlpha) * k;
      cur.rimIntensity += (cur.target.rimIntensity - cur.rimIntensity) * k;
      return cur;
    };

    return { stateRef, updateLuminance, step };
  }, []);
}
