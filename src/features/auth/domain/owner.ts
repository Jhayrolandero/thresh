/**
 * Who owns what a visitor watched and chatted (user decision, 2026-12-06, the way ChatGPT handles guests): a logged-in
 * wallet, or a guest, a random id in a signed cookie that is set the first time a guest watches or chats.
 */
export const OWNER_KINDS = ["wallet", "guest"] as const;
export type OwnerKind = (typeof OWNER_KINDS)[number];
export type Owner = { kind: OwnerKind; id: string };

export const walletOwner = (wallet: string): Owner => ({ kind: "wallet", id: wallet });
export const guestOwner = (id: string): Owner => ({ kind: "guest", id });

export const GUEST_COOKIE = "thresh_guest";
/** About one year: a guest keeps their watched treasuries and chats that long without logging in. */
export const GUEST_TTL_SECONDS = 365 * 24 * 60 * 60;

/** A guest id is 128 random bits as base64url (22 characters); anything else is not one we made. */
export const GUEST_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
