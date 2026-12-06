# Watch loop on Vercel Hobby: cron-job.org

Why: on the Hobby plan Vercel Cron runs at most once a day, and a `* * * * *` schedule in `vercel.json` fails the
deploy (Vercel docs, Cron Jobs, "Usage and pricing", seen 2026-12-05; docs/research/free-cron.md). So `vercel.json`
has no cron, and cron-job.org calls the watch route every minute instead (user, 2026-12-05; research
recommendation: docs/research/free-cron.md, "Recommendation").

## Set it up (once, after the first deploy)

1. Set `CRON_SECRET` on the Vercel project (a long random string: `openssl rand -hex 32`). Without it the route
   refuses everyone (src/features/watch/presentation/cron-route.ts). Set `WATCH_INTERVAL_MS=60000` too.
2. Sign up at https://console.cron-job.org (free; cron-job.org FAQ: "entirely free of charge").
3. Create one job:
   - URL: `https://<your-app>/api/cron/watch`
   - Schedule: every minute (cron-job.org FAQ: "up to 60 times an hour").
   - Advanced > Request method: `GET`.
   - Advanced > Headers: `Authorization: Bearer <CRON_SECRET>` (custom headers: cron-job.org homepage, "set a job's
     request method, headers, and body data").
   - Notifications: on failure, by email.
4. Save, then press "Test run": the response is the tick summary (JSON). A `401` means the header or the secret is wrong.
5. Create a second job, the Telegram queue backstop (user, 2026-12-05: its own job, every 5 minutes;
   docs/telegram-durable-bot.md, "Per-chat queue"):
   - URL: `https://<your-app>/api/cron/telegram-queue`, same method and `Authorization` header as above.
   - Schedule: every 5 minutes. It only catches chats that went quiet after a crash (it starts questions no run has
     and tells members of questions lost to a dead run); the next message in a chat does the same anyway.
   - "Test run" answers `{"chats":0,"started":0,"told":0,"failed":0}` when nothing is stuck.

## What to know

- cron-job.org closes the request after 30 seconds (FAQ). The route allows up to 60 s (`maxDuration`), so a slow
  tick still finishes on Vercel; cron-job.org just logs it as a timeout. If ticks get slow, make the route return
  early and work in the background.
- Timing is best effort: "we cannot give a promise or a guarantee on punctuality" (FAQ). The watch computes "since
  the last run" from stored state, so a late or missed tick only delays alerts.
- After about 25 failures in a row cron-job.org may disable the job (FAQ, as extracted in the research note): watch
  the failure emails.
- The secret is sent on every request: rotate `CRON_SECRET` in both places if it leaks.
