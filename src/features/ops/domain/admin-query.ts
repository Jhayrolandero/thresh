import { parseActivityFilter, type ActivityFilterId } from "./activity";

/** The Users table shows this many wallets per page. */
export const USERS_PAGE_SIZE = 50;
/** A wallet address is at most 44 characters; a longer search can't match one. */
export const MAX_USER_SEARCH = 44;
const MAX_PAGE = 10_000;

/** Everything the /admin address carries: the activity view and the Users view, both shareable as a link. */
export type AdminQuery = { activity: ActivityFilterId; page: number; user: string; usersPage: number };

type Params = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

function parsePage(raw: string | undefined): number {
  const page = Number(raw);
  return Number.isInteger(page) && page >= 1 && page <= MAX_PAGE ? page : 1;
}

export const parseUserSearch = (raw: string | undefined): string => (raw ?? "").trim().slice(0, MAX_USER_SEARCH);

export function parseAdminQuery(params: Params): AdminQuery {
  return {
    activity: parseActivityFilter(first(params.activity)),
    page: parsePage(first(params.page)),
    user: parseUserSearch(first(params.user)),
    usersPage: parsePage(first(params.usersPage)),
  };
}

/** A link to /admin with this view, changing only what `change` says; the defaults are left out of the address. */
export function adminHref(query: AdminQuery, change: Partial<AdminQuery> = {}): string {
  const next = { ...query, ...change };
  const search = new URLSearchParams();
  if (next.activity !== "all") search.set("activity", next.activity);
  if (next.page > 1) search.set("page", String(next.page));
  if (next.user) search.set("user", next.user);
  if (next.usersPage > 1) search.set("usersPage", String(next.usersPage));
  const text = search.toString();
  return `/admin${text ? `?${text}` : ""}`;
}
