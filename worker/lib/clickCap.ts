import { eq } from "drizzle-orm";
import type { AppBindings } from "../env";
import type { DB, DbSchema } from "../db";

/**
 * Exact click limits. The redirect path runs on cached links in many places at
 * once, so only a single serialized counter can say who got the last click: one
 * Durable Object per limited link. Links without a limit never come here.
 */
async function call(env: AppBindings, linkId: string, qs: string) {
  const ns = env.RATE_LIMITER;
  const res = await ns.get(ns.idFromName(`cap:${linkId}`)).fetch(`https://rl/cap?${qs}`);
  return (await res.json()) as { allowed?: boolean; needSeed?: boolean; last?: boolean };
}

/** `take` uses up one click, `peek` only asks. `openDb` is used on the first call
 *  for a link (to start from its existing total) and if the counter is down. `last` marks the click that used up the limit. */
export async function clickAllowed(
  env: AppBindings,
  openDb: () => { db: DB; schema: DbSchema; close: () => Promise<void> },
  linkId: string,
  max: number,
  op: "take" | "peek",
): Promise<{ allowed: boolean; last: boolean }> {
  const total = async () => {
    const { db, schema, close } = openDb();
    try {
      const { links } = schema;
      const r = await db.select({ n: links.clickCount }).from(links).where(eq(links.id, linkId)).limit(1);
      return r[0]?.n ?? 0;
    } finally {
      await close();
    }
  };
  try {
    let r = await call(env, linkId, `op=${op}&max=${max}`);
    if (r.needSeed) r = await call(env, linkId, `op=${op}&max=${max}&seed=${await total()}`);
    return { allowed: r.allowed === true, last: r.last === true };
  } catch {
    return { allowed: (await total()) < max, last: false };
  }
}

/** Forget the count, so a newly set limit starts from the link's real total. */
export async function resetClickCap(env: AppBindings, linkId: string): Promise<void> {
  await call(env, linkId, "op=reset").catch(() => {});
}
