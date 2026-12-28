import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { and, asc, count, eq } from "drizzle-orm";
import type { AppEnv } from "../env";
import { requireAuth } from "../middleware/auth";
import { utmTemplateSchema } from "../lib/validators";
import type { UtmTemplateDTO } from "@shared/types";

/** Saved UTM parameter sets, private to the person who made them. */
const route = new Hono<AppEnv>();
route.use("*", requireAuth);

const MAX_TEMPLATES = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

route.get("/", async (c) => {
  const { utmTemplates: t } = c.var.schema;
  const rows = await c.var.db
    .select({ id: t.id, name: t.name, params: t.params })
    .from(t)
    .where(eq(t.userId, c.var.user!.id))
    .orderBy(asc(t.createdAt));
  return c.json({ templates: rows satisfies UtmTemplateDTO[] });
});

route.post("/", zValidator("json", utmTemplateSchema), async (c) => {
  const { utmTemplates: t } = c.var.schema;
  const userId = c.var.user!.id;
  const [{ n }] = await c.var.db.select({ n: count() }).from(t).where(eq(t.userId, userId));
  if (Number(n) >= MAX_TEMPLATES) return c.json({ error: "You’ve reached the template limit" }, 409);
  const [row] = await c.var.db
    .insert(t)
    .values({ userId, ...c.req.valid("json") })
    .returning({ id: t.id, name: t.name, params: t.params });
  return c.json({ template: row satisfies UtmTemplateDTO }, 201);
});

route.delete("/:id", async (c) => {
  const id = c.req.param("id");
  if (!UUID_RE.test(id)) return c.json({ error: "Not found" }, 404);
  const { utmTemplates: t } = c.var.schema;
  const gone = await c.var.db
    .delete(t)
    .where(and(eq(t.id, id), eq(t.userId, c.var.user!.id)))
    .returning({ id: t.id });
  return gone.length ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404);
});

export default route;
