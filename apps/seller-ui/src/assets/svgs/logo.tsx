import React, { useId } from "react";

/**
 * EcommerceLogo
 * -------------
 * A flat, geometric mark for an ecommerce app: an isometric shipping box
 * (the physical goods) paired with a small orbiting dot (order tracking /
 * motion — the digital layer). Works down to favicon size; the wordmark
 * is optional for full lockups (headers, splash screens, etc).
 *
 * Usage:
 *   <EcommerceLogo />                                  // icon only, 96px
 *   <EcommerceLogo withWordmark name="Cartway" />       // full lockup
 *   <EcommerceLogo size={32} background="none" />       // bare icon, no canvas
 */

type EcommerceLogoProps = {
  /** Pixel height of the rendered logo. Width scales automatically. */
  size?: number;
  /** Show the name next to the icon as a full lockup. */
  withWordmark?: boolean;
  /** Brand name used in the wordmark. Swap this for your actual app name. */
  name?: string;
  /** "canvas" = rounded app-icon background, "none" = transparent icon only. */
  background?: "canvas" | "none";
  className?: string;
};

export default function Logo({
  size = 96,
  withWordmark = false,
  name = "Cartway",
  background = "canvas",
  className = "",
}: EcommerceLogoProps) {
  const uid = useId().replace(/:/g, "");

  const iconWidth = 100;
  const iconHeight = 100;
  const wordmarkWidth = 210;
  const totalWidth = withWordmark ? iconWidth + wordmarkWidth : iconWidth;

  return (
    <svg
      className={className}
      width={(size * totalWidth) / iconHeight}
      height={size}
      viewBox={`0 0 ${totalWidth} ${iconHeight}`}
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label={`${name} logo`}
    >
      <defs>
        <linearGradient id={`canvas-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#2E2559" />
          <stop offset="100%" stopColor="#1A1533" />
        </linearGradient>
        <linearGradient id={`top-${uid}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#F7BE66" />
          <stop offset="100%" stopColor="#EE9A2E" />
        </linearGradient>
      </defs>

      {/* Optional rounded app-icon canvas */}
      {background === "canvas" && (
        <rect
          x="4"
          y="4"
          width={iconWidth - 8}
          height={iconHeight - 8}
          rx="22"
          fill={`url(#canvas-${uid})`}
        />
      )}

      {/* --- Isometric package mark --- */}
      <g>
        {/* Top face */}
        <path d="M50 26 L73 39.5 L50 53 L27 39.5 Z" fill={`url(#top-${uid})`} />
        {/* Left face */}
        <path d="M27 39.5 L50 53 L50 80 L27 66.5 Z" fill="#453876" />
        {/* Right face */}
        <path d="M73 39.5 L50 53 L50 80 L73 66.5 Z" fill="#241C47" />

        {/* Seam lines (packing-tape detail) */}
        <path
          d="M50 53 L50 80"
          stroke="#B9AFD9"
          strokeOpacity="0.55"
          strokeWidth="1.4"
        />
        <path
          d="M27 39.5 L50 53 L73 39.5"
          stroke="#B9AFD9"
          strokeOpacity="0.55"
          strokeWidth="1.4"
          fill="none"
        />

        {/* Orbit signature: tracking dot circling the box's top-right edge */}
        <path
          d="M69 30 A 14 7 -24 1 1 78 46"
          stroke="#F2A544"
          strokeWidth="2"
          strokeLinecap="round"
          fill="none"
          opacity="0.9"
        />
        <circle cx="78" cy="46" r="3" fill="#F2A544" />
      </g>

      {/* --- Optional wordmark --- */}
      {withWordmark && (
        <text
          x={iconWidth + 14}
          y={iconHeight / 2 + 8}
          fontFamily="'Space Grotesk', 'Inter', system-ui, sans-serif"
          fontWeight={600}
          fontSize="30"
          fill="#1E1B29"
          letterSpacing="-0.02em"
        >
          {name}
        </text>
      )}
    </svg>
  );
}
