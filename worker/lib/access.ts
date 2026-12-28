/**
 * Who may touch what in a shared project. Links in a project always belong to
 * its owner, whoever made them: the owner's domains, quota, webhooks and account
 * closure keep working, and removing a member never takes links away.
 */
import { and, eq, isNull } from "drizzle-orm";
import type { AppContext } from "../env";
import type { DB, DbSchema } from "../db";
import type { LinkRow } from "../db/schema";
import type { ProjectRole } from "@shared/types";
import { ensureDefaultProject } from "./projects";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface ProjectAccess {
  projectId: string;
  ownerId: string;
  role: ProjectRole;
}

/** The caller's role in a project, or null when they have none. */
export async function projectAccess(
  db: DB,
  schema: DbSchema,
  projectId: string | null | undefined,
  userId: string,
): Promise<ProjectAccess | null> {
  if (!projectId || !UUID_RE.test(projectId)) return null;
  const { projects, projectMembers, users } = schema;
  const [row] = await db
    .select({ ownerId: projects.userId, role: projectMembers.role })
    .from(projects)
    .innerJoin(users, and(eq(users.id, projects.userId), isNull(users.deletedAt)))
    .leftJoin(
      projectMembers,
      and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, userId)),
    )
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!row) return null;
  const role = row.ownerId === userId ? "owner" : row.role;
  return role ? { projectId, ownerId: row.ownerId, role } : null;
}

export const canEdit = (role: ProjectRole | undefined) => role === "owner" || role === "editor";

/** Where a new link goes: the requested project, or the caller's default one.
 *  "forbidden" = they can see that project but not add to it. */
export async function resolveWorkspace(
  c: AppContext,
  requested: string | undefined,
): Promise<ProjectAccess | "forbidden"> {
  const { db, schema } = c.var;
  const user = c.var.user!;
  const access = await projectAccess(db, schema, requested, user.id);
  if (access) return canEdit(access.role) ? access : "forbidden";
  return {
    projectId: await ensureDefaultProject(db, schema, user.id, user.email),
    ownerId: user.id,
    role: "owner",
  };
}

/** The link in the URL if the caller may see it, with their role. A stranger
 *  gets null, the same as for a link that doesn't exist. */
export async function linkAccess(
  c: AppContext,
): Promise<{ link: LinkRow; role: ProjectRole } | null> {
  const id = c.req.param("id");
  if (!id || !UUID_RE.test(id)) return null;
  const { links } = c.var.schema;
  const [link] = await c.var.db.select().from(links).where(eq(links.id, id)).limit(1);
  if (!link) return null;
  const me = c.var.user!.id;
  if (link.userId === me) return { link, role: "owner" };
  const access = await projectAccess(c.var.db, c.var.schema, link.projectId, me);
  // The owner check guards against a link left behind in someone else's project.
  return access && access.ownerId === link.userId ? { link, role: access.role } : null;
}
