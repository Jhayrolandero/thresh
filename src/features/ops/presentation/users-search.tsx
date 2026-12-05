import Form from "next/form";
import Link from "next/link";
import { SearchIcon } from "lucide-react";

import { adminHref, MAX_USER_SEARCH, type AdminQuery } from "../domain/admin-query";
import { ROW_BUTTON } from "./parts";

/**
 * Searches every wallet on the server (a piece of the address, any case), not just the rows on screen:
 * a plain GET form, so the search is in the address and works without script. A new search starts at page 1.
 */
export function UsersSearch({ query }: { query: AdminQuery }) {
  return (
    <Form action="/admin" className="flex items-center gap-2" role="search" aria-label="Search users">
      {query.activity !== "all" && <input type="hidden" name="activity" value={query.activity} />}
      {query.page > 1 && <input type="hidden" name="page" value={query.page} />}
      <label className="flex h-9 w-full max-w-80 items-center gap-2.5 border border-border bg-card px-2.5 text-dim">
        <SearchIcon className="size-3.5 shrink-0" strokeWidth={1.75} aria-hidden />
        <span className="sr-only">Search a wallet</span>
        <input
          type="search"
          name="user"
          defaultValue={query.user}
          maxLength={MAX_USER_SEARCH}
          placeholder="Search a wallet"
          autoComplete="off"
          className="h-[34px] min-w-0 flex-1 bg-transparent text-[13px] text-foreground outline-none"
        />
      </label>
      <button type="submit" className={ROW_BUTTON}>
        Search
      </button>
      {query.user && (
        <Link href={adminHref(query, { user: "", usersPage: 1 })} scroll={false} className={ROW_BUTTON}>
          Clear
        </Link>
      )}
    </Form>
  );
}
