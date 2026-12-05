"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";

import { ConnectWalletDialog } from "./connect-wallet-dialog";
import { announceSessionChange } from "./session-signal";

type WalletLogin = {
  /** Opens the Connect wallet dialog; `then` runs after a successful login (the page has refreshed). */
  open: (then?: () => void) => void;
  /** APP_BASE_URL as configured (not a secret), or null: the `ref` of the wallet browse links. */
  appBaseUrl: string | null;
};

const WalletLoginContext = createContext<WalletLogin | null>(null);

/** One Connect wallet dialog for the whole app: the header, the chat and the treasury pages open it. */
export function WalletLoginProvider({ children, appBaseUrl = null }: { children: ReactNode; appBaseUrl?: string | null }) {
  const router = useRouter();
  const [isOpen, setOpen] = useState(false);
  const after = useRef<(() => void) | undefined>(undefined);
  const open = useCallback((then?: () => void) => {
    after.current = then;
    setOpen(true);
  }, []);
  const close = useCallback(() => setOpen(false), []);
  const loggedIn = useCallback(() => {
    setOpen(false);
    // The header, sidebar and edit controls are read on the server per request; client parts that read the session listen here.
    router.refresh();
    announceSessionChange();
    after.current?.();
    after.current = undefined;
  }, [router]);
  const value = useMemo(() => ({ open, appBaseUrl }), [open, appBaseUrl]);
  return (
    <WalletLoginContext.Provider value={value}>
      {children}
      {isOpen && <ConnectWalletDialog onClose={close} onLoggedIn={loggedIn} />}
    </WalletLoginContext.Provider>
  );
}

/** APP_BASE_URL for client parts (null outside the provider or when unset). */
export function useAppBaseUrl(): string | null {
  return useContext(WalletLoginContext)?.appBaseUrl ?? null;
}

export function useWalletLogin(): WalletLogin {
  const value = useContext(WalletLoginContext);
  if (!value) throw new Error("useWalletLogin needs a WalletLoginProvider");
  return value;
}
