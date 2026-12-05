import "server-only";

type Env = Record<string, string | undefined>;

/** Shorter secrets are refused: the cookie's HMAC is only as strong as this. */
const MIN_SECRET_LENGTH = 32;

/** SESSION_SECRET signs the session cookie: a secret, never logged. Null when unset or too short (login is then refused). */
export function readSessionSecret(env: Env = process.env): string | null {
  const secret = env.SESSION_SECRET?.trim();
  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : null;
}
