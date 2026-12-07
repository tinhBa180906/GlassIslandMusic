import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { computeLyricMarqueeTiming } from "../../utils/lyricMarquee";

interface ScrollingLyricTextProps {
  text: string;
  lineDurationMs?: number | null;
  className?: string;
}

/**
 * Full-line smooth scrolling lyric marquee (`FEAT-2.4.0`).
 * - Measures actual text `scrollWidth` vs visible `clientWidth` via `ResizeObserver`.
 * - Renders cleanly without animation when text fits (`overflow <= 2px`).
 * - Smoothly glides from `0px` to `-overflowPx` with feathered horizontal edge masks
 *   when long lyrics overflow (never truncating with `...`).
 */
export function ScrollingLyricText({
  text,
  lineDurationMs = null,
  className = "",
}: ScrollingLyricTextProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLSpanElement | null>(null);
  const [overflowPx, setOverflowPx] = useState(0);

  useLayoutEffect(() => {
    const measure = () => {
      const container = containerRef.current;
      const span = textRef.current;
      if (!container || !span) return;
      const diff = span.scrollWidth - container.clientWidth;
      setOverflowPx(diff > 2 ? Math.ceil(diff) : 0);
    };

    measure();
    const container = containerRef.current;
    if (!container || typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [text]);

  const timing = computeLyricMarqueeTiming(overflowPx, lineDurationMs);

  const marqueeStyle = timing.shouldScroll
    ? ({
        "--marquee-distance": `-${timing.distancePx}px`,
        "--marquee-duration": `${timing.durationSec}s`,
      } as CSSProperties)
    : undefined;

  return (
    <div
      ref={containerRef}
      className={`min-w-0 flex-1 overflow-hidden ${
        timing.shouldScroll ? "lyric-marquee-mask" : ""
      }`}
    >
      <span
        key={text}
        ref={textRef}
        style={marqueeStyle}
        className={`inline-block whitespace-nowrap ${
          timing.shouldScroll ? "lyric-marquee-run" : "track-meta-enter"
        } ${className}`}
      >
        {text}
      </span>
    </div>
  );
}
