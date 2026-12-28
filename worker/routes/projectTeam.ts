/** Sharing a project: invitations, members and roles. Signed-in people only — an
 *  API key must not be able to let someone else in. */
import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { and, count, eq, gt } from "drizzle-orm";
import type { AppContext, AppEnv } from "../env";
import { projectAccess } from "../lib/access";
import { sha256Hex } from "../lib/captcha/crypto";
import { INVITE_DAYS, newToken, tokenUrl } from "../lib/oneTimeLinks";
import { getAllSettings, maxProjectMembersFrom } from "../lib/settings";
import { inviteTokenSchema, memberRoleSchema } from "../lib/validators";
import type { ProjectTeamDTO } from "@shared/types";

const route = new Hono<AppEnv>();

route.use("*", async (c, next) => {
  if (!c.var.sessionId) return c.json({ error: "Manage sharing from the dashboard" }, 403);
  await next();
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const limitFor = async (c: AppContext) =>
  maxProjectMembersFrom(await getAllSettings(c.var.db, c.var.schema));

async function owned(c: AppContext): Promise<string | null> {
  const a = await projectAccess(c.var.db, c.var.schema, c.req.param("id"), c.var.user!.id);
  return a?.role === "owner" ? a.projectId : null;
}

async function findInvite(c: AppContext, token: string) {
  const { projectInvites, projects, users } = c.var.schema;
  const [row] = await c.var.db
    .select({
      id: projectInvites.id,
      role: projectInvites.role,
      projectId: projects.id,
      projectName: projects.name,
      ownerId: projects.userId,
      ownerEmail: users.email,
    })
    .from(projectInvites)
    .innerJoin(projects, eq(projects.id, projectInvites.projectId))
    .innerJoin(users, eq(users.id, projects.userId))
    .where(and(eq(projectInvites.tokenHash, await sha256Hex(token)), gt(projectInvites.expiresAt, new Date())))
    .limit(1);
  return row ?? null;
}
const GONE = "This invitation has expired or was already used";

// What an invitation is for, so the person can decide.
route.post("/invite", zValidator("json", inviteTokenSchema), async (c) => {
  const inv = await findInvite(c, c.req.valid("json").token);
  if (!inv) return c.json({ error: GONE }, 404);
  return c.json({ projectName: inv.projectName, ownerEmail: inv.ownerEmail, role: inv.role });
});

route.post("/join", zValidator("json", inviteTokenSchema), async (c) => {
  const { db, schema } = c.var;
  const { projectInvites, projectMembers } = schema;
  const me = c.var.user!.id;
  const inv = await findInvite(c, c.req.valid("json").token);
  if (!inv) return c.json({ error: GONE }, 404);
  // Opening your own invitation shouldn't use it up.
  if (inv.ownerId === me) return c.json({ projectId: inv.projectId });
  const [{ n }] = await db.select({ n: count() }).from(projectMembers).where(eq(projectMembers.projectId, inv.projectId));
  if (Number(n) >= (await limitFor(c))) return c.json({ error: "This project is full" }, 409);
  // Whoever deletes the row gets in; a second click on the same link doesn't.
  const taken = await db.delete(projectInvites).where(eq(projectInvites.id, inv.id)).returning({ id: projectInvites.id });
  if (!taken[0]) return c.json({ error: GONE }, 404);
  await db
    .insert(projectMembers)
    .values({ projectId: inv.projectId, userId: me, role: inv.role })
    .onConflictDoUpdate({ target: [projectMembers.projectId, projectMembers.userId], set: { role: inv.role } });
  return c.json({ projectId: inv.projectId });
});

route.get("/:id/team", async (c) => {
  const projectId = await owned(c);
  if (!projectId) return c.json({ error: "Not found" }, 404);
  const { projectInvites, projectMembers, users } = c.var.schema;
  const [members, invites, limit] = await Promise.all([
    c.var.db
      .select({ userId: users.id, email: users.email, role: projectMembers.role })
      .from(projectMembers)
      .innerJoin(users, eq(users.id, projectMembers.userId))
      .where(eq(projectMembers.projectId, projectId))
      .orderBy(users.email),
    c.var.db
      .select({ id: projectInvites.id, role: projectInvites.role, expiresAt: projectInvites.expiresAt })
      .from(projectInvites)
      .where(and(eq(projectInvites.projectId, projectId), gt(projectInvites.expiresAt, new Date())))
      .orderBy(projectInvites.expiresAt),
    limitFor(c),
  ]);
  return c.json({
    members,
    invites: invites.map((i) => ({ ...i, expiresAt: i.expiresAt.toISOString() })),
    limit,
  } satisfies ProjectTeamDTO);
});

route.post("/:id/invites", zValidator("json", memberRoleSchema), async (c) => {
  const projectId = await owned(c);
  if (!projectId) return c.json({ error: "Not found" }, 404);
  const { db, schema } = c.var;
  const { projectInvites, projectMembers } = schema;
  const [[m], [i], limit] = await Promise.all([
    db.select({ n: count() }).from(projectMembers).where(eq(projectMembers.projectId, projectId)),
    db
      .select({ n: count() })
      .from(projectInvites)
      .where(and(eq(projectInvites.projectId, projectId), gt(projectInvites.expiresAt, new Date()))),
    limitFor(c),
  ]);
  if (Number(m.n) + Number(i.n) >= limit) {
    return c.json({ error: `A project can be shared with up to ${limit} people` }, 409);
  }
  const { token, tokenHash } = await newToken();
  await db.insert(projectInvites).values({
    projectId,
    role: c.req.valid("json").role,
    tokenHash,
    expiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
  });
  return c.json({ url: await tokenUrl(c.env, "join", token) }, 201);
});

route.delete("/:id/invites/:inviteId", async (c) => {
  const projectId = await owned(c);
  const inviteId = c.req.param("inviteId");
  if (!projectId || !UUID_RE.test(inviteId)) return c.json({ error: "Not found" }, 404);
  const { projectInvites } = c.var.schema;
  await c.var.db
    .delete(projectInvites)
    .where(and(eq(projectInvites.id, inviteId), eq(projectInvites.projectId, projectId)));
  return c.json({ ok: true });
});

route.patch("/:id/members/:userId", zValidator("json", memberRoleSchema), async (c) => {
  const projectId = await owned(c);
  const userId = c.req.param("userId");
  if (!projectId || !UUID_RE.test(userId)) return c.json({ error: "Not found" }, 404);
  const { projectMembers } = c.var.schema;
  await c.var.db
    .update(projectMembers)
    .set({ role: c.req.valid("json").role })
    .where(and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId)));
  return c.json({ ok: true });
});

// The owner removes someone, or a member leaves.
route.delete("/:id/members/:userId", async (c) => {
  const userId = c.req.param("userId");
  const a = await projectAccess(c.var.db, c.var.schema, c.req.param("id"), c.var.user!.id);
  if (!a || !UUID_RE.test(userId) || (a.role !== "owner" && userId !== c.var.user!.id)) {
    return c.json({ error: "Not found" }, 404);
  }
  const { projectMembers } = c.var.schema;
  await c.var.db
    .delete(projectMembers)
    .where(and(eq(projectMembers.projectId, a.projectId), eq(projectMembers.userId, userId)));
  return c.json({ ok: true });
});

export default route;
