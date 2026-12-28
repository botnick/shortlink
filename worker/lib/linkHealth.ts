/**
 * Dead-link check: an hourly cron asks a few destinations whether they still
 * answer. Off until an admin turns it on.
 *
 * It would rather miss a dead page than cry wolf. Many sites refuse robots, so
 * 401/403/405/429 and the like say nothing; a link is marked dead only after two
 * runs in a row get "not found", "gone", a server error or no answer at all.
 */
import { and, asc, eq, isNull, lt, or, sql } from "drizzle-orm";
import { getDbHandle } from "../db";
import type { AppBindings } from "../env";
import { shortOrigin } from "./appconfig";
import { buildShortUrl } from "./domainScope";
import { getAllSettings, linkHealthEnabledFrom } from "./settings";
import { publicFetchUrl } from "./social";
import { emit } from "./webhooks";

// The free plan allows 50 outgoing requests per run, shared with webhook retries.
const LINKS_PER_RUN = 15;
const TIMEOUT_MS = 8_000;
const HOUR = 3_600_000;
const FAILS_TO_MARK = 2;

/** true = answers, false = looks dead, null = can't tell. */
export function readStatus(status: number): boolean | null {
  if (status === 404 || status === 410 || status === 0) return false;
  if (status >= 500) return false;
  if (status >= 200 && status < 400) return true;
  return null;
}

async function ask(url: string, method: "HEAD" | "GET"): Promise<number> {
  try {
    const res = await fetch(url, {
      method,
      redirect: "manual", // a redirect is an answer; following it costs requests
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "user-agent": "Mozilla/5.0 (compatible; ShortlinkHealth/1)", accept: "text/html,*/*" },
    });
    await res.body?.cancel();
    return res.status;
  } catch {
    return 0;
  }
}

async function probe(raw: string): Promise<{ status: number; alive: boolean | null }> {
  const url = publicFetchUrl(raw);
  if (!url) return { status: 0, alive: null };
  let status = await ask(url.toString(), "HEAD");
  // Plenty of servers mishandle HEAD, so bad news needs a real GET to confirm it.
  if (readStatus(status) !== true) status = await ask(url.toString(), "GET");
  return { status, alive: readStatus(status) };
}

export async function checkLinkHealth(env: AppBindings): Promise<void> {
  const { db, schema, close } = getDbHandle(env);
  try {
    if (!linkHealthEnabledFrom(await getAllSettings(db, schema))) return;
    const { links, domains } = schema;
    const now = Date.now();
    const rows = await db
      .select({
        id: links.id, slug: links.slug, userId: links.userId, destination: links.destination,
        fails: links.healthFails, dead: links.isDead, host: domains.hostname,
      })
      .from(links)
      .leftJoin(domains, eq(links.domainId, domains.id))
      .where(
        and(
          eq(links.isActive, true),
          isNull(links.page),
          or(isNull(links.expiresAt), sql`${links.expiresAt} > ${sql.param(new Date(now), links.expiresAt)}`),
          or(
            isNull(links.healthCheckedAt),
            lt(links.healthCheckedAt, new Date(now - 24 * HOUR)),
            // A first failure is looked at again soon instead of a day later.
            and(eq(links.isDead, false), sql`${links.healthFails} > 0`, lt(links.healthCheckedAt, new Date(now - HOUR / 2))),
          ),
        ),
      )
      .orderBy(sql`${links.healthCheckedAt} is not null`, asc(links.healthCheckedAt))
      .limit(LINKS_PER_RUN);
    if (rows.length === 0) return;
    const origin = await shortOrigin(env);

    await Promise.all(
      rows.map(async (l) => {
        const { status, alive } = await probe(l.destination);
        const fails = alive === false ? l.fails + 1 : 0;
        const dead = alive === null ? l.dead : fails >= FAILS_TO_MARK || (l.dead && alive === false);
        await db
          .update(links)
          .set({ healthCheckedAt: new Date(), healthStatus: status, healthFails: fails, isDead: dead })
          // Someone may have changed the destination while we were asking.
          .where(and(eq(links.id, l.id), eq(links.destination, l.destination)));
        if (dead !== l.dead) {
          await emit(env, l.userId, dead ? "link.dead" : "link.recovered", {
            linkId: l.id,
            shortUrl: buildShortUrl(origin, l.host, l.slug),
            destination: l.destination,
            status: status || null,
          });
        }
      }),
    );
  } finally {
    await close().catch(() => {});
  }
}
