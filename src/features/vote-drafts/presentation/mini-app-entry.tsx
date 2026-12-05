import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";

import { votePathOf } from "../application/server-votes";
import { MiniAppStartParam } from "./mini-app-start-param";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Where the Telegram Mini App opens (register <APP_BASE_URL>/vote in
 * BotFather): the Vote button's t.me/<bot>/<app>?startapp=<draftId> arrives
 * here with only the draft id, as the tgWebAppStartParam query (or, failing
 * that, Telegram.WebApp's start_param, read in the browser), and goes on to
 * that draft's vote page.
 */
export async function MiniAppEntry({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const query = await searchParams;
  const raw = query.tgWebAppStartParam ?? query.startapp;
  const draftId = Array.isArray(raw) ? raw[0] : raw;
  if (!draftId) return <MiniAppStartParam />;
  if (!UUID.test(draftId)) notFound();
  await connection();
  const path = await votePathOf(draftId).catch(() => null);
  if (!path) notFound();
  redirect(path);
}
