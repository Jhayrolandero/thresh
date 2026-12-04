import { cn } from "@/lib/utils";

/** The pixel face mark from the HF boards. */
export function LogoMark({ size = 22, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 6 6"
      shapeRendering="crispEdges"
      className={cn("block shrink-0", className)}
      aria-hidden="true"
    >
      <rect width="6" height="6" fill="#FF7A1A" />
      <rect x="1" y="2" width="1" height="1" fill="#0B0D0C" />
      <rect x="4" y="2" width="1" height="1" fill="#0B0D0C" />
      <rect x="1" y="4" width="4" height="1" fill="#0B0D0C" />
    </svg>
  );
}
