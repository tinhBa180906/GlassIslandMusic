import { useEffect, useState } from "react";
import { Music } from "lucide-react";

export type VinylSize = "compact" | "expanded" | "extended" | "hero";

interface VinylArtworkProps {
  artworkUrl: string | null | undefined;
  title: string;
  dominantColor: string;
  artGradient: string;
  isPlaying: boolean;
  isBuffering?: boolean;
  size: VinylSize;
}

const SIZE_CONFIG: Record<
  VinylSize,
  {
    outerClass: string;
    labelClass: string;
    spindleClass: string;
    iconClass: string;
    auraClass: string;
  }
> = {
  compact: {
    outerClass: "h-6 w-6",
    labelClass: "h-[14px] w-[14px]",
    spindleClass: "h-[3px] w-[3px]",
    iconClass: "h-2.5 w-2.5",
    auraClass: "-inset-1 blur-sm",
  },
  extended: {
    outerClass: "h-9 w-9",
    labelClass: "h-5 w-5",
    spindleClass: "h-1 w-1",
    iconClass: "h-3 w-3",
    auraClass: "-inset-1.5 blur-md",
  },
  expanded: {
    outerClass: "h-[58px] w-[58px]",
    labelClass: "h-[31px] w-[31px]",
    spindleClass: "h-[6px] w-[6px]",
    iconClass: "h-4 w-4",
    auraClass: "-inset-2 blur-lg",
  },
  hero: {
    outerClass: "h-[96px] w-[96px]",
    labelClass: "h-[52px] w-[52px]",
    spindleClass: "h-[8px] w-[8px]",
    iconClass: "h-5 w-5",
    auraClass: "-inset-3.5 blur-xl",
  },
};

/**
 * Artistic GPU-composited spinning Vinyl Record Disc with:
 * - Concentric micro-grooves + stationary diagonal specular light sheen
 * - `animation-play-state: running | paused` so pause/resume never resets angle
 * - Dual-layer preloaded artwork crossfade (zero blank flash on track change)
 * - Buffering orbital rim halo & minimalist pivoting tonearm on Expanded view
 */
export function VinylArtwork({
  artworkUrl,
  title,
  dominantColor,
  artGradient,
  isPlaying,
  isBuffering = false,
  size,
}: VinylArtworkProps) {
  const cfg = SIZE_CONFIG[size];
  const normalizedUrl = artworkUrl?.trim() ? artworkUrl.trim() : null;

  const [displayedUrl, setDisplayedUrl] = useState<string | null>(normalizedUrl);
  const [previousUrl, setPreviousUrl] = useState<string | null>(null);
  const [incomingVisible, setIncomingVisible] = useState(true);
  const [imgError, setImgError] = useState(false);

  // Reset image error state automatically whenever a fresh artworkDataUrl arrives
  useEffect(() => {
    setImgError(false);
  }, [normalizedUrl]);

  useEffect(() => {
    if (normalizedUrl === displayedUrl) {
      return;
    }

    if (!normalizedUrl) {
      setPreviousUrl(null);
      setDisplayedUrl(null);
      setIncomingVisible(true);
      setImgError(false);
      return;
    }

    let cancelled = false;
    let cleanupPrevTimer: number | null = null;
    const preloader = new Image();
    preloader.onload = () => {
      if (cancelled) {
        return;
      }
      setPreviousUrl(displayedUrl);
      setDisplayedUrl(normalizedUrl);
      setImgError(false);
      setIncomingVisible(false);
      window.requestAnimationFrame(() => {
        if (!cancelled) {
          setIncomingVisible(true);
        }
      });
      cleanupPrevTimer = window.setTimeout(() => {
        if (!cancelled) {
          setPreviousUrl(null);
        }
      }, 500);
    };
    preloader.onerror = () => {
      if (cancelled) {
        return;
      }
      setPreviousUrl(null);
      setDisplayedUrl(null);
      setImgError(true);
      setIncomingVisible(true);
    };
    preloader.src = normalizedUrl;

    return () => {
      cancelled = true;
      if (cleanupPrevTimer !== null) {
        window.clearTimeout(cleanupPrevTimer);
      }
    };
  }, [displayedUrl, normalizedUrl]);

  const showArtworkImage = Boolean(displayedUrl && !imgError);

  return (
    <div className={`relative shrink-0 ${cfg.outerClass}`}>
      {/* Soft dominant-color aura behind vinyl (slow 900ms transition, zero strobing) */}
      <div
        aria-hidden="true"
        className={`pointer-events-none absolute rounded-full ${cfg.auraClass}`}
        style={{
          background: `radial-gradient(circle, ${dominantColor}66 0%, transparent 72%)`,
          opacity: isPlaying ? 0.72 : 0.36,
          transition: "background 900ms ease-out, opacity 600ms ease-out",
        }}
      />

      {/* Buffering orbital halo */}
      {isBuffering && (
        <div
          aria-hidden="true"
          className="vinyl-buffer-ring pointer-events-none absolute -inset-[2px] rounded-full"
          style={{
            background: `conic-gradient(from 0deg, transparent 0deg, transparent 250deg, ${dominantColor} 335deg, rgba(255,255,255,0.92) 360deg)`,
            WebkitMask:
              "radial-gradient(farthest-side, transparent calc(100% - 2px), #000 calc(100% - 1px))",
            mask: "radial-gradient(farthest-side, transparent calc(100% - 2px), #000 calc(100% - 1px))",
          }}
        />
      )}

      {/* Vinyl Disc Shell */}
      <div
        className="relative h-full w-full overflow-hidden rounded-full shadow-[0_6px_18px_rgba(0,0,0,0.62)] ring-1 ring-white/15"
        style={{
          background:
            "radial-gradient(circle at 50% 50%, #161822 0%, #0b0d13 42%, #07080c 100%)",
        }}
      >
        {/* Rotating Vinyl Grooves + Circular Center Label */}
        <div
          className="vinyl-disc-spin relative flex h-full w-full items-center justify-center rounded-full"
          style={{
            animationPlayState: isPlaying ? "running" : "paused",
            backgroundImage:
              "repeating-radial-gradient(circle at 50% 50%, rgba(255,255,255,0.06) 0px, rgba(255,255,255,0.06) 1px, transparent 1px, transparent 3px)",
          }}
        >
          {/* Circular Album Art Center Label with Dual-Layer Crossfade */}
          <div
            className={`relative flex items-center justify-center overflow-hidden rounded-full ring-1 ring-white/25 ${cfg.labelClass}`}
            style={{ background: artGradient }}
          >
            {previousUrl && showArtworkImage && (
              <img
                src={previousUrl}
                alt=""
                aria-hidden="true"
                className="absolute inset-0 h-full w-full object-cover"
              />
            )}
            {showArtworkImage && displayedUrl ? (
              <img
                key={displayedUrl}
                src={displayedUrl}
                alt={title}
                onError={() => setImgError(true)}
                className="relative z-10 h-full w-full object-cover transition-opacity duration-450 ease-out"
                style={{ opacity: incomingVisible ? 1 : 0 }}
              />
            ) : (
              <div
                className="relative z-10 flex h-full w-full items-center justify-center rounded-full"
                style={{
                  background: `radial-gradient(circle at 35% 30%, rgba(255,255,255,0.28) 0%, transparent 55%), ${artGradient}`,
                }}
              >
                <Music
                  className={`text-white/95 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] ${cfg.iconClass}`}
                  strokeWidth={2}
                />
              </div>
            )}

            {/* Center metallic spindle dot/hole */}
            <span
              aria-hidden="true"
              className={`absolute z-20 rounded-full bg-slate-950 ring-1 ring-white/50 shadow-inner ${cfg.spindleClass}`}
            />
          </div>
        </div>

        {/* Stationary diagonal specular sheen sitting ABOVE rotating grooves */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-full"
          style={{
            background:
              "conic-gradient(from 215deg at 50% 50%, transparent 0deg, rgba(255,255,255,0.16) 28deg, transparent 62deg, transparent 180deg, rgba(255,255,255,0.12) 208deg, transparent 242deg)",
          }}
        />
      </div>

      {/* Minimalist Pivoting Metallic Tonearm (Expanded / Hero View Only) */}
      {(size === "expanded" || size === "hero") && (
        <svg
          aria-hidden="true"
          viewBox="0 0 28 36"
          className={`pointer-events-none absolute -top-1 -right-2 z-20 origin-[21px_6px] drop-shadow-[0_2px_4px_rgba(0,0,0,0.6)] ${
            size === "hero" ? "h-11 w-8" : "h-9 w-7"
          }`}
          style={{
            transform: isPlaying ? "rotate(0deg)" : "rotate(-18deg)",
            transition: "transform 500ms cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >
          {/* Pivot gimbal */}
          <circle
            cx="21"
            cy="6"
            r="3.2"
            fill="rgba(226, 232, 240, 0.9)"
            stroke="rgba(15, 23, 42, 0.7)"
            strokeWidth="0.8"
          />
          <circle cx="21" cy="6" r="1.2" fill="rgba(15, 23, 42, 0.85)" />
          {/* Curved metallic arm */}
          <path
            d="M 21 8.5 L 18 22.5 L 12.5 28"
            fill="none"
            stroke="rgba(241, 245, 249, 0.88)"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Cartridge headshell */}
          <rect
            x="9.5"
            y="26.5"
            width="4.4"
            height="2.4"
            rx="0.9"
            transform="rotate(-38 11.7 27.7)"
            fill={dominantColor}
            stroke="rgba(255,255,255,0.8)"
            strokeWidth="0.5"
          />
        </svg>
      )}
    </div>
  );
}
