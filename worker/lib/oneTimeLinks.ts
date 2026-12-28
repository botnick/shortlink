/** Links that work once: password resets and project invitations. The database
 *  only ever holds the token's hash, so a leaked copy opens nothing. */
import { lt } from "drizzle-orm";
import type { AppBindings } from "../env";
import { getDbHandle, type DB, type DbSchema } from "../db";
import { sha256Hex } from "./captcha/crypto";
import { randomHex } from "./encoding";
import { shortOrigin } from "./appconfig";

export const INVITE_DAYS = 7;
const HOUR_MS = 3_600_000;

export async function newToken(): Promise<{ token: string; tokenHash: string }> {
  const token = randomHex(32);
  return { token, tokenHash: await sha256Hex(token) };
}

/** The token sits after "#", so it never reaches a server log or a Referer. */
export async function tokenUrl(env: AppBindings, path: "reset" | "join", token: string) {
  return `${(await shortOrigin(env)).replace(/\/+$/, "")}/${path}#${token}`;
}

export async function createReset(
  env: AppBindings,
  db: DB,
  schema: DbSchema,
  userId: string,
  hours: number,
): Promise<{ url: string; expiresAt: Date }> {
  const { token, tokenHash } = await newToken();
  const expiresAt = new Date(Date.now() + hours * HOUR_MS);
  await db.insert(schema.passwordResets).values({ tokenHash, userId, expiresAt });
  return { url: await tokenUrl(env, "reset", token), expiresAt };
}

/** Daily cron. */
export async function purgeOneTimeLinks(env: AppBindings): Promise<void> {
  const { db, schema, close } = getDbHandle(env);
  try {
    const now = new Date();
    await db.delete(schema.passwordResets).where(lt(schema.passwordResets.expiresAt, now));
    await db.delete(schema.projectInvites).where(lt(schema.projectInvites.expiresAt, now));
  } finally {
    await close();
  }
}
