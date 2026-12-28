import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { and, desc, eq } from "drizzle-orm";
import type { AppContext, AppEnv } from "../env";
import type { SecurityDTO } from "@shared/types";
import { getClientNet } from "../lib/geo";
import { burnTicket, checkCeremony, fromB64u, issueTicket, keyUsable, ticketValid } from "../lib/passkeys";
import { verifyPassword } from "../lib/password";
import { counterBump, counterGet, isRateLimited } from "../lib/ratelimit";
import { recoveryHash, useSecondFactor } from "../lib/secondFactor";
import { encryptSecret } from "../lib/secret";
import { authRateLimitFrom, getAllSettings } from "../lib/settings";
import { newRecoveryCodes, newTotpSecret } from "../lib/totp";
import { passkeyCreateSchema, passwordOnlySchema, totpCodeSchema } from "../lib/validators";
import { requireAuth } from "../middleware/auth";

/** Two-step sign-in and passkeys. Session-only, and every change that weakens or
 *  extends access asks for the password again. */
const route = new Hono<AppEnv>();
route.use("*", requireAuth);
route.use("*", async (c, next) => {
  if (!c.var.sessionId) return c.json({ error: "Manage your account from the dashboard" }, 403);
  await next();
});

const MAX_PASSKEYS = 10;

/** null when the password is right, else the response to send. */
async function denyPassword(c: AppContext, password: string): Promise<Response | null> {
  const limit = authRateLimitFrom(await getAllSettings(c.var.db, c.var.schema));
  if (await isRateLimited(c.env, `account:${getClientNet(c)}`, limit, 15 * 60)) {
    return c.json({ error: "Too many attempts — please try again later" }, 429);
  }
  const { users } = c.var.schema;
  const [u] = await c.var.db
    .select({ hash: users.passwordHash })
    .from(users)
    .where(eq(users.id, c.var.user!.id))
    .limit(1);
  const ok = u && (await verifyPassword(password, u.hash, c.env.SESSION_SECRET));
  return ok ? null : c.json({ error: "Password is incorrect" }, 403);
}

route.get("/", async (c) => {
  const { users, passkeys } = c.var.schema;
  const id = c.var.user!.id;
  const [[u], keys] = await Promise.all([
    c.var.db.select({ on: users.totpEnabled, codes: users.recoveryCodes }).from(users).where(eq(users.id, id)).limit(1),
    c.var.db.select().from(passkeys).where(eq(passkeys.userId, id)).orderBy(desc(passkeys.createdAt)),
  ]);
  return c.json({
    totpEnabled: u?.on ?? false,
    recoveryCodesLeft: u?.codes?.length ?? 0,
    passkeys: keys.map((k) => ({
      id: k.id,
      name: k.name,
      lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
      createdAt: k.createdAt.toISOString(),
    })),
  } satisfies SecurityDTO);
});

// Start: make a secret. It does nothing until a first code proves the app has it.
route.post("/totp", zValidator("json", passwordOnlySchema), async (c) => {
  const denied = await denyPassword(c, c.req.valid("json").password);
  if (denied) return denied;
  const { users } = c.var.schema;
  const secret = newTotpSecret();
  const set = await c.var.db
    .update(users)
    .set({ totpSecret: await encryptSecret(secret, c.env.SESSION_SECRET), totpLastStep: 0 })
    .where(and(eq(users.id, c.var.user!.id), eq(users.totpEnabled, false)))
    .returning({ id: users.id });
  if (!set[0]) return c.json({ error: "Two-step sign-in is already on" }, 409);
  return c.json({ secret });
});

route.post("/totp/confirm", zValidator("json", totpCodeSchema), async (c) => {
  const { users } = c.var.schema;
  const id = c.var.user!.id;
  const key = `2fafail:${id}`;
  if ((await counterGet(c.env, key)) >= 10) {
    return c.json({ error: "Too many attempts — please try again later" }, 429);
  }
  if (!(await useSecondFactor(c, id, c.req.valid("json").code))) {
    await counterBump(c.env, key, 15 * 60);
    return c.json({ error: "That code isn’t right — check your phone’s clock and try the next one" }, 400);
  }
  const codes = newRecoveryCodes();
  const set = await c.var.db
    .update(users)
    .set({
      totpEnabled: true,
      recoveryCodes: await Promise.all(codes.map((x) => recoveryHash(c.env.SESSION_SECRET, id, x))),
    })
    .where(and(eq(users.id, id), eq(users.totpEnabled, false)))
    .returning({ id: users.id });
  if (!set[0]) return c.json({ error: "Two-step sign-in is already on" }, 409);
  return c.json({ recoveryCodes: codes });
});

route.delete("/totp", zValidator("json", passwordOnlySchema), async (c) => {
  const denied = await denyPassword(c, c.req.valid("json").password);
  if (denied) return denied;
  const { users } = c.var.schema;
  await c.var.db
    .update(users)
    .set({ totpSecret: null, totpEnabled: false, totpLastStep: 0, recoveryCodes: null })
    .where(eq(users.id, c.var.user!.id));
  return c.json({ ok: true });
});

route.post("/passkeys/options", zValidator("json", passwordOnlySchema), async (c) => {
  const denied = await denyPassword(c, c.req.valid("json").password);
  if (denied) return denied;
  const { passkeys } = c.var.schema;
  const id = c.var.user!.id;
  const mine = await c.var.db.select({ id: passkeys.id }).from(passkeys).where(eq(passkeys.userId, id));
  if (mine.length >= MAX_PASSKEYS) return c.json({ error: `You can keep up to ${MAX_PASSKEYS} passkeys` }, 409);
  return c.json({ ticket: await issueTicket(c.env, `passkey-add:${id}`), userId: id, exclude: mine.map((k) => k.id) });
});

route.post("/passkeys", zValidator("json", passkeyCreateSchema), async (c) => {
  const { passkeys } = c.var.schema;
  const input = c.req.valid("json");
  const userId = c.var.user!.id;
  const no = () => c.json({ error: "Couldn’t add that passkey — please try again" }, 400);
  if (!(await ticketValid(c.env, `passkey-add:${userId}`, input.ticket))) return no();
  const parsed = await checkCeremony({
    type: "webauthn.create",
    clientDataJSON: fromB64u(input.clientDataJSON),
    authData: fromB64u(input.authData),
    ticket: input.ticket,
    origin: new URL(c.req.url).origin,
  });
  if (!parsed?.credentialId || !parsed.userVerified) return no();
  if (!(await keyUsable(fromB64u(input.publicKey), input.alg))) return no();
  if (!(await burnTicket(c.env, input.ticket))) return no();
  const [row] = await c.var.db
    .insert(passkeys)
    .values({ id: parsed.credentialId, userId, name: input.name, publicKey: input.publicKey, alg: input.alg, counter: parsed.counter })
    .onConflictDoNothing()
    .returning({ id: passkeys.id });
  return row ? c.json({ ok: true }, 201) : no();
});

route.delete("/passkeys/:id", async (c) => {
  const { passkeys } = c.var.schema;
  const gone = await c.var.db
    .delete(passkeys)
    .where(and(eq(passkeys.id, c.req.param("id")), eq(passkeys.userId, c.var.user!.id)))
    .returning({ id: passkeys.id });
  return gone[0] ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404);
});

export default route;
