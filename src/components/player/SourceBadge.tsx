import type { ProviderKind } from "../../types";

interface ProviderMeta {
  label: string;
  shortLabel: string;
  color: string;
}

const PROVIDER_META: Record<ProviderKind, ProviderMeta> = {
  YTM: { label: "YouTube Music", shortLabel: "YTM", color: "#FF2D55" },
  SC: { label: "SoundCloud", shortLabel: "SC", color: "#FF6B00" },
  SP: { label: "Spotify", shortLabel: "Spotify", color: "#1DB954" },
};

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
