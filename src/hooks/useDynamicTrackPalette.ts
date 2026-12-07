import { useEffect, useState } from "react";
import { fetchArtworkBytes } from "../ipc";
import {
  DEFAULT_NEUTRAL_PALETTE,
  extractArtworkPalette,
  type ArtworkPalette,
} from "../utils/artworkPalette";

/**
 * Dynamically extracts `(primary, secondary)` vibrant colors from the active track's artwork.
 * - Cancels stale async extractions cleanly on rapid track skips.
 * - Falls back to an elegant cool-slate duo (`#7C93B8` / `#A8B8D0`), never static red.
 */
export function useDynamicTrackPalette(
  artworkUrl: string | null | undefined,
): ArtworkPalette {
  const [palette, setPalette] = useState<ArtworkPalette>(DEFAULT_NEUTRAL_PALETTE);

  useEffect(() => {
    const trimmed = artworkUrl?.trim();
    if (!trimmed) {
      setPalette(DEFAULT_NEUTRAL_PALETTE);
      return;
    }

    let cancelled = false;
    extractArtworkPalette(trimmed, fetchArtworkBytes)
      .then((extracted) => {
        if (!cancelled && extracted) {
          setPalette(extracted);
        } else if (!cancelled) {
          setPalette(DEFAULT_NEUTRAL_PALETTE);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPalette(DEFAULT_NEUTRAL_PALETTE);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [artworkUrl]);

  return palette;
}
