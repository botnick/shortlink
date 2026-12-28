/**
 * Outgoing webhooks, signed the Standard Webhooks way (webhook-id,
 * webhook-timestamp, webhook-signature: v1,<base64 HMAC-SHA256>), so receivers
 * can use an off-the-shelf library to check them. A Discord webhook URL gets a
 * message Discord can show instead of the raw event.
 *
 * Only failed deliveries touch the database: they wait there for the hourly cron.
 */
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm";
import type { AppBindings } from "../env";
import { getDbHandle, type DB, type DbSchema } from "../db";
import type { WebhookEvent } from "@shared/types";
import { bytesToBase64, randomHex } from "./encoding";
import { decryptSecret } from "./secret";
import { getCachedSettings, webhooksEnabledFrom } from "./settings";
import { publicFetchUrl } from "./social";

const TIMEOUT_MS = 5_000;
/** Hours to wait after each failed try; when they run out the event is dropped. */
const RETRY_HOURS = [1, 2, 4, 8, 16, 24];
/** Consecutive failed deliveries before an endpoint is switched off. */
const DISABLE_AFTER = 20;
const RETRIES_PER_RUN = 15;

export const newWebhookSecret = () =>
  `whsec_${bytesToBase64(crypto.getRandomValues(new Uint8Array(32)))}`;

const isDiscord = (u: URL) =>
  /^(?:(?:ptb|canary)\.)?discord(?:app)?\.com$/.test(u.hostname) && u.pathname.startsWith("/api/webhooks/");

export async function signWebhook(
  secret: string,
  id: string,
  timestamp: number,
  body: string,
): Promise<string> {
  const raw = Uint8Array.from(atob(secret.replace(/^whsec_/, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${timestamp}.${body}`));
  return `v1,${bytesToBase64(new Uint8Array(sig))}`;
}

const DISCORD_TITLE: Record<WebhookEvent, string> = {
  "link.created": "Link created",
  "link.updated": "Link updated",
  "link.deleted": "Link deleted",
  "link.clicked": "Link clicked",
  "link.limit_reached": "Click limit reached",
  "link.dead": "Destination not responding",
  "link.recovered": "Destination is back",
  "summary.weekly": "Your week in clicks",
  "webhook.test": "Test from your link shortener",
};

function discordBody(payload: string): string {
  const { type, data } = JSON.parse(payload) as { type: WebhookEvent; data: Record<string, unknown> };
  if (type === "summary.weekly") {
    const { clicks, previousClicks: before, topLinks } = data as {
      clicks: number;
      previousClicks: number;
      topLinks: { shortUrl: string; clicks: number }[];
    };
    const change = before ? ` (${clicks >= before ? "+" : ""}${Math.round(((clicks - before) / before) * 100)}% on the week before)` : "";
    const lines = topLinks.map((l, i) => `${i + 1}. <${l.shortUrl}> · ${l.clicks}`);
    return JSON.stringify({
      content: [`**${DISCORD_TITLE[type]}**`, `${clicks} clicks${change}`, ...lines].join("\n").slice(0, 1900),
      allowed_mentions: { parse: [] },
    });
  }
  const extra = [data.country, data.device, data.source === "qr" ? "QR scan" : null, data.status && `HTTP ${data.status}`]
    .filter(Boolean)
    .join(" · ");
  const text = [`**${DISCORD_TITLE[type]}**`, data.shortUrl, extra].filter(Boolean).join("\n");
  // Destinations are user text: never let one ping a whole server.
  return JSON.stringify({ content: text.slice(0, 1900), allowed_mentions: { parse: [] } });
}

/** One attempt. Returns the HTTP status, or 0 when nothing answered. */
export async function deliver(
  hook: { url: string; secret: string },
  id: string,
  payload: string,
  sessionSecret: string,
): Promise<number> {
  const url = publicFetchUrl(hook.url);
  if (!url || url.protocol !== "https:") return 0;
  const body = isDiscord(url) ? discordBody(payload) : payload;
  const ts = Math.floor(Date.now() / 1000);
  try {
    const res = await fetch(url.toString(), {
      method: "POST",
      redirect: "manual", // a redirect could point the signed event anywhere
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        "content-type": "application/json",
        "user-agent": "Shortlink-Webhooks/1",
        "webhook-id": id,
        "webhook-timestamp": String(ts),
        "webhook-signature": await signWebhook(await decryptSecret(hook.secret, sessionSecret), id, ts, body),
      },
      body,
    });
    await res.body?.cancel();
    return res.status;
  } catch {
    return 0;
  }
}

const delivered = (status: number) => status >= 200 && status < 300;

/** Record the outcome on the endpoint. Success writes only when it changes
 *  something, so a busy healthy endpoint costs no database writes. */
async function settle(
  db: DB,
  schema: DbSchema,
  hook: { id: string; failCount: number },
  status: number,
): Promise<void> {
  const { webhooks } = schema;
  if (delivered(status)) {
    if (hook.failCount > 0) {
      await db.update(webhooks).set({ failCount: 0, lastStatus: status }).where(eq(webhooks.id, hook.id));
    }
    return;
  }
  await db
    .update(webhooks)
    .set({
      failCount: sql`${webhooks.failCount} + 1`,
      lastStatus: status,
      // 410 Gone: the receiver asked us to stop.
      ...(status === 410 || hook.failCount + 1 >= DISABLE_AFTER ? { isActive: false } : {}),
    })
    .where(eq(webhooks.id, hook.id));
}

// Clicks ask "does this owner have a webhook?" every time; remember the answer
// briefly so that isn't a database read per click.
type Hook = { id: string; url: string; secret: string; events: string[]; failCount: number };
const memo = new Map<string, { hooks: Hook[]; until: number }>();
const MEMO_MS = 60_000;
export const forgetWebhooks = (userId: string) => void memo.delete(userId);

async function hooksOf(db: DB, schema: DbSchema, userId: string): Promise<Hook[]> {
  const hit = memo.get(userId);
  if (hit && hit.until > Date.now()) return hit.hooks;
  const { webhooks } = schema;
  const hooks = await db
    .select({ id: webhooks.id, url: webhooks.url, secret: webhooks.secret, events: webhooks.events, failCount: webhooks.failCount })
    .from(webhooks)
    .where(and(eq(webhooks.userId, userId), eq(webhooks.isActive, true)));
  if (memo.size > 1000) memo.clear();
  memo.set(userId, { hooks, until: Date.now() + MEMO_MS });
  return hooks;
}

/** Send an event to every endpoint of `userId` that listens for it. Never throws:
 *  callers run it in waitUntil, after the visitor or API caller has an answer. */
export async function emit(
  env: AppBindings,
  userId: string,
  type: WebhookEvent,
  data: Record<string, unknown>,
): Promise<void> {
  const { db, schema, close } = getDbHandle(env);
  try {
    const hooks = (await hooksOf(db, schema, userId)).filter((h) => h.events.includes(type));
    if (hooks.length === 0 || !webhooksEnabledFrom(await getCachedSettings(db, schema))) return;
    const payload = JSON.stringify({ type, timestamp: new Date().toISOString(), data });
    await Promise.all(
      hooks.map(async (h) => {
        const id = `msg_${randomHex(12)}`;
        const status = await deliver(h, id, payload, env.SESSION_SECRET);
        await settle(db, schema, h, status);
        if (delivered(status) || status === 410) return;
        // Clicks can arrive by the thousand; replaying them hours later to an
        // endpoint that was down would bury it. Everything else is retried.
        if (type === "link.clicked") return;
        await db.insert(schema.webhookDeliveries).values({
          id,
          webhookId: h.id,
          payload,
          attempts: 1,
          nextAt: new Date(Date.now() + RETRY_HOURS[0] * 3_600_000),
        });
      }),
    );
  } catch (err) {
    console.error("webhook emit failed:", err);
  } finally {
    await close().catch(() => {});
  }
}

/** Cron: try again what failed earlier. */
export async function retryWebhooks(env: AppBindings): Promise<void> {
  const { db, schema, close } = getDbHandle(env);
  try {
    if (!webhooksEnabledFrom(await getCachedSettings(db, schema))) return;
    const { webhooks, webhookDeliveries: d } = schema;
    const due = await db
      .select({ id: d.id, payload: d.payload, attempts: d.attempts, hookId: webhooks.id, url: webhooks.url, secret: webhooks.secret, failCount: webhooks.failCount, isActive: webhooks.isActive })
      .from(d)
      .innerJoin(webhooks, eq(d.webhookId, webhooks.id))
      .where(lte(d.nextAt, new Date()))
      .orderBy(asc(d.nextAt))
      .limit(RETRIES_PER_RUN);
    const done: string[] = [];
    await Promise.all(
      due.map(async (r) => {
        if (!r.isActive) return void done.push(r.id);
        const status = await deliver(r, r.id, r.payload, env.SESSION_SECRET);
        await settle(db, schema, { id: r.hookId, failCount: r.failCount }, status);
        const wait = RETRY_HOURS[r.attempts];
        if (delivered(status) || status === 410 || wait === undefined) return void done.push(r.id);
        await db
          .update(d)
          .set({ attempts: r.attempts + 1, nextAt: new Date(Date.now() + wait * 3_600_000) })
          .where(eq(d.id, r.id));
      }),
    );
    if (done.length) await db.delete(d).where(inArray(d.id, done));
  } finally {
    await close().catch(() => {});
  }
}
