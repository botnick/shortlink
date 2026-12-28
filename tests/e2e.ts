/**
 * End-to-end test against a REAL Postgres via Hono's app.fetch(), mocking only
 * the Cloudflare KV + ASSETS bindings. Run: DBURL=... npx tsx tests/e2e.ts
 * Cleans up all rows at the end so the DB is left migrated-but-empty.
 */
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import app from "../worker/index";
import { signWebhook } from "../worker/lib/webhooks";
import { totpAt } from "../worker/lib/totp";
import * as schema from "../worker/db/schema";

const DB_URL = process.env.DBURL!;
const BASE = "https://localhost"; // exercise the production code paths (CSP, __Host- cookie)

// --- mock bindings ----------------------------------------------------------
const kvStore = new Map<string, string>();
const LINKS_KV = {
  async get(key: string, type?: string) {
    const v = kvStore.get(key);
    if (v === undefined) return null;
    return type === "json" ? JSON.parse(v) : v;
  },
  async put(key: string, value: string) {
    kvStore.set(key, value);
  },
  async delete(key: string) {
    kvStore.delete(key);
  },
};
const ASSETS = {
  async fetch() {
    return new Response("<!doctype html><div id=root></div>", {
      headers: { "content-type": "text/html" },
    });
  },
};
const r2 = new Map<string, unknown>();
const LOGO_BUCKET = {
  async get(k: string) { return r2.get(k) ?? null; },
  async put(k: string, v: unknown) { r2.set(k, v); },
  async delete(k: string) { r2.delete(k); },
};
// Workers-only global used to inject SEO tags; the API assertions don't need it.
(globalThis as Record<string, unknown>).HTMLRewriter ??= class {
  on() { return this; }
  transform(r: Response) { return r; }
};
const env = {
  LOGO_BUCKET,
  HYPERDRIVE: { connectionString: DB_URL },
  LINKS_KV,
  ASSETS,
  APP_URL: "https://localhost",
  SESSION_SECRET: "test-session-secret-0123456789abcdef",
  SETUP_TOKEN: "correct-setup-token-0123456789",
};

// --- assert harness ---------------------------------------------------------
let pass = 0;
let fail = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) {
    pass++;
    console.log(`  ✓ ${name}`);
  } else {
    fail++;
    console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : "");
  }
}

// --- request helper ---------------------------------------------------------
interface Jar {
  cookie: string | null;
}
function setCookieFrom(res: Response, jar: Jar) {
  const all =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : res.headers.get("set-cookie")
        ? [res.headers.get("set-cookie") as string]
        : [];
  if (!all.length) return;
  const pair = all[0].split(";")[0];
  const value = pair.split("=").slice(1).join("=");
  jar.cookie = value && value !== "" ? pair : null;
}

async function req(
  method: string,
  path: string,
  opts: {
    body?: unknown;
    jar?: Jar;
    headers?: Record<string, string>;
  } = {},
) {
  const tasks: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => {
      tasks.push(Promise.resolve(p).catch(() => {}));
    },
    passThroughOnException: () => {},
  };
  const headers: Record<string, string> = {
    origin: BASE,
    ...opts.headers,
  };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.jar?.cookie) headers["cookie"] = opts.jar.cookie;

  const request = new Request(`${BASE}${path}`, {
    method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    redirect: "manual",
  });

  const res = await app.fetch(request, env as never, ctx as never);
  await Promise.allSettled(tasks); // flush waitUntil (click logging, KV writes, db close)
  if (opts.jar) setCookieFrom(res, opts.jar);

  const ct = res.headers.get("content-type") ?? "";
  const json = ct.includes("application/json") ? await res.clone().json() : null;
  return { res, json, status: res.status };
}

// --- run --------------------------------------------------------------------
const admin: Jar = { cookie: null };
const user2: Jar = { cookie: null };
let adminId = "";
let user2UserId = "";

/**
 * Refuse to run against a database that already holds data. This suite (and
 * its cleanup) DELETES EVERY ROW — pointing it at a dev/prod DB destroys the
 * install. Set E2E_FORCE=1 only for a DB you are happy to wipe.
 */
async function assertEmptyDb() {
  if (process.env.E2E_FORCE === "1") return;
  const sql = postgres(DB_URL, { max: 1, prepare: false, fetch_types: false });
  try {
    const [{ n }] = await sql.unsafe(
      `select (select count(*) from settings) + (select count(*) from users) as n`,
    );
    if (Number(n) > 0) {
      console.error(
        "ABORT: this database is not empty (settings/users exist). " +
          "tests/e2e.ts deletes ALL rows when it finishes. " +
          "Point DBURL at a disposable test database, or set E2E_FORCE=1 to wipe this one.",
      );
      process.exit(2);
    }
  } finally {
    await sql.end();
  }
}

async function main() {
  await assertEmptyDb();
  console.log("\n[1] Health + initial config");
  {
    const h = await req("GET", "/api/health");
    check("GET /api/health -> 200 {ok}", h.status === 200 && h.json?.ok === true, h.json);

    const c = await req("GET", "/api/config");
    check("config.needsSetup true on fresh DB", c.json?.needsSetup === true, c.json);
  }

  console.log("\n[2] Security headers (prod / https)");
  {
    const r = await req("GET", "/");
    const csp = r.res.headers.get("content-security-policy");
    const hsts = r.res.headers.get("strict-transport-security");
    check("CSP header present", !!csp && csp.includes("default-src 'self'"), csp);
    check("HSTS header present", !!hsts && hsts.includes("max-age"), hsts);
    check("X-Content-Type-Options nosniff", r.res.headers.get("x-content-type-options") === "nosniff");
    check("X-Frame-Options DENY", r.res.headers.get("x-frame-options") === "DENY");
  }

  console.log("\n[3] Setup installer");
  {
    const bad = await req("POST", "/api/setup", {
      body: { token: "wrong", appName: "X", email: "a@b.com", password: "password123", registrationEnabled: false },
    });
    check("setup wrong token -> 403", bad.status === 403, bad.json);

    const csrfless = await req("POST", "/api/setup", {
      body: { token: "correct-setup-token-0123456789", appName: "X", email: "a@b.com", password: "password123", registrationEnabled: false },
      headers: { origin: "https://evil.example" },
    });
    check("setup bad Origin (CSRF) -> 403", csrfless.status === 403, csrfless.status);

    const ok = await req("POST", "/api/setup", {
      jar: admin,
      body: {
        token: "correct-setup-token-0123456789",
        appName: "Test App",
        email: "admin@example.test",
        password: "adminpassword123",
        registrationEnabled: false,
      },
    });
    check("setup -> 201 + admin user", ok.status === 201 && ok.json?.user?.role === "admin", ok.json);
    check("setup set session cookie", admin.cookie !== null);
    adminId = ok.json?.user?.id;

    const again = await req("POST", "/api/setup", {
      body: {
        token: "correct-setup-token-0123456789",
        appName: "Hax",
        email: "hax@example.test",
        password: "password123",
        registrationEnabled: true,
      },
    });
    check("second setup -> 409 (locked)", again.status === 409, again.json);

    const c = await req("GET", "/api/config");
    check("config.needsSetup false after setup", c.json?.needsSetup === false, c.json);
    check("config.appName persisted", c.json?.appName === "Test App", c.json);

    // Turn the human check OFF for the rest of this suite — these tests cover
    // links/auth/admin, not the interactive CAPTCHA (which has its own suite,
    // tests/captcha.ts). With it on (the default), every login/register here
    // would 403 before reaching the logic under test.
    const offHc = await req("PATCH", "/api/admin/settings", {
      jar: admin,
      body: { challengeMode: "disabled" },
    });
    check("disable human check for suite", offHc.json?.challengeMode === "disabled", offHc.json);
  }

  console.log("\n[4] Auth");
  {
    const me = await req("GET", "/api/auth/me", { jar: admin });
    check("me -> admin", me.json?.user?.email === "admin@example.test", me.json);

    const anon = await req("GET", "/api/auth/me");
    check("me (no cookie) -> null", anon.json?.user === null, anon.json);

    const badLogin = await req("POST", "/api/auth/login", {
      body: { email: "admin@example.test", password: "wrongpass" },
    });
    check("login wrong password -> 401", badLogin.status === 401, badLogin.json);

    const unknown = await req("POST", "/api/auth/login", {
      body: { email: "nobody@example.test", password: "whatever123" },
    });
    check("login unknown user -> 401 (generic)", unknown.status === 401, unknown.json);

    const noauth = await req("GET", "/api/links");
    check("GET /api/links without auth -> 401", noauth.status === 401, noauth.status);
  }

  console.log("\n[5] Links CRUD + validation");
  let linkId = "";
  let slug = "";
  {
    const created = await req("POST", "/api/links", {
      jar: admin,
      body: { destination: "https://example.com/landing-page", title: "Landing" },
    });
    check("create link -> 201", created.status === 201 && !!created.json?.link?.slug, created.json);
    linkId = created.json?.link?.id;
    slug = created.json?.link?.slug;

    const custom = await req("POST", "/api/links", {
      jar: admin,
      body: { destination: "https://example.com/custom", slug: "my-alias" },
    });
    check("create custom alias -> 201", custom.status === 201 && custom.json?.link?.slug === "my-alias", custom.json);

    const dup = await req("POST", "/api/links", {
      jar: admin,
      body: { destination: "https://example.com/dup", slug: "my-alias" },
    });
    check("duplicate alias -> 409", dup.status === 409, dup.json);

    const reserved = await req("POST", "/api/links", {
      jar: admin,
      body: { destination: "https://example.com/x", slug: "admin" },
    });
    check("reserved alias -> 400", reserved.status === 400, reserved.json);

    const badUrl = await req("POST", "/api/links", {
      jar: admin,
      body: { destination: "javascript:alert(1)" },
    });
    check("javascript: destination -> 400 (blocked)", badUrl.status === 400, badUrl.json);

    const list = await req("GET", "/api/links", { jar: admin });
    check("list links -> includes created", Array.isArray(list.json?.links) && list.json.links.length >= 2, list.json?.links?.length);
  }

  console.log("\n[6] Redirect hot path + click logging");
  {
    const r1 = await req("GET", `/${slug}`, {
      headers: {
        "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605 Safari/604",
        "cf-connecting-ip": "203.0.113.10",
        referer: "https://twitter.com/",
      },
    });
    check("redirect (KV miss) -> 302", r1.status === 302, r1.status);
    check("redirect Location correct", r1.res.headers.get("location") === "https://example.com/landing-page", r1.res.headers.get("location"));
    check("KV warmed after miss", kvStore.has(`link:_:${slug}`));

    const r2 = await req("GET", `/${slug}`, {
      headers: {
        "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537",
        "cf-connecting-ip": "203.0.113.20",
      },
    });
    check("redirect (KV hit) -> 302", r2.status === 302, r2.status);

    const r3 = await req("GET", `/${slug}`, {
      headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/120", "cf-connecting-ip": "203.0.113.20" },
    });
    check("third redirect -> 302", r3.status === 302);

    const missing = await req("GET", "/no-such-slug");
    check("unknown slug -> 404 (branded page)", missing.status === 404, missing.status);
  }

  console.log("\n[7] Stats");
  {
    const stats = await req("GET", `/api/links/${linkId}/stats?range=all`, { jar: admin });
    check("stats total clicks = 3", stats.json?.totalClicks === 3, stats.json?.totalClicks);
    check("stats unique visitors = 2", stats.json?.uniqueVisitors === 2, stats.json?.uniqueVisitors);
    check("stats timeseries present", Array.isArray(stats.json?.timeseries) && stats.json.timeseries.length >= 1, stats.json?.timeseries);
    const devices: { name: string }[] = stats.json?.devices ?? [];
    check("stats devices include mobile + desktop", devices.some((d) => d.name === "mobile") && devices.some((d) => d.name === "desktop"), devices);
    const browsers: { name: string }[] = stats.json?.browsers ?? [];
    check("stats browsers include Chrome", browsers.some((b) => b.name === "Chrome"), browsers);
    const refs: { name: string }[] = stats.json?.referrers ?? [];
    check("stats referrers include twitter", refs.some((r) => r.name.includes("twitter")), refs);
  }

  console.log("\n[8] Update / deactivate / delete");
  {
    const upd = await req("PATCH", `/api/links/${linkId}`, {
      jar: admin,
      body: { destination: "https://example.com/updated", isActive: false },
    });
    check("patch link -> 200", upd.status === 200 && upd.json?.link?.destination === "https://example.com/updated", upd.json);

    const inactive = await req("GET", `/${slug}`);
    check("deactivated link -> 410", inactive.status === 410, inactive.status);

    const del = await req("DELETE", `/api/links/${linkId}`, { jar: admin });
    check("delete link -> 200", del.status === 200, del.json);

    const gone = await req("GET", `/${slug}`);
    check("deleted link -> 404", gone.status === 404, gone.status);
  }

  console.log("\n[9] Admin + registration + IDOR");
  {
    const s = await req("GET", "/api/admin/settings", { jar: admin });
    check("admin settings readable", s.json?.registrationEnabled === false, s.json);

    const open = await req("PATCH", "/api/admin/settings", { jar: admin, body: { registrationEnabled: true } });
    check("admin opens registration", open.json?.registrationEnabled === true, open.json);

    const reg = await req("POST", "/api/auth/register", {
      jar: user2,
      body: { email: "user2@example.test", password: "user2password" },
    });
    check("register user2 (now open) -> 201", reg.status === 201, reg.json);
    user2UserId = reg.json?.user?.id;

    // user2 makes a link
    const u2link = await req("POST", "/api/links", { jar: user2, body: { destination: "https://example.com/u2" } });
    const u2id = u2link.json?.link?.id;
    check("user2 creates link -> 201", u2link.status === 201, u2link.json);

    // admin (different owner) viewing user2 link stats: admin IS allowed (owner-or-admin)
    const adminViewsU2 = await req("GET", `/api/links/${u2id}/stats?range=all`, { jar: admin });
    check("admin can view any link stats", adminViewsU2.status === 200, adminViewsU2.status);

    // user2 viewing a non-owned (admin's deleted) link -> 404; and admin endpoints -> 403
    const u2Admin = await req("GET", "/api/admin/settings", { jar: user2 });
    check("user2 hitting /admin -> 403", u2Admin.status === 403, u2Admin.status);

    // IDOR: user2 tries to read someone else's link by random id -> 404
    const idor = await req("GET", `/api/links/00000000-0000-0000-0000-000000000000/stats`, { jar: user2 });
    check("IDOR random id -> 404", idor.status === 404, idor.status);

    // --- team management + primary protection ---
    const teamList = await req("GET", "/api/admin/users", { jar: admin });
    check(
      "setup admin is primary",
      teamList.json?.users?.find((u: { id: string; isPrimary: boolean }) => u.id === adminId)?.isPrimary === true,
    );
    const promote = await req("PATCH", `/api/admin/users/${user2UserId}`, {
      jar: admin,
      body: { role: "admin" },
    });
    check("promote user2 to admin -> 200", promote.status === 200, promote.json);
    const demotePrimary = await req("PATCH", `/api/admin/users/${adminId}`, {
      jar: admin,
      body: { role: "user" },
    });
    check("can't demote primary admin -> 403", demotePrimary.status === 403, demotePrimary.json);
    const delPrimary = await req("DELETE", `/api/admin/users/${adminId}`, { jar: admin });
    check("can't delete primary admin -> 400/403", delPrimary.status === 400 || delPrimary.status === 403, delPrimary.status);
    const demote = await req("PATCH", `/api/admin/users/${user2UserId}`, {
      jar: admin,
      body: { role: "user" },
    });
    check("demote user2 -> 200", demote.status === 200, demote.json);
    const delU2 = await req("DELETE", `/api/admin/users/${user2UserId}`, { jar: admin });
    check("delete user2 -> 200", delU2.status === 200, delU2.json);

    await newFeatures(admin);

    const logout = await req("POST", "/api/auth/logout", { jar: admin });
    check("logout -> 200", logout.status === 200, logout.status);
    const afterLogout = await req("GET", "/api/auth/me", { jar: admin });
    check("after logout me -> null", afterLogout.json?.user === null, afterLogout.json);
  }
}

/** Webhooks, dead-link check and two-step sign-in. Outgoing requests to the
 *  *.test hosts are answered here; the database connection is untouched. */
async function newFeatures(admin: Jar) {
  const sent: { url: string; headers: Headers; body: string }[] = [];
  const answers: Record<string, number> = { "hook.test": 200, "gone.test": 404, "shy.test": 403, "fine.test": 200, "discord.com": 204 };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const r = new Request(input, init);
    sent.push({ url: r.url, headers: r.headers, body: r.method === "POST" ? await r.text() : "" });
    return new Response(null, { status: answers[new URL(r.url).hostname] ?? 500 });
  }) as typeof fetch;
  const run = async (hour = 5, day = 1) => {
    const tasks: Promise<unknown>[] = [];
    await app.scheduled(
      { scheduledTime: Date.UTC(2026, 0, day, hour), cron: "" } as never,
      env as never,
      { waitUntil: (p: Promise<unknown>) => tasks.push(p) } as never,
    );
    await Promise.all(tasks);
  };
  const events = (type: string) => sent.filter((x) => x.body.includes(`"type":"${type}"`));
  const sql = postgres(DB_URL, { max: 1, prepare: false });
  try {
    await req("PATCH", "/api/admin/settings", { jar: admin, body: { authRateLimit: 0 } });
    console.log("\n[new] Webhooks");
    check("private address refused", (await req("POST", "/api/webhooks", { jar: admin, body: { url: "https://127.0.0.1/x", events: ["link.created"] } })).status === 400);
    check("plain http refused", (await req("POST", "/api/webhooks", { jar: admin, body: { url: "http://hook.test/x", events: ["link.created"] } })).status === 400);
    const all = ["link.created", "link.updated", "link.deleted", "link.clicked", "link.dead", "link.recovered"];
    const hook = await req("POST", "/api/webhooks", { jar: admin, body: { url: "https://hook.test/in", events: all } });
    check("created, secret shown", hook.status === 201 && hook.json.secret.startsWith("whsec_"), hook.json);
    const list = await req("GET", "/api/webhooks", { jar: admin });
    check("secret never listed", !JSON.stringify(list.json).includes("whsec_") && !JSON.stringify(list.json).includes("enc1:"));
    const made = await req("POST", "/api/links", { jar: admin, body: { destination: "https://gone.test/page", slug: "gone-page" } });
    const got = events("link.created")[0];
    check("link.created delivered", got?.url === "https://hook.test/in");
    if (got) {
      const id = got.headers.get("webhook-id")!, ts = got.headers.get("webhook-timestamp")!;
      const want = await signWebhook(hook.json.secret, id, Number(ts), got.body);
      check("signature verifies with the shown secret", got.headers.get("webhook-signature") === want);
    }
    await req("GET", "/gone-page?qr=1", { headers: { "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1" } });
    check("scan reported as a click with source qr", events("link.clicked")[0]?.body.includes('"source":"qr"'));
    await req("GET", "/gone-page", { headers: { "user-agent": "curl/8.0 some automated client" } });
    check("bot visit not reported", events("link.clicked").length === 1);
    await req("POST", "/api/webhooks", { jar: admin, body: { url: "https://discord.com/api/webhooks/1/abc", events: ["link.updated"] } });
    await req("PATCH", `/api/links/${made.json.link.id}`, { jar: admin, body: { tags: ["@everyone"] } });
    const dc = sent.find((x) => x.url.includes("discord.com"));
    check("Discord gets a message that can't ping", !!dc && JSON.parse(dc.body).content.includes("Link updated") && JSON.parse(dc.body).allowed_mentions.parse.length === 0, dc?.body);

    answers["hook.test"] = 500;
    await req("PATCH", `/api/links/${made.json.link.id}`, { jar: admin, body: { tags: [] } });
    const [{ n: queued }] = await sql`select count(*)::int n from webhook_deliveries`;
    check("failed delivery queued", queued === 1, queued);
    await sql`update webhook_deliveries set next_at = now()`;
    answers["hook.test"] = 200;
    await run();
    const [{ n: left }] = await sql`select count(*)::int n from webhook_deliveries`;
    check("retried by cron, then cleared", left === 0, left);

    console.log("\n[new] Dead-link check");
    await req("POST", "/api/links", { jar: admin, body: { destination: "https://shy.test/", slug: "shy-page" } });
    await req("POST", "/api/links", { jar: admin, body: { destination: "https://fine.test/", slug: "fine-page" } });
    sent.length = 0;
    await run();
    check("off by default", !sent.some((x) => x.url.includes("gone.test")));
    await req("PATCH", "/api/admin/settings", { jar: admin, body: { linkHealthEnabled: true } });
    const health = async (id: string) => (await req("GET", `/api/links/${id}`, { jar: admin })).json.link.health;
    await run();
    check("one failure isn't enough", (await health(made.json.link.id))?.dead === false);
    await sql`update links set health_checked_at = now() - interval '40 minutes' where health_fails > 0`;
    await run();
    const h = await health(made.json.link.id);
    check("second failure marks it dead", h?.dead === true && h.status === 404, h);
    check("link.dead sent once", events("link.dead").filter((x) => x.body.includes("gone-page")).length === 1);
    const [shy] = await sql`select is_dead from links where slug = 'shy-page'`;
    check("a site that blocks robots isn't called dead", shy.is_dead === false);
    answers["gone.test"] = 200;
    await sql`update links set health_checked_at = now() - interval '25 hours' where slug = 'gone-page'`;
    await run();
    check("recovery noticed", (await health(made.json.link.id))?.dead === false && events("link.recovered").length === 1);

    console.log("\n[new] Weekly summary");
    await req("POST", "/api/webhooks", { jar: admin, body: { url: "https://discord.com/api/webhooks/2/abc", events: ["summary.weekly"] } });
    // 5 January 2026 is a Monday: put last week's clicks in and out of its window.
    const [{ id: weekId }] = await sql`select id from links where slug = 'fine-page'`;
    for (const [at, n] of [["2025-12-31", 3], ["2025-12-24", 2], ["2026-01-05T00:30:00Z", 1]] as const) {
      await sql`insert into clicks (link_id, created_at, is_bot) select ${weekId}, ${at}::timestamptz, false from generate_series(1, ${n})`;
    }
    const weekly = () => sent.filter((x) => x.body.includes("Your week in clicks"));
    await run(1, 6);
    check("nothing on a Tuesday", weekly().length === 0);
    await run(1, 5);
    check("Monday: last week, and the change on the week before", weekly().length === 1 && weekly()[0].body.includes("3 clicks (+50% on the week before)") && weekly()[0].body.includes("/fine-page> · 3"), weekly()[0]?.body);
    await run(2, 5);
    check("once per account", weekly().length === 1);

    console.log("\n[new] Two-step sign-in");
    const S = "/api/account/security";
    check("RFC 6238 test vector", (await totpAt("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ", 1)) === "287082");
    check("wrong password refused", (await req("POST", `${S}/totp`, { jar: admin, body: { password: "nope" } })).status === 403);
    const begin = await req("POST", `${S}/totp`, { jar: admin, body: { password: "adminpassword123" } });
    const step = () => Math.floor(Date.now() / 30_000);
    const used = step();
    check("wrong code refused", (await req("POST", `${S}/totp/confirm`, { jar: admin, body: { code: "000000" } })).status === 400);
    const on = await req("POST", `${S}/totp/confirm`, { jar: admin, body: { code: await totpAt(begin.json.secret, used) } });
    check("turned on, 10 recovery codes", on.json?.recoveryCodes?.length === 10, on.json);
    const fresh: Jar = { cookie: null };
    const signIn = () => req("POST", "/api/auth/login", { jar: fresh, body: { email: "admin@example.test", password: "adminpassword123" } });
    const l1 = await signIn();
    check("password alone gives no session", !!l1.json?.twoFactor && !l1.json.user && fresh.cookie === null, l1.json);
    const second = (t: object, code: string) => req("POST", "/api/auth/login/2fa", { jar: fresh, body: { ...t, code } });
    check("a used code can't be replayed", (await second(l1.json.twoFactor, await totpAt(begin.json.secret, used))).status === 401);
    check("ticket is bound to its user", (await second({ ...l1.json.twoFactor, userId: crypto.randomUUID() }, on.json.recoveryCodes[0])).status === 401);
    const byCode = await second(l1.json.twoFactor, on.json.recoveryCodes[0].toUpperCase());
    check("recovery code signs in", byCode.status === 200 && fresh.cookie !== null, byCode.json);
    const l2 = await signIn();
    check("the same recovery code fails next time", (await second(l2.json.twoFactor, on.json.recoveryCodes[0])).status === 401);
    const ok = await second(l2.json.twoFactor, await totpAt(begin.json.secret, step() + 1));
    check("app code signs in", ok.status === 200, ok.json);
    check("ticket can't be used twice", (await second(l2.json.twoFactor, on.json.recoveryCodes[1])).status === 401);
    const raw = JSON.stringify(await sql`select totp_secret, recovery_codes from users where totp_enabled`);
    check("secret and codes aren't readable in the database", !raw.includes(begin.json.secret) && !raw.includes(on.json.recoveryCodes[2]));
  } finally {
    globalThis.fetch = realFetch;
    await sql.end();
  }
}

async function cleanup() {
  const sql = postgres(DB_URL, { max: 1, prepare: false });
  const db = drizzle(sql, { schema, casing: "snake_case" });
  try {
    await db.delete(schema.clicks);
    await db.delete(schema.sessions);
    await db.delete(schema.links);
    await db.delete(schema.users);
    await db.delete(schema.settings);
    const [{ c: u }] = await sql`select count(*)::int as c from users`;
    const [{ c: s }] = await sql`select count(*)::int as c from settings`;
    console.log(`\n[cleanup] users=${u} settings=${s} (DB left migrated + empty)`);
  } finally {
    await sql.end({ timeout: 5 }).catch(() => {});
  }
}

main()
  .catch((e) => {
    fail++;
    console.error("HARNESS ERROR:", e);
  })
  .finally(async () => {
    await cleanup().catch((e) => console.error("cleanup failed:", e));
    console.log(`\n=== ${pass} passed, ${fail} failed ===`);
    process.exit(fail === 0 ? 0 : 1);
  });
