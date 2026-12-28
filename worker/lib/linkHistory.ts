/** Who changed what on a link. One row per save; the daily cron prunes old ones. */
import { lt } from "drizzle-orm";
import type { AppBindings } from "../env";
import { getDbHandle, type DB, type DbSchema } from "../db";
import type { LinkRow } from "../db/schema";
import type { LinkEventDTO } from "@shared/types";
import { getAllSettings, historyDaysFrom } from "./settings";

/** Columns that aren't a person's edit, or repeat one that is. */
const IGNORED = new Set(["updatedAt", "clickCount", "healthCheckedAt", "healthStatus", "healthFails", "isDead"]);
/** Never store what these hold; the name is enough. */
const LABEL: Record<string, string> = {
  passwordHash: "password",
  previewMode: "socialCard",
  ogTitle: "socialCard",
  ogDescription: "socialCard",
  ogImage: "socialCard",
  slug: "address",
  domainId: "address",
};

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** The settings a save really changed, under the names the UI knows. */
export function changedFields(before: LinkRow, patch: Record<string, unknown>): string[] {
  const out = new Set<string>();
  for (const [k, v] of Object.entries(patch)) {
    if (IGNORED.has(k) || same(before[k as keyof LinkRow], v)) continue;
    // A link page keeps its title in the card columns too; list it once.
    if (patch.page && LABEL[k] === "socialCard" && k !== "ogImage") continue;
    out.add(LABEL[k] ?? k);
  }
  return [...out];
}

export async function recordUpdate(
  db: DB,
  schema: DbSchema,
  userId: string,
  before: LinkRow,
  patch: Record<string, unknown>,
): Promise<void> {
  const fields = changedFields(before, patch);
  if (fields.length === 0) return;
  let action: LinkEventDTO["action"] = "updated";
  if (fields.length === 1 && fields[0] === "isActive") action = patch.isActive ? "activated" : "paused";
  if (fields.length === 1 && fields[0] === "archivedAt") action = patch.archivedAt ? "archived" : "restored";
  const moved = fields.includes("destination");
  await db.insert(schema.linkEvents).values({
    linkId: before.id,
    userId,
    action,
    fields,
    fromUrl: moved ? before.destination : null,
    toUrl: moved ? String(patch.destination) : null,
  });
}

export async function purgeLinkHistory(env: AppBindings): Promise<void> {
  const { db, schema, close } = getDbHandle(env);
  try {
    const days = historyDaysFrom(await getAllSettings(db, schema));
    if (days <= 0) return;
    await db.delete(schema.linkEvents).where(lt(schema.linkEvents.createdAt, new Date(Date.now() - days * 86_400_000)));
  } finally {
    await close();
  }
}
