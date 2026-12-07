import type { ThemeMode } from "../../store";

interface DockedConcaveFilletsProps {
  visible: boolean;
  themeMode: ThemeMode;
  transparentSurface: boolean;
}

/**
 * Crisp 10x10px hardware-style top concave fillets rendered strictly at `top: 0`
 * hugging the left and right edges of the Island pill ONLY in Docked Notch mode
 * (never when floating, tucked, or in ghost dodge mode).
 */
export function DockedConcaveFillets({
  visible,
  themeMode,
  transparentSurface,
}: DockedConcaveFilletsProps) {
  if (!visible) {
    return null;
  }

  const fill =
    themeMode === "light"
      ? transparentSurface
        ? "rgba(246, 248, 252, 0.84)"
        : "rgba(246, 248, 252, 0.90)"
      : transparentSurface
        ? "rgba(11, 13, 18, 0.72)"
        : "rgba(11, 13, 18, 0.84)";

  return (
    <>
      <svg
        width="10"
        height="10"
        viewBox="0 0 10 10"
        aria-hidden="true"
        className="pointer-events-none absolute top-0 -left-[10px] z-10"
      >
        <path d="M0 0 H10 V10 A10 10 0 0 0 0 0 Z" fill={fill} />
      </svg>
      <svg
        width="10"
        height="10"
        viewBox="0 0 10 10"
        aria-hidden="true"
        className="pointer-events-none absolute top-0 -right-[10px] z-10"
      >
        <path d="M0 0 H10 A10 10 0 0 0 0 10 Z" fill={fill} />
      </svg>
    </>
  );
}
