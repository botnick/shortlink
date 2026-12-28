/**
 * Monday's click summary, sent as a webhook event (Discord or your own server).
 * Runs in the hourly cron: each hour of Monday from 01:00 UTC takes the next
 * batch of accounts, so a big install spreads the work instead of hitting the
 * free plan's 50 outgoing requests per run.
 */
import { and, asc, desc, eq, gte, lt, sql, type SQL } from "drizzle-orm";
import type { AppBindings } from "../env";
import { getDbHandle, type DB, type DbSchema } from "../db";
import { buildShortUrl } from "./domainScope";
import { shortOrigin } from "./appconfig";
import { clickLoggingModeFrom, getAllSettings, webhooksEnabledFrom } from "./settings";
import { emit } from "./webhooks";

const PER_RUN = 10;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** Human clicks per link for one owner between two moments, busiest first. */
async function clicksByLink(db: DB, schema: DbSchema, rollup: boolean, userId: string, from: Date, to: Date) {
  const { clicks, clickRollups: r, links } = schema;
  const total = rollup ? sql<number>`sum(${r.count})` : sql<number>`count(*)`;
  const cols = { slug: links.slug, domainId: links.domainId, clicks: total };
  const q = rollup
    ? db.select(cols).from(links).innerJoin(r, eq(r.linkId, links.id)).where(
        and(
          eq(links.userId, userId),
          gte(r.bucket, Math.floor(from.getTime() / HOUR_MS)),
          lt(r.bucket, Math.floor(to.getTime() / HOUR_MS)),
          eq(r.isBot, false),
          sql`${r.source} <> 'tap'`,
        ) as SQL,
      )
    : db.select(cols).from(links).innerJoin(clicks, eq(clicks.linkId, links.id)).where(
        and(
          eq(links.userId, userId),
          gte(clicks.createdAt, from),
          lt(clicks.createdAt, to),
          sql`${clicks.isBot} is not true`,
          sql`coalesce(${clicks.source}, '') <> 'tap'`,
        ) as SQL,
      );
  const rows = await q.groupBy(links.id, links.slug, links.domainId).orderBy(desc(total));
  return rows.map((x) => ({ ...x, clicks: Number(x.clicks) }));
}

export async function weeklySummary(env: AppBindings, now: Date): Promise<void> {
  if (now.getUTCDay() !== 1 || now.getUTCHours() < 1) return;
  const { db, schema, dialect, close } = getDbHandle(env);
  try {
    const settings = await getAllSettings(db, schema);
    if (!webhooksEnabledFrom(settings)) return;
    const { webhooks, domains } = schema;
    const wants = dialect === "sqlite" ? sql`${webhooks.events}` : sql`${webhooks.events}::text`;
    const owners = await db
      .selectDistinct({ userId: webhooks.userId })
      .from(webhooks)
      .where(and(eq(webhooks.isActive, true), sql`${wants} like '%"summary.weekly"%'`))
      .orderBy(asc(webhooks.userId))
      .limit(PER_RUN)
      .offset((now.getUTCHours() - 1) * PER_RUN);
    if (owners.length === 0) return;
    const rollup = dialect === "sqlite" && clickLoggingModeFrom(settings) === "rollup";
    const base = await shortOrigin(env);
    // Whole days, so every hour of Monday reports the same week.
    const end = new Date(Math.floor(now.getTime() / DAY_MS) * DAY_MS);
    const start = new Date(end.getTime() - 7 * DAY_MS);
    const before = new Date(start.getTime() - 7 * DAY_MS);
    for (const { userId } of owners) {
      const [week, previous, hosts] = await Promise.all([
        clicksByLink(db, schema, rollup, userId, start, end),
        clicksByLink(db, schema, rollup, userId, before, start),
        db.select({ id: domains.id, hostname: domains.hostname }).from(domains).where(eq(domains.userId, userId)),
      ]);
      const sum = (rows: { clicks: number }[]) => rows.reduce((n, x) => n + x.clicks, 0);
      const host = new Map(hosts.map((h) => [h.id, h.hostname] as const));
      await emit(env, userId, "summary.weekly", {
        from: start.toISOString(),
        to: end.toISOString(),
        clicks: sum(week),
        previousClicks: sum(previous),
        linksClicked: week.length,
        topLinks: week.slice(0, 5).map((x) => ({
          shortUrl: buildShortUrl(base, x.domainId ? host.get(x.domainId) ?? null : null, x.slug),
          clicks: x.clicks,
        })),
      });
    }
  } catch (err) {
    console.error("weekly summary failed:", err);
  } finally {
    await close().catch(() => {});
  }
}
