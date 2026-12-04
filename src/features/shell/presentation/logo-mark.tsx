import { cn } from "@/lib/utils";

/** The pixel face mark: orange square, two eyes, a mouth (Tokens artboard). */
export function LogoMark({ size = 20, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      shapeRendering="crispEdges"
      className={cn("block shrink-0", className)}
      aria-hidden="true"
    >
      <rect width="20" height="20" fill="#ff5a26" />
      <rect x="5" y="7" width="2.5" height="2.5" fill="#0a0a0a" />
      <rect x="12.5" y="7" width="2.5" height="2.5" fill="#0a0a0a" />
      <rect x="6" y="12.5" width="8" height="1.8" fill="#0a0a0a" />
    </svg>
  );
}
