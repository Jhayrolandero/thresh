# Free ways to call GET /api/cron/watch every minute

Date seen: 2026-12-05 (all pages fetched that day; Vercel pages show their own last_updated stamps). Primary sources only (each vendor's own docs/pricing pages). Labels: **Confirmed** (quote + URL), **Inferred** (basis + cheapest check), **Not confirmed** ("not found in docs").

## Comparison table

| Option | Free? 1-min interval | Free-tier limits | Authorization header | Failure alerts / retries | Card at signup | Verdict for 1-min |
|---|---|---|---|---|---|---|
| Vercel Cron (Hobby) | No. Daily only, +/-59 min precision | 100 jobs/project | Auto-sends `Authorization: Bearer CRON_SECRET` | Not found in docs (retries) | n/a | Not usable |
| Vercel Schedules (Beta, successor) | No. Hobby: every 15 min, jitter always 15 min | 1,000 schedules/team; 5,000 runs/billing period | Not found in docs | Not found in docs | n/a | Not usable |
| Vercel Workflow loop (sleep 1 min) | Technically runs, but blows the free allowance | 50,000 events/mo on Hobby | In-code | Step retries emit events | n/a | Not usable (about 4.3x over budget) |
| cron-job.org | Yes, every minute | No job-count cap ("fair usage"); 30 s timeout; no monthly quota stated | Yes, custom headers | Email on failure/recovery; job disabled after more than 25 consecutive failures; retries not found in docs | Not found in docs | Best fit |
| Cloudflare Workers Cron Trigger | Yes, `* * * * *` is documented | 5 triggers (Free); 100,000 req/day; cron CPU 10 ms (Free) | Yes, set in Worker code (secret binding) | No built-in notifications or retries documented | Not found in docs | Runner-up |
| Upstash QStash schedule | Resolution 1 min, but free = 1,000 msgs/day vs 1,440 needed | 10 schedules; 1,000 msgs/day (soft); 15 min response | Yes, via `Upstash-Forward-Authorization` | Default 3 retries (each counts as a message); DLQ; failure notifications not found in docs | Not found in docs | Over quota at 1 min (OK at 2 min) |
| GitHub Actions schedule | No. "once every 5 minutes" minimum | Public repos: standard runners free; private: $12/mo credit (Free plan) | Yes, in workflow (curl + secret) | Email to last editor of cron line | Not found in docs | Fails 1-min requirement |
| FastCron | No. Free = 5 min interval | 15 jobs, 15 s timeout, 50 logs | Yes ("HTTP headers" setting) | Email/Slack/Discord/Telegram/webhook; retries not found in docs | Not stated (signup gives 14-day Pro trial) | Fails 1-min requirement |
| EasyCron | No. Free = 20 min min interval | 5 s timeout, 10 logs, "200 EPD" | "Custom HTTP settings" listed | Email, Slack, webhook | Not found in docs | Fails 1-min requirement |

## Recommendation

**Primary: cron-job.org.** It is the only free option here that is Confirmed to allow a 1-minute interval, custom headers and failure emails with no job cap and no stated monthly quota. Setup: one job, URL `https://<app>/api/cron/watch`, method GET, header `Authorization: Bearer <CRON_SECRET>`, failure notification on.
- Keep the handler under 30 s (or return fast and do work in the background), because cron-job.org closes the connection at 30 s.
- Punctuality is explicitly not guaranteed. Make the watch idempotent and let it compute "since last run" from stored state, not from the tick count.
- Risk: the ToS says the operator may lock accounts for "assumed abuse" and may shut the service down at any time, with no warranty. Acceptable for a hackathon.

**Runner-up: Cloudflare Workers Cron Trigger** (Worker with `scheduled()` that does `fetch(url, {headers:{Authorization:'Bearer '+env.CRON_SECRET}})`). It is more controllable (you can add your own retry and alerting in code) and well inside the Free limits (1,440 invocations/day against 100,000/day). Costs: a Cloudflare account plus Wrangler deploy, and documented jitter and reliability statements are thin (see details).

Not recommended: Vercel Workflow as scheduler (over the free event budget), GitHub Actions, FastCron, EasyCron (intervals too long), QStash (daily message cap below 1,440).

## Details with sources

### Vercel Cron Jobs, current plan limits (Confirmed)
Source: https://vercel.com/docs/cron-jobs/usage-and-pricing (page shows last_updated 2026-07-15).
- Table: Hobby = 100 cron jobs, minimum interval "Once per day", precision "Per-hour (+/-59 min)"; Pro = 100 jobs, "Once per minute", "Per-minute"; Enterprise = 100, "Once per minute", "Per-minute".
- "Hobby accounts are limited to daily cron jobs. This cron expression would run more than once per day." (deployment error text); "a cron job configured as `0 1 * * *` ... will trigger anywhere between 1:00 am and 1:59 am."
- Cron Jobs are labelled "a legacy feature" that "will be migrated to Schedules".
- Auth: https://vercel.com/docs/cron-jobs/manage-cron-jobs , "The value of the variable will be automatically sent as an `Authorization` header" when `CRON_SECRET` is set (this is why the endpoint checks it).
- Retries for failed cron invocations: not found in docs (the sections I could retrieve did not state it; the fetch tool summarised the page, so the full page is the cheapest check).

### Vercel Schedules (Beta) (Confirmed)
Source: https://vercel.com/docs/schedules/limits . "Most frequent cron schedule: Every 15 minutes" on Hobby; "Jitter window: Always 15 minutes" on Hobby; Pro "Every minute, with a 1-minute jitter window". Hobby: "a team can create up to 500 dynamic schedules and run its schedules up to 5,000 times" per billing period; beyond that "Scheduled runs, which Vercel skips". Beta: "these limits may change before general availability." Also https://vercel.com/docs/schedules/configuration (`jitter`: "Hobby always uses 15"). So Schedules does not fix the Hobby problem.

### Vercel Workflow as a scheduler (Confirmed docs + arithmetic)
Sources: https://vercel.com/docs/workflows/pricing (last_updated 2026-09-16): Hobby includes "50,000 events / month"; overage rate "$0.02 per 1K events" (on-demand rates are listed for Pro; Hobby behaviour past the allowance is not found in docs). "a normal step function execution produces three events: `step_created`, `step_started`, and `step_completed`"; each retry adds `step_retrying`. Sleep events: https://workflow-sdk.dev/docs/how-it-works/event-sourcing lists `wait_created` and `wait_completed` (2 events per sleep). https://workflow-sdk.dev/docs/api-reference/workflow/sleep: sleep suspends "without consuming any resources"; maximum sleep/loop length not stated.
- Arithmetic (Inferred from the above; check: run the loop for 10 minutes and read the Workflow Events usage in the Vercel dashboard): one iteration = 1 step (3) + 1 sleep (2) = 5 events. 43,200 iterations in 30 days = **216,000 events/mo, about 4.3x the 50,000 allowance**. Sleep alone = 86,400; one step alone = 129,600. 50,000 / 5 = 10,000 iterations, about 6.9 days of continuous per-minute looping. Run-level events (`run_created`, etc.) are extra.
- Function compute for each step also bills at normal Function rates (same page). A per-run event cap and a Hobby workflow limits page: not found (https://vercel.com/docs/workflow/limits returned 404).
- Even a looser interval would only work at roughly every 5 minutes or longer (about 8,640 iterations x 5 = 43,200 events/mo), but then plain cron-job.org is simpler.

### cron-job.org
Sources: https://cron-job.org/en/faq/ , https://cron-job.org/en/ , https://cron-job.org/en/tos/ , https://docs.cron-job.org/rest-api.html .
- Price: "Our service is entirely free of charge." Homepage: "financed entirely by voluntary donations."
- Interval: "Every cronjob can be executed up to 60 times an hour, i.e. every minute."
- Jobs: "We do not limit the number of cronjobs per account, but we expect fair usage of our services."
- Timeout: "If your URL/script does not finish after 30 seconds, it will timeout and we will close the connection." Output read limit 64 KB.
- Headers: custom headers supported; "User-Agent" and "Connection" headers are ignored. Homepage: "set a job's request method, headers, and body data".
- Reliability: "we cannot give a promise or a guarantee on punctuality." Delays possible in peak hours and may be intentional for jobs that failed often or ran long.
- Notifications: "Get notified when one of your jobs fail or starts working again after prior failure" (email; webhooks for Slack/Telegram/Discord). Jobs can be disabled "when it subsequently fails more than 25 times" (FAQ wording as extracted).
- Retries: not found in docs. Monthly request quota: not found in docs. Credit card at signup: not found in docs (signup page https://console.cron-job.org/signup is client-rendered; check by opening it).
- ToS: Section 1 service is free; Section 3 jobs only for sites you own or have permission for; Section 4 "without any warranty"; Section 6 operator may "delete/lock user accounts without prior notice and without giving reasons" for "assumed abuse" and "shut down this service at any time"; Section 7 not intended for "sensitive company data". Commercial/hackathon use: not directly addressed (not found in docs). Extracted via a summarising fetch; read https://cron-job.org/en/tos/ to confirm wording.
- REST API (only matters if you script setup): default 100 requests/day; create job 1/s and 5/min.

### Cloudflare Workers Cron Triggers
Sources: https://developers.cloudflare.com/workers/configuration/cron-triggers/ , https://developers.cloudflare.com/workers/platform/limits/ , https://developers.cloudflare.com/workers/platform/pricing/ .
- Limits table: "Number of Cron Triggers per account | 5 | 1,000" (Free | Paid); "CPU time per Cron Trigger | 10 ms" on Free; "Accounts on the Workers Free plan have a daily request limit of 100,000 requests, resetting at midnight UTC." Cron/Queue/alarm duration limit 15 minutes; subrequests 50 per invocation on Free.
- Interval: example "* * * * *" labelled "At every minute"; an explicit minimum is not stated. Cron "execute on UTC time".
- Reliability: "Scheduled invocations can be missed until propagation completes"; config changes take "up to 15 minutes" to propagate. Jitter or delivery SLA: not found in docs.
- Retries: no general policy; only a `noRetry` flag exists on the controller. Failure notifications: not found in docs. Custom headers: no feature, but the Worker's own `fetch` can set any header (Inferred from standard Workers fetch; check: deploy a Worker that calls an echo endpoint).
- CPU: the 10 ms Free CPU cap counts CPU, not time waiting on the network (Inferred; check: run it and watch for Error 1102 in logs). Cron Events keep "the 100 most recent invocations".
- Card at signup, commercial-use terms: not found in docs.

### Upstash QStash schedules
Sources: https://upstash.com/pricing/qstash , https://upstash.com/docs/qstash/features/schedules , https://upstash.com/docs/qstash/api-reference/schedules/create-a-schedule , https://upstash.com/docs/qstash/features/retry .
- Free: "Messages per day: 1,000", "Max active schedules: 10", "Max HTTP response duration: 15 minutes", bandwidth 50 GB/mo, message size 1 MB. "These are soft limits and apply only if you consistently exceed your quota"; sustained excess may return 429.
- "Scheduled messages are billed once for each time the schedule triggers." "In case of retries, each retry is counted as an additional message." A 1-minute schedule = 1,440 messages/day, over the 1,000 cap (Inferred from the two quotes; check: Upstash console usage after one day). Every 2 minutes = 720/day fits.
- "The maximum schedule resolution is 1 minute." Schedules can take "up to 60 seconds" to load first time.
- Headers: "Upstash-Forward-Authorization: Bearer <token>" is delivered as "Authorization: Bearer <token>".
- Retries: default 3, backoff `min(86400, e^(2.5n))` s (first retry about 12 s).
- Failure notifications, card at signup, ToS commercial terms: not found in docs.

### GitHub Actions schedule
Sources: https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows , https://docs.github.com/en/billing/concepts/product-billing/github-actions .
- "The shortest interval you can run scheduled workflows is once every 5 minutes." Delays "during periods of high loads"; "High load times include the start of every hour"; "some queued jobs may be dropped"; public-repo schedules "automatically disabled when no repository activity has occurred in 60 days."
- Failure notice goes "to the user who last modified the cron syntax."
- Free: standard runners in public repos are free; private repos: Free plan "$12 USD included compute usage per month". Without a payment method, "usage is blocked once you consume the included compute usage."
- Disqualified by the 5-minute floor.

### FastCron
Sources: https://fastcron.com/pricing , https://fastcron.com/ , https://fastcron.com/docs .
- Free: "15 cron jobs", "5 minute interval", "15 seconds timeout", "50 execution logs". (Starter/Pro: 30 s; Business: 15 s.) Signup starts "14-day free trial of the Pro plan", then "downgraded to the free plan".
- Headers: "HTTP headers, add API token, set cookie and user agent". Notifications: email, Slack, Discord, Telegram, webhook on fail/success. Retries, card at signup, monthly quota: not found in docs. Terms of service pages returned 404 at the URLs I tried; commercial terms not found.
- Disqualified by the 5-minute floor.

### EasyCron
Source: https://www.easycron.com/pricing (extracted summary). Free plan: "A 20-minute minimum interval", "A 5-second timeout", "Execution tracking with 10 logs", "200 EPD allowance" (EPD not defined in what I retrieved), "Custom HTTP settings", email/Slack/webhook notifications. Job count, retries, card at signup, commercial terms: not found in docs (FAQ pages list titles only). Signup page says "7 Days Money-Back Guarantee" only. Disqualified by the 20-minute floor.

## Gaps
- Several pages were retrieved through a summarising fetch, not raw HTML; wording marked "as extracted" should be re-read once before being quoted in a submission.
- Not found in docs: card-at-signup for cron-job.org, Cloudflare, QStash, GitHub, FastCron, EasyCron; commercial-use terms for all but cron-job.org (partial); Cloudflare cron jitter; Vercel cron retry behaviour.
- Cheapest end-to-end check for the recommendation: create the cron-job.org job against a preview URL, leave it 30 minutes, and compare request timestamps in the app log to see real jitter.
