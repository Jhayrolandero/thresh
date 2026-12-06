import "server-only";

export const HELIUS_PROJECT_ID_VAR = "HELIUS_PROJECT_ID";

type Env = Record<string, string | undefined>;

/** The Helius project whose usage the Ops page shows. Null when unset: the section then asks for it. Not a secret. */
export function readHeliusProjectId(env: Env = process.env): string | null {
  return env[HELIUS_PROJECT_ID_VAR]?.trim() || null;
}
