import { useId } from "react";

import { cn } from "@/lib/utils";

/** Stripes of the coin: same geometry as src/app/icon.svg (coinT-F). */
const STRIPE_Y = [3, 6.7, 10.4, 14.1, 17.8, 21.5, 25.2, 28.9];
const T_PATH = "M9 9H23V13H18V24H14V13H9Z";

/** The striped coin T: orange stripes that turn white inside the T. */
export function LogoMark({ size = 20, className }: { size?: number; className?: string }) {
  // useId can contain characters that are invalid inside url(#...), so keep letters and digits.
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const coinId = `${uid}-coin`;
  const teeId = `${uid}-tee`;
  const maskId = `${uid}-mask`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      className={cn("block shrink-0", className)}
      aria-hidden="true"
    >
      <defs>
        <clipPath id={coinId}>
          <circle cx="16" cy="16" r="13.5" />
        </clipPath>
        <clipPath id={teeId}>
          <path d={T_PATH} />
        </clipPath>
        <mask id={maskId}>
          <rect width="32" height="32" fill="#fff" />
          <path d={T_PATH} fill="#000" />
        </mask>
      </defs>
      <g clipPath={`url(#${coinId})`} mask={`url(#${maskId})`}>
        {STRIPE_Y.map((y) => (
          <rect key={y} x="0" y={y} width="32" height="2.5" fill="#ff5a26" />
        ))}
      </g>
      <g clipPath={`url(#${teeId})`}>
        {STRIPE_Y.map((y) => (
          <rect key={y} x="0" y={y} width="32" height="2.5" fill="#f5f5f5" />
        ))}
      </g>
    </svg>
  );
}
