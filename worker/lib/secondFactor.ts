import { and, eq, lt } from "drizzle-orm";
import type { AppContext } from "../env";
import { bytesToHex } from "./encoding";
import { decryptSecret } from "./secret";
import { matchTotp, normalizeRecovery } from "./totp";

/** Keyed hash: a leaked database alone can't be used to guess the 40-bit codes. */
export async function recoveryHash(secret: string, userId: string, code: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(`recovery:${userId}:${normalizeRecovery(code)}`));
  return bytesToHex(new Uint8Array(sig));
}

/** Check an authenticator code or a recovery code and use it up. */
export async function useSecondFactor(c: AppContext, userId: string, code: string): Promise<boolean> {
  const { db, schema } = c.var;
  const { users } = schema;
  const [u] = await db
    .select({ secret: users.totpSecret, lastStep: users.totpLastStep, codes: users.recoveryCodes })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!u?.secret) return false;

  if (/^\d{6}$/.test(code)) {
    const step = await matchTotp(await decryptSecret(u.secret, c.env.SESSION_SECRET), code, u.lastStep);
    if (step === null) return false;
    // The guard makes two requests racing with one code leave a single winner.
    const won = await db
      .update(users)
      .set({ totpLastStep: step })
      .where(and(eq(users.id, userId), lt(users.totpLastStep, step)))
      .returning({ id: users.id });
    return won.length === 1;
  }

  const hash = await recoveryHash(c.env.SESSION_SECRET, userId, code);
  if (!u.codes?.includes(hash)) return false;
  await db
    .update(users)
    .set({ recoveryCodes: u.codes.filter((h) => h !== hash) })
    .where(eq(users.id, userId));
  return true;
}
