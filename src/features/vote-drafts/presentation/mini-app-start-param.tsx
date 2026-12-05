"use client";

import { useState } from "react";
import Script from "next/script";
import { useRouter } from "next/navigation";

type TelegramWindow = Window & { Telegram?: { WebApp?: { initDataUnsafe?: { start_param?: string } } } };

/** Telegram's Mini App script, then its start_param: back to /vote with it as the query, which the server resolves. */
export function MiniAppStartParam() {
  const router = useRouter();
  const [missing, setMissing] = useState(false);

  const readStartParam = () => {
    const param = (window as TelegramWindow).Telegram?.WebApp?.initDataUnsafe?.start_param;
    if (param) router.replace(`/vote?tgWebAppStartParam=${encodeURIComponent(param)}`);
    else setMissing(true);
  };

  return (
    <div className="flex flex-1 items-center justify-center py-24">
      <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" onReady={readStartParam} onError={() => setMissing(true)} />
      <p className="max-w-md text-center text-[15px] text-muted-foreground">
        {missing ? "This link doesn't name a vote. Open it from the Vote button under Thresh's message in Telegram." : "Opening the vote…"}
      </p>
    </div>
  );
}
