import Image from "next/image";

import { cn } from "@/lib/utils";

/** Thresh's avatar: mascot F, the round orange coin spirit (public/thresh-agent-192.png). */
export function AgentAvatar({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <Image
      src="/thresh-agent-192.png"
      width={size}
      height={size}
      unoptimized
      alt=""
      aria-hidden="true"
      className={cn("block shrink-0 [image-rendering:crisp-edges]", className)}
    />
  );
}
