import Link from "next/link";

import { cn } from "@/lib/utils";

import { loadActivity, type ActivityData } from "../application/admin-data";
import { ACTIVITY_FILTERS, type ActivityFilterId } from "../domain/activity";
import { SectionShell, Unreadable, ROW_BUTTON } from "./parts";

const TITLE = "Recent activity";
const DESCRIPTION = "Newest first.";

const hrefOf = (filter: ActivityFilterId, page: number) => {
  const query = new URLSearchParams();
  if (filter !== "all") query.set("activity", filter);
  if (page > 1) query.set("page", String(page));
  const text = query.toString();
  return `/admin${text ? `?${text}` : ""}`;
};

/** The feed with its All / Logins / Rules / Votes / Telegram filters; the filter and page live in the URL, so a view can be shared. */
export async function ActivitySection({ filter, page }: { filter: ActivityFilterId; page: number }) {
  let data: ActivityData;
  try {
    data = await loadActivity(filter, page);
  } catch {
    return <Unreadable title={TITLE} description={DESCRIPTION} />;
  }
  const tabs = (
    <div role="tablist" aria-label="Filter activity" className="flex border border-border">
      {ACTIVITY_FILTERS.map((f) => (
        <Link
          key={f.id}
          role="tab"
          aria-selected={f.id === filter}
          href={hrefOf(f.id, 1)}
          scroll={false}
          className={cn("inline-flex h-8 items-center px-3.5 text-[13px] transition-colors hover:bg-raise hover:text-foreground", f.id === filter ? "bg-raise text-foreground" : "text-muted-foreground")}
        >
          {f.label}
        </Link>
      ))}
    </div>
  );
  return (
    <SectionShell title={TITLE} description={DESCRIPTION} action={tabs}>
      <div className="border border-border bg-card hover:border-line-2">
        {data.rows.length === 0 ? (
          <p className="px-4 py-5 text-[13.5px] text-muted-foreground">Nothing recorded yet. Activity is kept from the day this page was added; earlier history is not filled in.</p>
        ) : (
          <ul data-activity-feed="">
            {data.rows.map((row) => (
              <li key={row.id} className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5 border-b border-border px-4 py-[11px] text-[13.5px] last:border-b-0 hover:bg-raise">
                <span className="w-[84px] shrink-0 font-mono text-xs text-dim tabular-nums">{row.ago}</span>
                <span className="w-24 shrink-0 font-mono text-[12.5px] text-muted-foreground tabular-nums">{row.actor}</span>
                <span className="min-w-[220px] flex-1">{row.line}</span>
                <span className="text-[12.5px] text-muted-foreground">{row.treasury}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {(page > 1 || data.hasMore) && (
        <nav aria-label="Activity pages" className="flex items-center justify-end gap-2">
          {page > 1 && (
            <Link href={hrefOf(filter, page - 1)} scroll={false} className={ROW_BUTTON}>
              Newer
            </Link>
          )}
          <span className="font-mono text-xs text-dim">Page {page}</span>
          {data.hasMore && (
            <Link href={hrefOf(filter, page + 1)} scroll={false} className={ROW_BUTTON}>
              Older
            </Link>
          )}
        </nav>
      )}
    </SectionShell>
  );
}
