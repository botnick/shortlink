import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { and, eq, gt, isNull } from "drizzle-orm";
import type { AppContext, AppEnv, SessionUser } from "../env";
import { createSession, invalidateSession } from "../lib/auth";
import { getDbHandle } from "../db";
import { sendResetEmail } from "../lib/email";
import { createReset } from "../lib/oneTimeLinks";
import { sha256Hex } from "../lib/captcha/crypto";
import { hashPassword, needsRehash, pbkdf2Iterations, verifyPassword } from "../lib/password";
import { clearSessionCookie, setSessionCookie } from "../lib/cookies";
import {
  SETTING_KEYS,
  authRateLimitFrom,
  challengeModeFrom,
  emailDailyLimitFrom,
  emailReadyFrom,
  getAllSettings,
} from "../lib/settings";
import { consumeHumanToken } from "../lib/captcha/service";
import { recordCheckFailure } from "../lib/captcha/escalation";
import type { CaptchaAction } from "@shared/captcha";
import { isEmailBlocked } from "../lib/accountLifecycle";
import { counterBump, counterGet, isRateLimited } from "../lib/ratelimit";
import { getClientNet, getCountry, parseUserAgent } from "../lib/geo";
import type { AppContext as Ctx } from "../env";

/** Device snapshot for the session list on the account page. */
function sessionMeta(c: Ctx) {
  const ua = parseUserAgent(c.req.header("user-agent") ?? null);
  return { ...ua, country: getCountry(c) };
}
import {
  forgotSchema,
  loginSchema,
  newPasswordSchema,
  passkeyLoginSchema,
  registerSchema,
  twoFactorLoginSchema,
} from "../lib/validators";
import { burnTicket, checkCeremony, fromB64u, issueTicket, ticketValid, verifyAssertion } from "../lib/passkeys";
import { useSecondFactor } from "../lib/secondFactor";
import type { UserDTO } from "@shared/types";

export const AUTH_WINDOW_SEC = 15 * 60; // attempts counted per 15-minute window per IP
// Failed-login caps that survive IP rotation (the per-IP limit above can't).
// DO-only counters, keyed by user id (never email), so they add zero KV budget.
const ACCT_FAIL_LIMIT = 30; // total failed logins per account / 15 min
const PAIR_FAIL_LIMIT = 10; // failed logins per (IP + account) / 15 min

/** Shared per-IP throttle for the auth endpoints. */
async function authThrottled(c: AppContext, map: Record<string, unknown>) {
  return isRateLimited(c.env, `auth:${getClientNet(c)}`, authRateLimitFrom(map), AUTH_WINDOW_SEC);
}

interface ChallengeEvidence {
  humanToken?: string;
  website?: string;
}

/**
 * The human check shared by sign-in and sign-up. The heavy lifting (games,
 * proof-of-work, interaction risk) already happened in /api/captcha/*; what
 * arrives here is a one-time verification token, redeemed ATOMICALLY and bound
 * to this exact action + hostname + caller. The protected action never runs on
 * a token that is missing, expired, replayed, or minted for anything else.
 * Always fails generically — the reason is never disclosed.
 */
async function verifyHumanity(
  c: AppContext,
  map: Record<string, unknown>,
  body: ChallengeEvidence,
  action: CaptchaAction,
): Promise<boolean> {
  const ip = getClientNet(c) ?? "";
  const fail = async () => {
    // Feed the adaptive escalator — this IP's next challenge costs double.
    c.executionCtx.waitUntil(recordCheckFailure(c.env, ip).catch(() => {}));
    return false;
  };
  if (body.website) return fail(); // honeypot
  const mode = challengeModeFrom(map);
  if (mode === "disabled") return true;
  // Fail closed: when verification is on, no token (or a service hiccup while
  // checking one) means no account action — auth is a high-stakes path.
  if (!(await consumeHumanToken(c, body.humanToken, action).catch(() => false))) {
    return fail();
  }
  return true;
}

const auth = new Hono<AppEnv>();

function toUserDTO(u: SessionUser): UserDTO {
  return { id: u.id, email: u.email, role: u.role };
}

// The v2 GET /challenge endpoint is gone: the human check now lives at
// /api/captcha/challenge + /api/captcha/verify (worker/routes/captcha.ts).

auth.post("/register", zValidator("json", registerSchema), async (c) => {
  const db = c.var.db;
  const schema = c.var.schema;
  const { users } = schema;
  const map = await getAllSettings(db, schema);
  if (await authThrottled(c, map)) {
    return c.json({ error: "Too many attempts — please try again later" }, 429, {
      "Retry-After": String(AUTH_WINDOW_SEC),
    });
  }
  if (map[SETTING_KEYS.registration] !== true) {
    return c.json({ error: "Registration is currently closed" }, 403);
  }

  const body = c.req.valid("json");
  const { email, password } = body;

  if (!(await verifyHumanity(c, map, body, "register"))) {
    return c.json({ error: "Verification failed — please try again" }, 403);
  }

  const { deletedAccounts } = schema;
  const [existing, tombstone] = await Promise.all([
    db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1),
    db
      .select({ deletedAt: deletedAccounts.deletedAt })
      .from(deletedAccounts)
      .where(eq(deletedAccounts.email, email))
      .limit(1),
  ]);

  // Taken, or inside a closed account's no-register window. One generic
  // message for both — the reason is never disclosed.
  if (
    existing.length > 0 ||
    (tombstone[0] && isEmailBlocked(tombstone[0].deletedAt, map))
  ) {
    await hashPassword(password, c.env.SESSION_SECRET, pbkdf2Iterations(c.env)); // equalize timing
    return c.json({ error: "Unable to register with those details" }, 409);
  }

  const passwordHash = await hashPassword(password, c.env.SESSION_SECRET, pbkdf2Iterations(c.env));
  const inserted = await db
    .insert(users)
    .values({ email, passwordHash })
    .returning({ id: users.id, email: users.email, role: users.role });

  const user = inserted[0];
  const session = await createSession(db, schema, user.id, sessionMeta(c));
  await setSessionCookie(c, session.id, session.expiresAt);
  return c.json({ user: toUserDTO(user) }, 201);
});

auth.post("/login", zValidator("json", loginSchema), async (c) => {
  const db = c.var.db;
  const { users } = c.var.schema;
  const map = await getAllSettings(db, c.var.schema);
  if (await authThrottled(c, map)) {
    return c.json({ error: "Too many attempts — please try again later" }, 429, {
      "Retry-After": String(AUTH_WINDOW_SEC),
    });
  }
  const body = c.req.valid("json");
  const { email, password } = body;

  if (!(await verifyHumanity(c, map, body, "login"))) {
    return c.json({ error: "Verification failed — please try again" }, 403);
  }

  const rows = await db
    .select({
      id: users.id,
      email: users.email,
      role: users.role,
      passwordHash: users.passwordHash,
      deletedAt: users.deletedAt,
      totpEnabled: users.totpEnabled,
    })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  const user = rows[0];
  if (!user) {
    // Burn equivalent time so unknown accounts aren't distinguishable.
    await hashPassword(password, c.env.SESSION_SECRET, pbkdf2Iterations(c.env));
    return c.json({ error: "Invalid email or password" }, 401);
  }

  // Failed-login throttle that survives IP rotation: caps attempts per account
  // and per (IP + account). Checked BEFORE the expensive hash so a grinder can't
  // burn CPU. DO-only (zero KV budget). Keyed by user id, never the email.
  const ip = getClientNet(c) ?? "";
  const acctKey = `authfail:user:${user.id}`;
  const pairKey = `authfail:pair:${ip}:${user.id}`;
  if (
    (await counterGet(c.env, acctKey, true)) >= ACCT_FAIL_LIMIT ||
    (await counterGet(c.env, pairKey, true)) >= PAIR_FAIL_LIMIT
  ) {
    return c.json({ error: "Too many attempts — please try again later" }, 429, {
      "Retry-After": String(AUTH_WINDOW_SEC),
    });
  }

  // A closed (soft-deleted) account can never sign in; verify first so the
  // timing matches a wrong password, and keep the message generic.
  const valid = await verifyPassword(password, user.passwordHash, c.env.SESSION_SECRET);
  if (!valid || user.deletedAt) {
    // Count the failure against both buckets (DO-only).
    await counterBump(c.env, acctKey, AUTH_WINDOW_SEC, true);
    await counterBump(c.env, pairKey, AUTH_WINDOW_SEC, true);
    return c.json({ error: "Invalid email or password" }, 401);
  }

  // Upgrade a legacy / lower-cost hash to the current peppered scheme on a
  // successful login — off the response path, with its own DB handle (the
  // request handle is closed in waitUntil after we respond).
  if (needsRehash(user.passwordHash, pbkdf2Iterations(c.env))) {
    c.executionCtx.waitUntil(
      (async () => {
        const upgraded = await hashPassword(password, c.env.SESSION_SECRET, pbkdf2Iterations(c.env));
        const { db: db2, schema, close } = getDbHandle(c.env);
        try {
          await db2
            .update(schema.users)
            .set({ passwordHash: upgraded })
            .where(eq(schema.users.id, user.id));
        } finally {
          await close();
        }
      })().catch(() => {}),
    );
  }

  if (user.totpEnabled) {
    // The password was right, but no session yet: only a ticket for step two.
    return c.json({
      twoFactor: { ticket: await issueTicket(c.env, `2fa:${user.id}`), userId: user.id },
    });
  }

  const session = await createSession(db, c.var.schema, user.id, sessionMeta(c));
  await setSessionCookie(c, session.id, session.expiresAt);
  return c.json({ user: toUserDTO(user) });
});

const DAY_SEC = 86_400;
const RESET_MAILS_PER_ACCOUNT = 3; // an hour, so nobody's inbox can be flooded

// Ask for a reset link. The answer is the same whether or not the account
// exists, and everything that would differ runs after it is sent.
auth.post("/forgot", zValidator("json", forgotSchema), async (c) => {
  const map = await getAllSettings(c.var.db, c.var.schema);
  if (await authThrottled(c, map)) {
    return c.json({ error: "Too many attempts — please try again later" }, 429, {
      "Retry-After": String(AUTH_WINDOW_SEC),
    });
  }
  if (!emailReadyFrom(map)) return c.json({ error: "Not found" }, 404);
  const body = c.req.valid("json");
  if (!(await verifyHumanity(c, map, body, "reset"))) {
    return c.json({ error: "Verification failed — please try again" }, 403);
  }
  c.executionCtx.waitUntil(
    (async () => {
      const { db, schema, close } = getDbHandle(c.env);
      try {
        const { users } = schema;
        const [user] = await db
          .select({ id: users.id })
          .from(users)
          .where(and(eq(users.email, body.email), isNull(users.deletedAt)))
          .limit(1);
        if (!user) return;
        const mine = `resetmail:${user.id}`;
        const today = "resetmail:day";
        if ((await counterGet(c.env, mine, true)) >= RESET_MAILS_PER_ACCOUNT) return;
        if ((await counterGet(c.env, today, true)) >= emailDailyLimitFrom(map)) return;
        await counterBump(c.env, mine, 3600, true);
        await counterBump(c.env, today, DAY_SEC, true);
        const { url } = await createReset(c.env, db, schema, user.id, 1);
        await sendResetEmail(c.env, map, body.email, url, body.lang);
      } finally {
        await close();
      }
    })().catch((e) => console.error("reset email failed:", (e as Error).name)),
  );
  return c.json({ ok: true });
});

// Use a reset link (mailed, or handed over by an admin). Two-step sign-in stays
// on: a mailbox alone must not be enough to get in.
auth.post("/reset", zValidator("json", newPasswordSchema), async (c) => {
  const { db, schema } = c.var;
  const { passwordResets, sessions, users } = schema;
  if (await authThrottled(c, await getAllSettings(db, schema))) {
    return c.json({ error: "Too many attempts — please try again later" }, 429);
  }
  const { token, password } = c.req.valid("json");
  // Deleting the row is what claims it, so a link can't be used twice at once.
  const [row] = await db
    .delete(passwordResets)
    .where(and(eq(passwordResets.tokenHash, await sha256Hex(token)), gt(passwordResets.expiresAt, new Date())))
    .returning({ userId: passwordResets.userId });
  if (!row) return c.json({ error: "This link has expired or was already used" }, 400);
  const passwordHash = await hashPassword(password, c.env.SESSION_SECRET, pbkdf2Iterations(c.env));
  await db.update(users).set({ passwordHash }).where(eq(users.id, row.userId));
  await Promise.all([
    db.delete(sessions).where(eq(sessions.userId, row.userId)),
    db.delete(passwordResets).where(eq(passwordResets.userId, row.userId)),
  ]);
  return c.json({ ok: true });
});

// Step two: a code from the authenticator app, or one recovery code.
auth.post("/login/2fa", zValidator("json", twoFactorLoginSchema), async (c) => {
  const { db, schema } = c.var;
  const { users } = schema;
  if (await authThrottled(c, await getAllSettings(db, schema))) {
    return c.json({ error: "Too many attempts — please try again later" }, 429);
  }
  const { ticket, userId, code } = c.req.valid("json");
  const expired = () => c.json({ error: "Sign-in timed out — enter your password again" }, 401);
  if (!(await ticketValid(c.env, `2fa:${userId}`, ticket))) return expired();
  // A six-digit code is guessable without a cap; count tries per account so
  // switching networks doesn't help.
  const key = `2fafail:${userId}`;
  if ((await counterGet(c.env, key)) >= PAIR_FAIL_LIMIT) {
    return c.json({ error: "Too many attempts — please try again later" }, 429);
  }
  const [user] = await db
    .select({ id: users.id, email: users.email, role: users.role, deletedAt: users.deletedAt, totpEnabled: users.totpEnabled })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user || user.deletedAt || !user.totpEnabled) return expired();
  if (!(await useSecondFactor(c, userId, code))) {
    await counterBump(c.env, key, AUTH_WINDOW_SEC);
    return c.json({ error: "That code isn’t right" }, 401);
  }
  if (!(await burnTicket(c.env, ticket))) return expired();
  const session = await createSession(db, schema, user.id, sessionMeta(c));
  await setSessionCookie(c, session.id, session.expiresAt);
  return c.json({ user: toUserDTO(user) });
});

// Passkeys. No human check here: only the person's own unlocked device can
// produce the signature.
auth.post("/passkey/options", async (c) => {
  if (await authThrottled(c, await getAllSettings(c.var.db, c.var.schema))) {
    return c.json({ error: "Too many attempts — please try again later" }, 429);
  }
  return c.json({ ticket: await issueTicket(c.env, "passkey-login") });
});

auth.post("/passkey/login", zValidator("json", passkeyLoginSchema), async (c) => {
  const { db, schema } = c.var;
  const { passkeys, users } = schema;
  const input = c.req.valid("json");
  const no = () => c.json({ error: "That passkey didn’t work here" }, 401);
  if (await authThrottled(c, await getAllSettings(db, schema))) {
    return c.json({ error: "Too many attempts — please try again later" }, 429);
  }
  if (!(await ticketValid(c.env, "passkey-login", input.ticket))) return no();
  const [row] = await db
    .select({
      publicKey: passkeys.publicKey, alg: passkeys.alg, counter: passkeys.counter,
      id: users.id, email: users.email, role: users.role, deletedAt: users.deletedAt,
    })
    .from(passkeys)
    .innerJoin(users, eq(passkeys.userId, users.id))
    .where(eq(passkeys.id, input.id))
    .limit(1);
  if (!row || row.deletedAt) return no();
  const authData = fromB64u(input.authData);
  const clientDataJSON = fromB64u(input.clientDataJSON);
  const parsed = await checkCeremony({
    type: "webauthn.get", clientDataJSON, authData, ticket: input.ticket, origin: new URL(c.req.url).origin,
  });
  // User verification is what makes a passkey count as two factors on its own.
  if (!parsed?.userVerified) return no();
  const ok = await verifyAssertion({
    spki: fromB64u(row.publicKey), alg: row.alg, authData, clientDataJSON, signature: fromB64u(input.signature),
  }).catch(() => false);
  if (!ok || !(await burnTicket(c.env, input.ticket))) return no();
  // Hardware keys count up; going backwards means a copy. Synced passkeys stay at 0.
  if (parsed.counter !== 0 && parsed.counter <= row.counter) return no();
  await db
    .update(passkeys)
    .set({ counter: parsed.counter, lastUsedAt: new Date() })
    .where(eq(passkeys.id, input.id));
  const session = await createSession(db, schema, row.id, sessionMeta(c));
  await setSessionCookie(c, session.id, session.expiresAt);
  return c.json({ user: toUserDTO(row) });
});

auth.post("/logout", async (c) => {
  if (c.var.sessionId)
    await invalidateSession(c.var.db, c.var.schema, c.var.sessionId);
  clearSessionCookie(c);
  return c.json({ ok: true });
});

auth.get("/me", (c) => c.json({ user: c.var.user }));

export default auth;
