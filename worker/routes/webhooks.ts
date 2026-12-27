import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { and, count, desc, eq } from "drizzle-orm";
import type { AppContext, AppEnv } from "../env";
import type { WebhookDTO } from "@shared/types";
import { randomHex } from "../lib/encoding";
import { isRateLimited } from "../lib/ratelimit";
import { encryptSecret } from "../lib/secret";
import { getAllSettings, maxWebhooksPerUserFrom, webhooksEnabledFrom } from "../lib/settings";
import { webhookCreateSchema, webhookUpdateSchema } from "../lib/validators";
import { deliver, forgetWebhooks, newWebhookSecret } from "../lib/webhooks";
import { requireAuth } from "../middleware/auth";

/** Webhook endpoints. Dashboard-only, like API keys: a leaked key must not be able
 *  to start streaming someone's link activity elsewhere. */
const route = new Hono<AppEnv>();
route.use("*", requireAuth);
route.use("*", async (c, next) => {
  if (!c.var.sessionId) return c.json({ error: "Manage webhooks from the dashboard" }, 403);
  await next();
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function owned(c: AppContext) {
  const id = c.req.param("id") ?? "";
  if (!UUID_RE.test(id)) return null;
  const { webhooks } = c.var.schema;
  const rows = await c.var.db
    .select()
    .from(webhooks)
    .where(and(eq(webhooks.id, id), eq(webhooks.userId, c.var.user!.id)))
    .limit(1);
  return rows[0] ?? null;
}
type Row = NonNullable<Awaited<ReturnType<typeof owned>>>;

const toDTO = (w: Row): WebhookDTO => ({
  id: w.id,
  url: w.url,
  events: w.events,
  isActive: w.isActive,
  failCount: w.failCount,
  lastStatus: w.lastStatus,
  createdAt: w.createdAt.toISOString(),
});

route.get("/", async (c) => {
  const { webhooks } = c.var.schema;
  const [rows, settings] = await Promise.all([
    c.var.db.select().from(webhooks).where(eq(webhooks.userId, c.var.user!.id)).orderBy(desc(webhooks.createdAt)),
    getAllSettings(c.var.db, c.var.schema),
  ]);
  return c.json({ webhooks: rows.map(toDTO), enabled: webhooksEnabledFrom(settings) });
});

// Returns the signing secret exactly once.
route.post("/", zValidator("json", webhookCreateSchema), async (c) => {
  const { webhooks } = c.var.schema;
  const userId = c.var.user!.id;
  const cap = maxWebhooksPerUserFrom(await getAllSettings(c.var.db, c.var.schema));
  const [{ n }] = await c.var.db.select({ n: count() }).from(webhooks).where(eq(webhooks.userId, userId));
  if (Number(n) >= cap) return c.json({ error: `You’ve reached the webhook limit (${cap})` }, 409);
  const secret = newWebhookSecret();
  const [row] = await c.var.db
    .insert(webhooks)
    .values({ userId, ...c.req.valid("json"), secret: await encryptSecret(secret, c.env.SESSION_SECRET) })
    .returning();
  forgetWebhooks(userId);
  return c.json({ webhook: toDTO(row), secret }, 201);
});

route.patch("/:id", zValidator("json", webhookUpdateSchema), async (c) => {
  const hook = await owned(c);
  if (!hook) return c.json({ error: "Not found" }, 404);
  const input = c.req.valid("json");
  const { webhooks } = c.var.schema;
  const [row] = await c.var.db
    .update(webhooks)
    // Turning it back on starts with a clean slate.
    .set({ ...input, ...(input.isActive || input.url ? { failCount: 0, lastStatus: null } : {}) })
    .where(eq(webhooks.id, hook.id))
    .returning();
  forgetWebhooks(hook.userId);
  return c.json({ webhook: toDTO(row) });
});

route.post("/:id/test", async (c) => {
  const hook = await owned(c);
  if (!hook) return c.json({ error: "Not found" }, 404);
  if (await isRateLimited(c.env, `hooktest:${c.var.user!.id}`, 10, 600)) {
    return c.json({ error: "Too many tests — wait a few minutes" }, 429);
  }
  const payload = JSON.stringify({ type: "webhook.test", timestamp: new Date().toISOString(), data: {} });
  const status = await deliver(hook, `msg_${randomHex(12)}`, payload, c.env.SESSION_SECRET);
  return c.json({ status, ok: status >= 200 && status < 300 });
});

route.delete("/:id", async (c) => {
  const hook = await owned(c);
  if (!hook) return c.json({ error: "Not found" }, 404);
  const { webhooks } = c.var.schema;
  await c.var.db.delete(webhooks).where(eq(webhooks.id, hook.id));
  forgetWebhooks(hook.userId);
  return c.json({ ok: true });
});

export default route;
