import type { ProviderKind } from "../../types";

interface ProviderMeta {
  label: string;
  shortLabel: string;
  color: string;
  accentColor: string;
  artGradient: string;
}

const PROVIDER_META: Record<ProviderKind, ProviderMeta> = {
  YTM: {
    label: "YouTube Music",
    shortLabel: "YTM",
    color: "#FF2D55",
    accentColor: "#7C3AED",
    artGradient: "linear-gradient(135deg, #FF2D55 0%, #5B21B6 100%)",
  },
  SC: {
    label: "SoundCloud",
    shortLabel: "SC",
    color: "#FF6B00",
    accentColor: "#F59E0B",
    artGradient: "linear-gradient(135deg, #FF6B00 0%, #B45309 100%)",
  },
  SP: {
    label: "Spotify",
    shortLabel: "Spotify",
    color: "#1DB954",
    accentColor: "#06B6D4",
    artGradient: "linear-gradient(135deg, #1DB954 0%, #0E7490 100%)",
  },
};

export interface ProviderTheme {
  dominantColor: string;
  accentColor: string;
  artGradient: string;
}

const IDLE_THEME: ProviderTheme = {
  dominantColor: "#38BDF8",
  accentColor: "#6366F1",
  artGradient: "linear-gradient(135deg, #1E293B 0%, #334155 100%)",
};

export function getProviderTheme(provider: ProviderKind | null): ProviderTheme {
  if (!provider) {
    return IDLE_THEME;
  }
  const meta = PROVIDER_META[provider];
  return {
    dominantColor: meta.color,
    accentColor: meta.accentColor,
    artGradient: meta.artGradient,
  };
}

interface SourceBadgeProps {
  provider: ProviderKind;
  variant?: "dot" | "pill";
}

export function SourceBadge({ provider, variant = "dot" }: SourceBadgeProps) {
  const meta = PROVIDER_META[provider];

  if (variant === "dot") {
    return (
      <span
        title={meta.label}
        aria-label={meta.label}
        className="inline-block h-2 w-2 shrink-0 rounded-full"
        style={{
          backgroundColor: meta.color,
          boxShadow: `0 0 8px ${meta.color}AA`,
        }}
      />
    );
  }

  return (
    <span
      title={meta.label}
      className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/10 px-2 py-0.5 text-[10px] font-medium tracking-wide text-white/95"
    >
      <span
        aria-hidden="true"
        className="h-1.5 w-1.5 rounded-full"
        style={{ backgroundColor: meta.color }}
      />
      <span>{meta.shortLabel}</span>
    </span>
  );
}
