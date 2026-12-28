import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { type SQL, and, count, desc, eq, gt, gte, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import type { AppEnv, AppBindings } from "../env";
import type { DB, DbSchema } from "../db";
import type { LinkRow } from "../db/schema";
import {
  assistLinkSchema,
  bulkEditSchema,
  bulkImportSchema,
  importRowSchema,
  createLinkSchema,
  slugCheckSchema,
  updateLinkSchema,
} from "../lib/validators";
import { generateSlug, isValidCustomSlug } from "../lib/slug";
import { deleteCachedLink, putCachedLink } from "../lib/cache";
import { buildShortUrl, domainBucket } from "../lib/domainScope";
import { shortOrigin } from "../lib/appconfig";
import { cachePayload, purgeLinkCache, purgeLinkCaches, refreshLinkCache } from "../lib/linkCache";
import { hashPassword, pbkdf2Iterations } from "../lib/password";
import { idIn, searchCondition } from "../lib/query";
import { recordUpdate } from "../lib/linkHistory";
import { fetchMeta, invalidateLinkPreview } from "../lib/social";
import { canEdit, linkAccess, projectAccess, resolveWorkspace } from "../lib/access";
import { resolveProjectId } from "../lib/projects";

/**
 * Store a link's OG image in R2 (cheap blob storage) instead of bloating the DB
 * row with a base64 data URL. Returns the value to persist in `links.ogImage`:
 * "r2" (stored at og/<id>), the http URL as-is, or "" (none / removed).
 */
async function resolveOgImage(
  env: AppBindings,
  linkId: string,
  value: string | null | undefined,
): Promise<string> {
  const key = `og/${linkId}`;
  if (!value) {
    await env.LOGO_BUCKET.delete(key).catch(() => {});
    return "";
  }
  // Our own pointer URL (edit without changing the image) → keep the R2 object.
  // Origin-agnostic: the DTO ships a relative `/ogimg/<id>`, but older rows may
  // hold an absolute pointer — match either so an unchanged edit never drops it.
  if (value.endsWith(`/ogimg/${linkId}`)) return "r2";
  // Switched to an external image URL → drop any R2 blob we were holding so it
  // doesn't linger orphaned (delete on a missing key is a harmless no-op).
  if (value.startsWith("http")) {
    await env.LOGO_BUCKET.delete(key).catch(() => {});
    return value;
  }
  const m = /^data:([^;]+);base64,(.+)$/.exec(value);
  if (!m) return "";
  // Only store raster image types. SVG (image/svg+xml) is rejected on purpose:
  // /ogimg/:id serves these bytes same-origin with their stored content-type, so
  // an SVG would render inline and could carry script — restrict the MIME here
  // (and the endpoint sends X-Content-Type-Options: nosniff as a second layer).
  const mime = m[1].toLowerCase();
  if (!["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"].includes(mime)) {
    await env.LOGO_BUCKET.delete(key).catch(() => {});
    return "";
  }
  try {
    const bin = atob(m[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    await env.LOGO_BUCKET.put(key, bytes, { httpMetadata: { contentType: mime } });
    return "r2";
  } catch {
    return ""; // malformed image → store nothing rather than failing the request
  }
}
import {
  aiAssistantEnabledFrom,
  clickLoggingModeFrom,
  blockedDomainsFrom,
  createRateLimitFrom,
  exportMaxRowsFrom,
  extraReservedFrom,
  getAllSettings,
  isBlockedDestination,
  maxAliasesPerLinkFrom,
  maxLinksPerUserFrom,
  slugLengthFrom,
} from "../lib/settings";
import { toCsv } from "../lib/csv";
import { counterBump, counterGet, isRateLimited } from "../lib/ratelimit";
import { aiSuggest } from "../lib/aiAssistant";
import { requireAuth } from "../middleware/auth";
import { computeStats, parseRange, rangeStart } from "./stats";
import type { LinkDTO, LinkEventDTO, LinkListDTO, LinkPage, LinkRule, LinkVariant } from "@shared/types";
import { resetClickCap } from "../lib/clickCap";
import { emit } from "../lib/webhooks";

const route = new Hono<AppEnv>();
route.use("*", requireAuth);

const PAGE_SIZE = 20;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function toLinkDTO(
  base: string,
  row: LinkRow,
  domainHost: string | null,
  editable = true,
): LinkDTO {
  return {
    id: row.id,
    slug: row.slug,
    shortUrl: buildShortUrl(base, domainHost, row.slug),
    destination: row.destination,
    iosUrl: row.iosUrl,
    androidUrl: row.androidUrl,
    desktopUrl: row.desktopUrl,
    geoRules: row.geoRules ?? [],
    variants: row.variants ?? [],
    rules: row.rules ?? [],
    forwardQuery: row.forwardQuery,
    publicStats: row.publicStats,
    note: row.note,
    archived: row.archivedAt !== null,
    page: row.page ?? null,
    canEdit: editable,
    startsAt: row.startsAt ? row.startsAt.toISOString() : null,
    maxClicks: row.maxClicks,
    fallbackUrl: row.fallbackUrl,
    health: row.healthCheckedAt
      ? { dead: row.isDead, status: row.healthStatus ?? 0, checkedAt: row.healthCheckedAt.toISOString() }
      : null,
    isActive: row.isActive,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    clickCount: row.clickCount,
    previewMode: (row.previewMode as LinkDTO["previewMode"]) ?? "off",
    ogTitle: row.ogTitle,
    ogDescription: row.ogDescription,
    // Relative so the editor <img> loads from the current origin (dev → the dev
    // Worker/R2; prod → the live host) instead of a placeholder APP_URL.
    ogImage:
      row.ogImage === "r2" ? `/ogimg/${row.id}` : row.ogImage || null,
    projectId: row.projectId,
    domainId: row.domainId,
    domain: domainHost,
    hasPassword: Boolean(row.passwordHash),
    qrConfig: (row.qrConfig as Record<string, unknown> | null) ?? null,
    tags: (row.tags as string[] | null) ?? [],
    createdAt: row.createdAt.toISOString(),
  };
}

/** What a webhook says about a link. */
const eventData = (l: LinkDTO) => ({
  linkId: l.id,
  shortUrl: l.shortUrl,
  destination: l.destination,
  isActive: l.isActive,
  tags: l.tags,
});

/** id→hostname for the user's domains (a small set, ≤ the per-user cap). */
async function userDomainHosts(
  db: DB,
  schema: DbSchema,
  userId: string,
): Promise<Map<string, string>> {
  const { domains } = schema;
  const rows = await db
    .select({ id: domains.id, hostname: domains.hostname })
    .from(domains)
    .where(eq(domains.userId, userId));
  return new Map(rows.map((r) => [r.id, r.hostname] as const));
}

/** The hostname for one domain id, or null for the default short host. */
async function hostFor(
  db: DB,
  schema: DbSchema,
  domainId: string | null,
): Promise<string | null> {
  if (!domainId) return null;
  const { domains } = schema;
  const r = await db
    .select({ hostname: domains.hostname })
    .from(domains)
    .where(eq(domains.id, domainId))
    .limit(1);
  return r[0]?.hostname ?? null;
}

/** Validate a chosen domain is the user's and usable (verified/active), or null
 *  for the default host. Returns the hostname, or a client error message. */
async function resolveLinkDomain(
  db: DB,
  schema: DbSchema,
  userId: string,
  domainId: string | null | undefined,
): Promise<{ hostname: string | null } | { error: string }> {
  if (!domainId) return { hostname: null };
  const { domains } = schema;
  const r = await db
    .select({ hostname: domains.hostname, status: domains.status, userId: domains.userId })
    .from(domains)
    .where(eq(domains.id, domainId))
    .limit(1);
  const d = r[0];
  if (!d || d.userId !== userId) return { error: "That domain isn’t available" };
  // Allowlist the two "ready" states (active = Cloudflare-for-SaaS, verified =
  // DNS) instead of only rejecting the literal "pending". Every other Cloudflare
  // status (pending_validation, pending_deployment, blocked, moved, …) means the
  // host isn't actually routing yet, so a link created on it would dead-end. This
  // matches the cleanup cron, which treats only active/verified as done.
  if (d.status !== "verified" && d.status !== "active") {
    return { error: "Verify that domain before using it" };
  }
  return { hostname: d.hostname };
}

/** Is (domain, slug) already a live back-half or a retired alias of another link? */
async function slugTaken(
  db: DB,
  schema: DbSchema,
  domainId: string | null,
  slug: string,
  exceptLinkId?: string,
): Promise<boolean> {
  const { links, linkAliases } = schema;
  const live = await db
    .select({ id: links.id })
    .from(links)
    .where(
      and(
        eq(links.slug, slug),
        domainBucket(links.domainId, domainId),
        exceptLinkId ? ne(links.id, exceptLinkId) : undefined,
      ),
    )
    .limit(1);
  if (live[0]) return true;
  const alias = await db
    .select({ id: linkAliases.id })
    .from(linkAliases)
    .where(
      and(
        eq(linkAliases.slug, slug),
        domainBucket(linkAliases.domainId, domainId),
        exceptLinkId ? ne(linkAliases.linkId, exceptLinkId) : undefined,
      ),
    )
    .limit(1);
  return Boolean(alias[0]);
}

/** Rule, A/B, fallback and link-page URLs — they send visitors away like `destination` does, so
 *  they go through the same blocklist. */
function extraTargets(input: {
  variants?: LinkVariant[];
  rules?: LinkRule[];
  fallbackUrl?: string | null;
  page?: LinkPage;
}): string[] {
  return [...(input.variants ?? []).map((v) => v.url), ...(input.rules ?? []).map((r) => r.url), ...(input.fallbackUrl ? [input.fallbackUrl] : []), ...(input.page?.items ?? []).map((i) => i.url)];
}

function windowIsValid(
  startsAt: string | Date | null | undefined,
  expiresAt: string | Date | null | undefined,
): boolean {
  return !startsAt || !expiresAt || new Date(startsAt) < new Date(expiresAt);
}

function isUniqueViolation(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  // Drizzle wraps the driver error, so the Postgres code can be nested in `cause`.
  const err = e as { code?: string; cause?: { code?: string } };
  return err.code === "23505" || err.cause?.code === "23505";
}

const NOT_FOUND = { error: "Not found" } as const;
const VIEW_ONLY = { error: "You can only view this project" } as const;

/** What a link page keeps in the ordinary link columns, so lists, search, the
 *  QR studio and social cards need no special case. */
const pageColumns = (page: LinkPage) => ({
  page,
  previewMode: "custom",
  ogTitle: page.title,
  ogDescription: page.bio || null,
});

// LIST — newest first (keyset pages) or most clicked first (?sort=clicks).
// Archived links only show with ?filter=archived, or when asked for by address.
route.get("/", async (c) => {
  const user = c.var.user!;
  const { links } = c.var.schema;
  const cursor = c.req.query("cursor");
  const q = c.req.query("q") ?? "";

  // Search also matches inside the tags array (cast to text on Postgres).
  const tagsText =
    c.var.dialect === "sqlite" ? sql`${links.tags}` : sql`${links.tags}::text`;
  const search = searchCondition(
    [sql`${links.slug}`, sql`${links.destination}`, sql`coalesce(${links.note}, '')`, sql`coalesce(${links.ogTitle}, '')`, sql`coalesce(${tagsText}, '')`],
    q,
  );
  const byClicks = c.req.query("sort") === "clicks";
  const offset = byClicks ? Math.min(10_000, Math.max(0, Math.floor(Number(cursor)) || 0)) : 0;
  const cursorCond =
    !byClicks && cursor && !Number.isNaN(Date.parse(cursor))
      ? lt(links.createdAt, new Date(cursor))
      : undefined;
  const projectId = c.req.query("projectId");
  const projectCond =
    projectId && UUID_RE.test(projectId) ? eq(links.projectId, projectId) : undefined;
  const tag = c.req.query("tag")?.trim();
  const tagCond = tag
    ? c.var.dialect === "sqlite"
      ? sql`exists (select 1 from json_each(${links.tags}) where value = ${tag})`
      : sql`${links.tags} @> ${JSON.stringify([tag])}::jsonb`
    : undefined;
  // Exact back-half lookup (used by the MCP resolver): ?slug= matches exactly;
  // ?host= narrows to one domain bucket — "default" for the default host.
  const exactSlug = c.req.query("slug")?.trim();
  const slugCond = exactSlug ? eq(links.slug, exactSlug) : undefined;
  // "Do I have a link for this page already?"
  const exactUrl = c.req.query("destination")?.trim();
  const urlCond = exactUrl ? and(eq(links.destination, exactUrl), isNull(links.page)) : undefined;
  const filter = c.req.query("filter");
  const now = new Date();
  const filterCond = {
    archived: isNotNull(links.archivedAt),
    active: and(eq(links.isActive, true), sql`(${links.expiresAt} is null or ${gt(links.expiresAt, now)})`),
    paused: eq(links.isActive, false),
    expired: lt(links.expiresAt, now),
    dead: eq(links.isDead, true),
    page: isNotNull(links.page),
  }[filter ?? ""];
  const archivedCond = filter === "archived" || exactSlug ? undefined : isNull(links.archivedAt);
  let hostCond: SQL | undefined;
  const hostQ = c.req.query("host")?.trim().toLowerCase();
  if (hostQ === "default") {
    hostCond = sql`${links.domainId} is null`;
  } else if (hostQ) {
    const { domains } = c.var.schema;
    const d = await c.var.db
      .select({ id: domains.id })
      .from(domains)
      .where(eq(domains.hostname, hostQ))
      .limit(1);
    if (!d[0]) return c.json({ links: [], nextCursor: null } satisfies LinkListDTO);
    hostCond = eq(links.domainId, d[0].id);
  }
  // A shared project lists its owner's links; anything else only your own.
  const shared = projectCond
    ? await projectAccess(c.var.db, c.var.schema, projectId, user.id)
    : null;
  const ownerId = shared?.ownerId ?? user.id;
  const where = and(
    eq(links.userId, ownerId),
    ...([search, cursorCond, projectCond, tagCond, slugCond, hostCond, urlCond, filterCond, archivedCond].filter(
      Boolean,
    ) as SQL[]),
  );

  const rows = await c.var.db
    .select()
    .from(links)
    .where(where)
    .orderBy(...(byClicks ? [desc(links.clickCount), desc(links.createdAt)] : [desc(links.createdAt)]))
    .limit(PAGE_SIZE + 1)
    .offset(offset);

  const hasMore = rows.length > PAGE_SIZE;
  const page = hasMore ? rows.slice(0, PAGE_SIZE) : rows;
  const [hosts, base] = await Promise.all([
    userDomainHosts(c.var.db, c.var.schema, ownerId),
    shortOrigin(c.env),
  ]);
  const body: LinkListDTO = {
    links: page.map((r) =>
      toLinkDTO(
        base,
        r,
        r.domainId ? hosts.get(r.domainId) ?? null : null,
        !shared || canEdit(shared.role),
      ),
    ),
    nextCursor: !hasMore ? null : byClicks ? String(offset + PAGE_SIZE) : page[page.length - 1].createdAt.toISOString(),
  };
  return c.json(body);
});

// CREATE
route.post("/", zValidator("json", createLinkSchema), async (c) => {
  const db = c.var.db;
  const schema = c.var.schema;
  const { links } = schema;
  const user = c.var.user!;
  const input = c.req.valid("json");
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;

  // Admin-configured guardrails: blocked destination domains, reserved aliases,
  // and a per-user link quota.
  const settings = await getAllSettings(db, schema);
  const base = await shortOrigin(c.env);
  // A link page has nowhere to redirect to; the column can't be empty.
  const destination = input.page ? base : input.destination!;
  if (isBlockedDestination(destination, blockedDomainsFrom(settings))) {
    return c.json({ error: "That destination domain isn’t allowed" }, 400);
  }
  if (
    input.geoRules?.some((r) =>
      isBlockedDestination(r.url, blockedDomainsFrom(settings)),
    )
  ) {
    return c.json({ error: "A country-routing destination domain isn’t allowed" }, 400);
  }
  const blockedDeep = [input.iosUrl, input.androidUrl, input.desktopUrl].filter(
    (u): u is string => typeof u === "string" && u.length > 0,
  );
  if (blockedDeep.some((u) => isBlockedDestination(u, blockedDomainsFrom(settings)))) {
    return c.json({ error: "A device-specific destination domain isn’t allowed" }, 400);
  }
  if (extraTargets(input).some((u) => isBlockedDestination(u, blockedDomainsFrom(settings)))) {
    return c.json({ error: "A rule, A/B, button or fallback destination domain isn’t allowed" }, 400);
  }
  if (!windowIsValid(input.startsAt, input.expiresAt)) {
    return c.json({ error: "The link has to open before it expires" }, 400);
  }
  if (input.slug && extraReservedFrom(settings).includes(input.slug.toLowerCase())) {
    return c.json({ error: "That custom alias is reserved" }, 400);
  }
  const space = await resolveWorkspace(c, input.projectId);
  if (space === "forbidden") return c.json(VIEW_ONLY, 403);
  const { ownerId, projectId } = space;
  const maxLinks = maxLinksPerUserFrom(settings);
  if (maxLinks > 0) {
    const [{ n }] = await db
      .select({ n: count() })
      .from(links)
      .where(eq(links.userId, ownerId));
    if (Number(n) >= maxLinks) {
      return c.json({ error: `You’ve reached your link limit (${maxLinks})` }, 409);
    }
  }
  // Throttle bursts of link creation per user (spam protection).
  if (await isRateLimited(c.env, `create:${user.id}`, createRateLimitFrom(settings), 3600)) {
    return c.json({ error: "You’re creating links too quickly — please slow down" }, 429);
  }

  // Resolve which domain the back-half lives on (the default host, or one of the
  // project owner's verified custom domains).
  const dom = await resolveLinkDomain(db, schema, ownerId, input.domainId);
  if ("error" in dom) return c.json({ error: dom.error }, 400);
  const domainId = input.domainId ?? null;
  const domainHost = dom.hostname;

  const passwordHash = input.password ? await hashPassword(input.password, c.env.SESSION_SECRET, pbkdf2Iterations(c.env)) : null;

  const insertOne = async (slug: string) => {
    const row = (
      await db
        .insert(links)
        .values({
          slug,
          destination,
          iosUrl: input.iosUrl ?? null,
          androidUrl: input.androidUrl ?? null,
          desktopUrl: input.desktopUrl ?? null,
          geoRules: input.geoRules ?? null,
          variants: input.variants?.length ? input.variants : null,
          rules: input.rules?.length ? input.rules : null,
          forwardQuery: input.forwardQuery ?? false,
          publicStats: input.publicStats ?? false,
          note: input.note || null,
          startsAt: input.startsAt ? new Date(input.startsAt) : null,
          maxClicks: input.maxClicks ?? null,
          fallbackUrl: input.fallbackUrl ?? null,
          passwordHash,
          userId: ownerId,
          projectId,
          domainId,
          tags: input.tags ?? null,
          expiresAt,
          previewMode: input.previewMode ?? "off",
          ogTitle: input.ogTitle ?? null,
          ogDescription: input.ogDescription ?? null,
          ogImage: "",
          ...(input.page ? pageColumns(input.page) : {}),
        })
        .returning()
    )[0];
    // OG image lives in R2 (keyed by the new id), not as a base64 blob in the DB.
    const og = await resolveOgImage(c.env, row.id, input.ogImage);
    if (og) {
      row.ogImage = og;
      await db.update(links).set({ ogImage: og }).where(eq(links.id, row.id));
    }
    await putCachedLink(c.env.LINKS_KV, row.domainId, row.slug, cachePayload(row));
    c.executionCtx.waitUntil(emit(c.env, ownerId, "link.created", eventData(toLinkDTO(base, row, domainHost))));
    return row;
  };

  if (input.slug) {
    if (!isValidCustomSlug(input.slug)) {
      return c.json({ error: "That custom alias isn't allowed" }, 400);
    }
    // Per-domain uniqueness spans both live back-halves and retired aliases.
    if (await slugTaken(db, schema, domainId, input.slug)) {
      return c.json({ error: "That custom alias is already taken" }, 409);
    }
    try {
      const row = await insertOne(input.slug);
      return c.json({ link: toLinkDTO(base, row, domainHost) }, 201);
    } catch (e) {
      if (isUniqueViolation(e)) {
        return c.json({ error: "That custom alias is already taken" }, 409);
      }
      throw e;
    }
  }

  const slugLen = slugLengthFrom(settings);
  for (let attempt = 0; attempt < 6; attempt++) {
    const slug = generateSlug(slugLen);
    if (await slugTaken(db, schema, domainId, slug)) continue;
    try {
      const row = await insertOne(slug);
      return c.json({ link: toLinkDTO(base, row, domainHost) }, 201);
    } catch (e) {
      if (isUniqueViolation(e)) continue;
      throw e;
    }
  }
  return c.json({ error: "Could not generate a unique slug, please retry" }, 500);
});

// BULK IMPORT — create many links at once. Each row is independent: invalid rows
// are reported back, valid ones are created. Registered before "/:id". A handful
// of set-based queries whatever the size: D1's free plan allows 1,000 per request.
route.post("/import", zValidator("json", bulkImportSchema), async (c) => {
  const db = c.var.db;
  const schema = c.var.schema;
  const { links, linkAliases, domains } = schema;
  const { rows: given, projectId: inputProjectId } = c.req.valid("json");
  const sqlite = c.var.dialect === "sqlite";

  const settings = await getAllSettings(db, schema);
  const blocked = blockedDomainsFrom(settings);
  const reserved = new Set(extraReservedFrom(settings));
  const maxLinks = maxLinksPerUserFrom(settings);
  const slugLen = slugLengthFrom(settings);
  // The whole batch goes into the dashboard's selected project (validated +
  // defaulted by resolveWorkspace), not always the user's default.
  const space = await resolveWorkspace(c, inputProjectId);
  if (space === "forbidden") return c.json(VIEW_ONLY, 403);
  const { ownerId, projectId } = space;
  const [[{ n }], ready, base] = await Promise.all([
    db.select({ n: count() }).from(links).where(eq(links.userId, ownerId)),
    db
      .select({ id: domains.id, hostname: domains.hostname, status: domains.status })
      .from(domains)
      .where(eq(domains.userId, ownerId)),
    shortOrigin(c.env),
  ]);
  let total = Number(n);

  const errors: { index: number; destination: string; reason: string }[] = [];
  const fail = (index: number, reason: string) => {
    const at = (given[index] as { destination?: unknown } | null)?.destination;
    errors.push({ index, destination: typeof at === "string" ? at.slice(0, 200) : "", reason });
  };
  // null where a row isn't valid; the indexes still match what was sent.
  const rows = given.map((r, i) => {
    const p = importRowSchema.safeParse(r);
    if (!p.success) fail(i, p.error.issues[0].message);
    return p.success ? p.data : null;
  });

  const key = (domainId: string | null, slug: string) => `${domainId ?? ""}/${slug}`;
  /** Which of these back-halves exist already, live or retired. */
  const taken = async (slugs: string[]) => {
    const list = JSON.stringify(slugs);
    const among = (col: typeof links.slug | typeof linkAliases.slug) =>
      sqlite
        ? sql`${col} in (select value from json_each(${list}))`
        : sql`${col} in (select value from jsonb_array_elements_text(${list}::jsonb))`;
    const [live, retired] = await Promise.all([
      db.select({ d: links.domainId, s: links.slug }).from(links).where(among(links.slug)),
      db.select({ d: linkAliases.domainId, s: linkAliases.slug }).from(linkAliases).where(among(linkAliases.slug)),
    ]);
    return new Set([...live, ...retired].map((r) => key(r.d, r.s)));
  };

  const wanted = rows.flatMap((r) => (r?.slug ? [r.slug] : []));
  const used = wanted.length ? await taken(wanted) : new Set<string>();
  type Draft = { index: number; id: string; slug: string; domainId: string | null; random: boolean };
  let drafts: Draft[] = [];
  rows.forEach((r, index) => {
    if (!r) return;
    if (maxLinks > 0 && total >= maxLinks) return fail(index, `Link limit (${maxLinks}) reached`);
    if (isBlockedDestination(r.destination, blocked)) return fail(index, "Destination domain isn’t allowed");
    const domainId = r.domainId ?? null;
    if (domainId) {
      const d = ready.find((x) => x.id === domainId);
      if (!d) return fail(index, "That domain isn’t available");
      if (d.status !== "verified" && d.status !== "active") return fail(index, "Verify that domain before using it");
    }
    if (r.slug) {
      if (!isValidCustomSlug(r.slug) || reserved.has(r.slug.toLowerCase())) return fail(index, "That alias isn’t allowed");
      // `used` also catches the same alias twice in one file.
      if (used.has(key(domainId, r.slug))) return fail(index, "That alias is already taken");
      used.add(key(domainId, r.slug));
    }
    total++;
    drafts.push({ index, id: crypto.randomUUID(), slug: r.slug ?? "", domainId, random: !r.slug });
  });

  // Random back-halves: draw them all, look them up once, redraw the few clashes.
  for (let round = 0; round < 6; round++) {
    const open = drafts.filter((d) => !d.slug);
    if (open.length === 0) break;
    for (const d of open) {
      do d.slug = generateSlug(slugLen);
      while (used.has(key(d.domainId, d.slug)));
      used.add(key(d.domainId, d.slug));
    }
    const clash = await taken(open.map((d) => d.slug));
    for (const d of open) if (clash.has(key(d.domainId, d.slug))) d.slug = "";
  }
  for (const d of drafts) if (!d.slug) fail(d.index, "Failed to create");
  drafts = drafts.filter((d) => d.slug);

  let made: LinkRow[] = [];
  if (drafts.length > 0) {
    // One parameter for the whole batch: D1 takes at most 100 per query.
    const at = Date.now();
    const data = JSON.stringify(
      drafts.map((d) => {
        const r = rows[d.index]!;
        return { id: d.id, slug: d.slug, destination: r.destination, domainId: d.domainId, tags: r.tags?.length ? r.tags : null, note: r.note || null };
      }),
    );
    if (sqlite) {
      const sec = Math.floor(at / 1000);
      // The D1 driver runs raw statements with run(); the shared type is Postgres.
      await (db as unknown as { run: (q: SQL) => Promise<unknown> }).run(sql`insert into links (id, slug, destination, user_id, project_id, domain_id, tags, note, created_at, updated_at)
        select value ->> '$.id', value ->> '$.slug', value ->> '$.destination', ${ownerId}, ${projectId}, value ->> '$.domainId',
          json_extract(value, '$.tags'), value ->> '$.note', ${sec}, ${sec}
        from json_each(${data}) where true on conflict do nothing`);
    } else {
      const iso = new Date(at).toISOString();
      await db.execute(sql`insert into links (id, slug, destination, user_id, project_id, domain_id, tags, note, created_at, updated_at)
        select (v->>'id')::uuid, v->>'slug', v->>'destination', ${ownerId}::uuid, ${projectId}::uuid, (v->>'domainId')::uuid,
          nullif(v->'tags', 'null'::jsonb), v->>'note', ${iso}::timestamptz, ${iso}::timestamptz
        from jsonb_array_elements(${data}::jsonb) v on conflict do nothing`);
    }
    made = await db.select().from(links).where(idIn(c.var.dialect, links.id, drafts.map((d) => d.id)));
  }
  // Nothing is put in KV here: a 500-row import would use half the free plan's
  // daily writes. The redirect fills the cache on a link's first click.
  const byId = new Map(made.map((r) => [r.id, r] as const));
  const created: LinkDTO[] = [];
  for (const d of drafts) {
    const row = byId.get(d.id);
    // Somebody took the alias between the check and the insert.
    if (!row) fail(d.index, "That alias is already taken");
    else created.push(toLinkDTO(base, row, ready.find((x) => x.id === row.domainId)?.hostname ?? null));
  }
  errors.sort((a, b) => a.index - b.index);
  return c.json({ created, errors });
});

// BULK EDIT — the same change to several links. Links the caller may not edit are
// skipped, not reported, so ids can't be probed. One webhook per link would eat
// the free plan's 50 outgoing requests, so bulk edits don't send any.
route.post("/bulk", zValidator("json", bulkEditSchema), async (c) => {
  const db = c.var.db;
  const schema = c.var.schema;
  const dialect = c.var.dialect;
  const { links, linkEvents } = schema;
  const user = c.var.user!;
  const { ids, action, tag, projectId } = c.req.valid("json");

  const found = await db.select().from(links).where(idIn(dialect, links.id, [...new Set(ids)]));
  const shared = [...new Set(found.filter((l) => l.userId !== user.id).map((l) => l.projectId))];
  const editable = new Map<string, string>();
  for (const pid of shared.slice(0, 20)) {
    const a = await projectAccess(db, schema, pid, user.id);
    if (a && canEdit(a.role)) editable.set(a.projectId, a.ownerId);
  }
  // Moving is the owner's: a member could otherwise pull a link out of reach.
  let rows = found.filter(
    (l) =>
      l.userId === user.id ||
      (action !== "move" && l.projectId !== null && editable.get(l.projectId) === l.userId),
  );
  if (action === "move") {
    const target = await projectAccess(db, schema, projectId, user.id);
    if (target?.role !== "owner") return c.json(NOT_FOUND, 404);
    rows = rows.filter((l) => l.projectId !== projectId);
  }
  if (action === "archive") rows = rows.filter((l) => !l.archivedAt);
  if (action === "restore") rows = rows.filter((l) => l.archivedAt);
  if (action === "tag") rows = rows.filter((l) => !l.tags?.includes(tag!) && (l.tags?.length ?? 0) < 20);
  if (action === "untag") rows = rows.filter((l) => l.tags?.includes(tag!));
  if (rows.length === 0) return c.json({ count: 0 });
  const where = idIn(dialect, links.id, rows.map((r) => r.id));

  if (action === "delete") {
    await purgeLinkCaches(c.env, db, schema, dialect, rows);
    await db.delete(links).where(where);
    c.executionCtx.waitUntil(
      Promise.all([
        ...rows.filter((r) => r.maxClicks !== null).map((r) => resetClickCap(c.env, r.id)),
        ...rows.filter((r) => r.ogImage === "r2").map((r) => c.env.LOGO_BUCKET.delete(`og/${r.id}`).catch(() => {})),
      ]).then(() => {}),
    );
    return c.json({ count: rows.length });
  }

  const updatedAt = new Date();
  if (action === "tag" || action === "untag") {
    const data = JSON.stringify(
      Object.fromEntries(
        rows.map((r) => [r.id, action === "tag" ? [...(r.tags ?? []), tag] : (r.tags ?? []).filter((t) => t !== tag)]),
      ),
    );
    const tags =
      dialect === "sqlite"
        ? sql`(select value from json_each(${data}) where key = ${links.id})`
        : sql`${data}::jsonb -> ${links.id}::text`;
    await db.update(links).set({ tags, updatedAt }).where(where);
  } else {
    await db
      .update(links)
      .set({
        updatedAt,
        ...(action === "pause" ? { isActive: false } : {}),
        ...(action === "activate" ? { isActive: true } : {}),
        ...(action === "archive" ? { archivedAt: updatedAt } : {}),
        ...(action === "restore" ? { archivedAt: null } : {}),
        ...(action === "move" ? { projectId } : {}),
      })
      .where(where);
  }
  // Only the on/off switch changes what a visitor gets.
  if (action === "pause" || action === "activate") await purgeLinkCaches(c.env, db, schema, dialect, rows);

  const event = { pause: "paused", activate: "activated", archive: "archived", restore: "restored", tag: "tagged", untag: "tagged", move: "moved" }[action];
  const field = { pause: "isActive", activate: "isActive", archive: "archivedAt", restore: "archivedAt", tag: "tags", untag: "tags", move: "projectId" }[action];
  await db.insert(linkEvents).select(
    db
      .select({
        ...(dialect === "sqlite" ? { id: sql<number>`null`.as("id") } : { id: sql<number>`nextval('link_events_id_seq')`.as("id") }),
        linkId: links.id,
        userId: sql<string>`${user.id}${dialect === "sqlite" ? sql`` : sql`::uuid`}`.as("user_id"),
        action: sql<string>`${event}`.as("action"),
        fields: sql<string[]>`${JSON.stringify([field])}${dialect === "sqlite" ? sql`` : sql`::jsonb`}`.as("fields"),
        fromUrl: sql<string | null>`null`.as("from_url"),
        toUrl: sql<string | null>`null`.as("to_url"),
        createdAt: sql<Date>`${dialect === "sqlite" ? Math.floor(updatedAt.getTime() / 1000) : sql`now()`}`.as("created_at"),
      })
      .from(links)
      .where(where),
  );
  return c.json({ count: rows.length });
});

// EXPORT — your links as a CSV the import dialog reads back.
route.get("/export.csv", async (c) => {
  const { links } = c.var.schema;
  const cap = exportMaxRowsFrom(await getAllSettings(c.var.db, c.var.schema));
  if (cap <= 0) return c.json({ error: "Export is disabled" }, 403);
  const wanted = c.req.query("projectId");
  const access = wanted ? await projectAccess(c.var.db, c.var.schema, wanted, c.var.user!.id) : null;
  if (wanted && !access) return c.json(NOT_FOUND, 404);
  const ownerId = access?.ownerId ?? c.var.user!.id;
  const [rows, hosts, base] = await Promise.all([
    c.var.db
      .select()
      .from(links)
      .where(and(eq(links.userId, ownerId), access ? eq(links.projectId, access.projectId) : undefined))
      .orderBy(desc(links.createdAt))
      .limit(cap),
    userDomainHosts(c.var.db, c.var.schema, ownerId),
    shortOrigin(c.env),
  ]);
  const csv = toCsv(
    ["destination", "slug", "tags", "note", "short_url", "clicks", "active", "archived", "expires", "created"],
    rows.map((r) => [
      r.page ? "" : r.destination,
      r.slug,
      (r.tags ?? []).join("|"),
      r.note,
      buildShortUrl(base, r.domainId ? hosts.get(r.domainId) ?? null : null, r.slug),
      r.clickCount,
      r.isActive ? "1" : "0",
      r.archivedAt ? "1" : "0",
      r.expiresAt?.toISOString(),
      r.createdAt.toISOString(),
    ]),
  );
  return c.body(csv, 200, {
    "content-type": "text/csv; charset=utf-8",
    "content-disposition": 'attachment; filename="links.csv"',
    "cache-control": "no-store",
  });
});

// META — the destination's own title/description/image/favicon, for the rich
// link-preview card shown in the form (and served as-is to crawlers in
// "destination" mode). Registered before "/:id" so it isn't read as an id.
route.get("/meta", async (c) => {
  const url = c.req.query("url") ?? "";
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("scheme");
  } catch {
    return c.json({ error: "Enter a valid URL first" }, 400);
  }
  return c.json({ meta: await fetchMeta(c.env, url) });
});

// AI link assistant — suggest slugs + social-card title/description from the
// destination page. Opt-in and hard-capped to stay on the free tier; every
// guard (disabled / rate-limited / daily cap / no AI binding / model error)
// returns source:"fallback" so the client runs the offline optimizer instead.
const AI_USER_LIMIT = 10; // model calls per hour per user
const AI_DAILY_CAP = 100; // global model calls per day (free-tier guard)
route.post("/assist", zValidator("json", assistLinkSchema), async (c) => {
  const user = c.var.user!;
  const { destination } = c.req.valid("json");
  const fallback = (reason: string) =>
    c.json({ slugs: [], ogTitle: null, ogDescription: null, source: "fallback", reason });

  const settings = await getAllSettings(c.var.db, c.var.schema);
  if (!aiAssistantEnabledFrom(settings)) return fallback("disabled");

  // A cache hit (same URL within 7 days) skips the caps entirely.
  let cacheKey = "";
  try {
    const u = new URL(destination);
    cacheKey = `aicache:v1:${u.host}${u.pathname}`.slice(0, 480);
    const cached = await c.env.LINKS_KV.get(cacheKey, "json");
    if (cached) return c.json({ ...(cached as object), source: "ai" });
  } catch {
    /* fall through */
  }

  if (await isRateLimited(c.env, `ai:user:${user.id}`, AI_USER_LIMIT, 3600)) {
    return fallback("rate_limited");
  }
  const day = new Date().toISOString().slice(0, 10);
  if ((await counterGet(c.env, `aiassist:${day}`)) >= AI_DAILY_CAP) {
    return fallback("daily_cap");
  }

  const res = await aiSuggest(c.env, destination);
  if (!res.ok) return fallback(res.reason);
  const suggestion = res.suggestion;

  await counterBump(c.env, `aiassist:${day}`, 48 * 3600);
  if (cacheKey) {
    await c.env.LINKS_KV.put(cacheKey, JSON.stringify(suggestion), {
      expirationTtl: 7 * 86_400,
    }).catch(() => {});
  }
  return c.json({ ...suggestion, source: "ai" });
});

// READ one
// Live availability check for the custom back-half (so the editor can tell the
// user before they submit). Registered before "/:id" so it isn't read as an id.
route.get("/slug-check", zValidator("query", slugCheckSchema), async (c) => {
  const { slug: rawSlug, domainId: rawDomain, projectId } = c.req.valid("query");
  const slug = rawSlug.trim();
  const domainId = rawDomain ?? null;
  if (!/^[a-zA-Z0-9_-]{3,32}$/.test(slug)) {
    return c.json({ available: false, reason: "format" });
  }
  if (!isValidCustomSlug(slug)) {
    return c.json({ available: false, reason: "reserved" });
  }
  const settings = await getAllSettings(c.var.db, c.var.schema);
  if (extraReservedFrom(settings).includes(slug.toLowerCase())) {
    return c.json({ available: false, reason: "reserved" });
  }
  // A domainId must be one of the caller's own usable domains — otherwise this
  // would leak slug availability across other users' custom-domain buckets.
  if (domainId) {
    const me = c.var.user!.id;
    const access = await projectAccess(c.var.db, c.var.schema, projectId, me);
    const ownerId = access && canEdit(access.role) ? access.ownerId : me;
    const dom = await resolveLinkDomain(c.var.db, c.var.schema, ownerId, domainId);
    if ("error" in dom) return c.json({ available: false, reason: "reserved" });
  }
  // Availability is per-domain and spans live back-halves + retired aliases.
  const taken = await slugTaken(c.var.db, c.var.schema, domainId, slug);
  return c.json(taken ? { available: false, reason: "taken" } : { available: true });
});

route.get("/:id", async (c) => {
  const found = await linkAccess(c);
  if (!found) return c.json(NOT_FOUND, 404);
  const row = found.link;
  const [host, base] = await Promise.all([
    hostFor(c.var.db, c.var.schema, row.domainId),
    shortOrigin(c.env),
  ]);
  return c.json({ link: toLinkDTO(base, row, host, canEdit(found.role)) });
});

// History: a link's retired back-halves (still redirecting), newest first.
route.get("/:id/aliases", async (c) => {
  const link = (await linkAccess(c))?.link;
  if (!link) return c.json(NOT_FOUND, 404);
  const { linkAliases, domains } = c.var.schema;
  const [rows, base] = await Promise.all([
    c.var.db
      .select({
        id: linkAliases.id,
        slug: linkAliases.slug,
        domainHost: domains.hostname,
        createdAt: linkAliases.createdAt,
      })
      .from(linkAliases)
      .leftJoin(domains, eq(linkAliases.domainId, domains.id))
      .where(eq(linkAliases.linkId, link.id))
      .orderBy(desc(linkAliases.createdAt)),
    shortOrigin(c.env),
  ]);
  return c.json({
    aliases: rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      domain: r.domainHost ?? null,
      shortUrl: buildShortUrl(base, r.domainHost ?? null, r.slug),
      createdAt: r.createdAt.toISOString(),
    })),
  });
});


// HISTORY — the last changes to a link, newest first.
route.get("/:id/history", async (c) => {
  const link = (await linkAccess(c))?.link;
  if (!link) return c.json(NOT_FOUND, 404);
  const { linkEvents: e, users } = c.var.schema;
  const rows = await c.var.db
    .select({ action: e.action, fields: e.fields, from: e.fromUrl, to: e.toUrl, by: users.email, at: e.createdAt })
    .from(e)
    .leftJoin(users, eq(e.userId, users.id))
    .where(eq(e.linkId, link.id))
    .orderBy(desc(e.createdAt), desc(e.id))
    .limit(30);
  const events: LinkEventDTO[] = rows.map((r) => ({
    ...r,
    action: r.action as LinkEventDTO["action"],
    at: r.at.toISOString(),
  }));
  return c.json({ events });
});

// STATS (anyone in the project, or an admin)
route.get("/:id/stats", async (c) => {
  const id = c.req.param("id");
  if (!UUID_RE.test(id)) return c.json({ error: "Not found" }, 404);
  const user = c.var.user!;
  const { links } = c.var.schema;

  let link = (await linkAccess(c))?.link;
  if (!link && user.role === "admin") {
    [link] = await c.var.db.select().from(links).where(eq(links.id, id)).limit(1);
  }
  // 404 for not-found AND not-shared, so existence is never confirmed.
  if (!link) return c.json(NOT_FOUND, 404);

  const useRollups =
    c.var.dialect === "sqlite" &&
    clickLoggingModeFrom(await getAllSettings(c.var.db, c.var.schema)) === "rollup";
  const stats = await computeStats(
    c.var.db,
    c.var.schema,
    c.var.dialect,
    id,
    parseRange(c.req.query("range")),
    link.createdAt,
    useRollups,
  );
  return c.json(stats);
});

// ACTIVITY — the most recent human clicks, for the live feed on the stats page.
route.get("/:id/activity", async (c) => {
  const link = (await linkAccess(c))?.link;
  if (!link) return c.json(NOT_FOUND, 404);
  const { clicks } = c.var.schema;
  const rows = await c.var.db
    .select({
      at: clicks.createdAt,
      country: clicks.country,
      browser: clicks.browser,
      os: clicks.os,
      deviceType: clicks.deviceType,
      referrer: clicks.referrer,
      source: clicks.source,
    })
    .from(clicks)
    .where(and(eq(clicks.linkId, link.id), sql`${clicks.isBot} is not true`, sql`coalesce(${clicks.source}, '') <> 'tap'`))
    .orderBy(desc(clicks.createdAt))
    .limit(20);
  return c.json({
    items: rows.map((r) => ({ ...r, at: r.at.toISOString() })),
  });
});

// EXPORT — the link's raw clicks (human + bot) as CSV, newest first, scoped to
// the range and capped by the admin `exportMaxRows` setting (which keeps the
// per-request CPU within budget). Owner-only, like the activity feed.
route.get("/:id/clicks.csv", async (c) => {
  const link = (await linkAccess(c))?.link;
  if (!link) return c.json(NOT_FOUND, 404);
  const cap = exportMaxRowsFrom(await getAllSettings(c.var.db, c.var.schema));
  if (cap <= 0) return c.json({ error: "Export is disabled" }, 403);

  const { clicks } = c.var.schema;
  const range = parseRange(c.req.query("range"));
  const start = rangeStart(range);
  const where = start
    ? (and(eq(clicks.linkId, link.id), gte(clicks.createdAt, start)) as SQL)
    : eq(clicks.linkId, link.id);
  const rows = await c.var.db
    .select({
      at: clicks.createdAt,
      country: clicks.country,
      referrer: clicks.referrer,
      device: clicks.deviceType,
      os: clicks.os,
      browser: clicks.browser,
      bot: clicks.isBot,
      source: clicks.source,
      variant: clicks.variant,
    })
    .from(clicks)
    .where(where)
    .orderBy(desc(clicks.createdAt))
    .limit(cap);

  const csv = toCsv(
    ["time", "country", "referrer", "device", "os", "browser", "bot", "source", "variant"],
    rows.map((r) => [
      r.at.toISOString(),
      r.country,
      r.referrer,
      r.device,
      r.os,
      r.browser,
      r.bot ? "1" : "0",
      r.source ?? "link",
      r.variant ?? "",
    ]),
  );
  return c.body(csv, 200, {
    "content-type": "text/csv; charset=utf-8",
    "content-disposition": `attachment; filename="clicks-${link.slug}-${range}.csv"`,
    "cache-control": "no-store",
  });
});

// UPDATE
route.patch("/:id", zValidator("json", updateLinkSchema), async (c) => {
  const db = c.var.db;
  const schema = c.var.schema;
  const { links, linkAliases } = schema;
  const user = c.var.user!;
  const found = await linkAccess(c);
  if (!found) return c.json(NOT_FOUND, 404);
  if (!canEdit(found.role)) return c.json(VIEW_ONLY, 403);
  const existing = found.link;

  const input = c.req.valid("json");
  if (input.page && !existing.page) {
    return c.json({ error: "A normal link can’t become a link page" }, 400);
  }

  // --- Editable back-half (slug) + domain. Changing either retires the old
  //     (domain, slug) to an alias so previously-shared links keep redirecting.
  let targetDomainId = existing.domainId;
  if (input.domainId !== undefined) {
    const dom = await resolveLinkDomain(db, schema, existing.userId, input.domainId);
    if ("error" in dom) return c.json({ error: dom.error }, 400);
    targetDomainId = input.domainId ?? null;
  }
  let targetSlug = existing.slug;
  if (input.slug !== undefined && input.slug !== existing.slug) {
    if (!isValidCustomSlug(input.slug)) {
      return c.json({ error: "That custom alias isn't allowed" }, 400);
    }
    targetSlug = input.slug;
  }
  const backHalfChanged =
    targetDomainId !== existing.domainId || targetSlug !== existing.slug;
  // Load settings once when the back-half changes (reserved check + alias cap).
  let settings: Record<string, unknown> | null = null;
  if (backHalfChanged) {
    settings = await getAllSettings(db, schema);
    if (
      targetSlug !== existing.slug &&
      extraReservedFrom(settings).includes(targetSlug.toLowerCase())
    ) {
      return c.json({ error: "That custom alias is reserved" }, 400);
    }
    if (await slugTaken(db, schema, targetDomainId, targetSlug, existing.id)) {
      return c.json({ error: "That custom alias is already taken" }, 409);
    }
    // Cap how many times a link's back-half may change. Reverting to one of this
    // link's own retired back-halves doesn't use up a new change.
    const cap = maxAliasesPerLinkFrom(settings);
    if (cap > 0) {
      const reverting =
        (
          await db
            .select({ id: linkAliases.id })
            .from(linkAliases)
            .where(
              and(
                eq(linkAliases.linkId, existing.id),
                eq(linkAliases.slug, targetSlug),
                domainBucket(linkAliases.domainId, targetDomainId),
              ),
            )
            .limit(1)
        ).length > 0;
      if (!reverting) {
        const [{ n }] = await db
          .select({ n: count() })
          .from(linkAliases)
          .where(eq(linkAliases.linkId, existing.id));
        if (Number(n) >= cap) {
          return c.json(
            { error: `This link’s back-half can be changed at most ${cap} times` },
            409,
          );
        }
      }
    }
  }

  // Enforce the destination blocklist on update too — create + import already
  // do, but the PATCH path skipped it, letting a link be re-pointed at a blocked
  // domain after creation (dashboard, /api/v1, and MCP all reach this handler).
  if (input.destination !== undefined) {
    settings ??= await getAllSettings(db, schema);
    if (isBlockedDestination(input.destination, blockedDomainsFrom(settings))) {
      return c.json({ error: "That destination domain isn’t allowed" }, 400);
    }
  }
  if (input.geoRules !== undefined && input.geoRules.length > 0) {
    settings ??= await getAllSettings(db, schema);
    if (
      input.geoRules.some((r) =>
        isBlockedDestination(r.url, blockedDomainsFrom(settings!)),
      )
    ) {
      return c.json({ error: "A country-routing destination domain isn’t allowed" }, 400);
    }
  }

  {
    const deep = [input.iosUrl, input.androidUrl, input.desktopUrl].filter(
      (u): u is string => typeof u === "string" && u.length > 0,
    );
    if (deep.length > 0) {
      settings ??= await getAllSettings(db, schema);
      if (deep.some((u) => isBlockedDestination(u, blockedDomainsFrom(settings!)))) {
        return c.json({ error: "A device-specific destination domain isn’t allowed" }, 400);
      }
    }
  }

  if (extraTargets(input).length > 0) {
    settings ??= await getAllSettings(db, schema);
    if (extraTargets(input).some((u) => isBlockedDestination(u, blockedDomainsFrom(settings!)))) {
      return c.json({ error: "A rule, A/B, button or fallback destination domain isn’t allowed" }, 400);
    }
  }
  if (
    !windowIsValid(
      input.startsAt === undefined ? existing.startsAt : input.startsAt,
      input.expiresAt === undefined ? existing.expiresAt : input.expiresAt,
    )
  ) {
    return c.json({ error: "The link has to open before it expires" }, 400);
  }

  const patch: Partial<typeof links.$inferInsert> = { updatedAt: new Date() };
  if (input.variants !== undefined) patch.variants = input.variants.length ? input.variants : null;
  if (input.rules !== undefined) patch.rules = input.rules.length ? input.rules : null;
  if (input.forwardQuery !== undefined) patch.forwardQuery = input.forwardQuery;
  if (input.publicStats !== undefined) patch.publicStats = input.publicStats;
  if (input.note !== undefined) patch.note = input.note || null;
  if (input.archived !== undefined && input.archived !== (existing.archivedAt !== null)) {
    patch.archivedAt = input.archived ? new Date() : null;
  }
  if (input.startsAt !== undefined) patch.startsAt = input.startsAt ? new Date(input.startsAt) : null;
  if (input.maxClicks !== undefined) patch.maxClicks = input.maxClicks;
  if (input.fallbackUrl !== undefined) patch.fallbackUrl = input.fallbackUrl;
  // A link page has no destination to edit; its placeholder stays put.
  if (!existing.page && input.destination !== undefined && input.destination !== existing.destination) {
    patch.destination = input.destination;
    // What we knew was about the old page.
    Object.assign(patch, { healthCheckedAt: null, healthStatus: null, healthFails: 0, isDead: false });
  }
  if (input.iosUrl !== undefined) patch.iosUrl = input.iosUrl;
  if (input.androidUrl !== undefined) patch.androidUrl = input.androidUrl;
  if (input.desktopUrl !== undefined) patch.desktopUrl = input.desktopUrl;
  if (input.geoRules !== undefined) patch.geoRules = input.geoRules;
  if (input.password !== undefined) {
    patch.passwordHash = input.password ? await hashPassword(input.password, c.env.SESSION_SECRET, pbkdf2Iterations(c.env)) : null;
  }
  if (input.qrConfig !== undefined) patch.qrConfig = input.qrConfig;
  if (input.tags !== undefined) patch.tags = input.tags;
  if (input.isActive !== undefined) patch.isActive = input.isActive;
  if (input.expiresAt !== undefined) {
    patch.expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
  }
  if (input.previewMode !== undefined) patch.previewMode = input.previewMode;
  if (input.ogTitle !== undefined) patch.ogTitle = input.ogTitle;
  if (input.ogDescription !== undefined) patch.ogDescription = input.ogDescription;
  if (input.ogImage !== undefined) {
    patch.ogImage = await resolveOgImage(c.env, existing.id, input.ogImage);
  }
  // Only the owner files links: a member could otherwise pull one out of reach.
  if (input.projectId !== undefined && found.role === "owner") {
    patch.projectId = await resolveProjectId(
      db,
      schema,
      user.id,
      user.email,
      input.projectId,
    );
  }
  if (input.page !== undefined) Object.assign(patch, pageColumns(input.page));
  if (backHalfChanged) {
    patch.slug = targetSlug;
    patch.domainId = targetDomainId;
  }

  let row: LinkRow;
  try {
    row = (
      await db.update(links).set(patch).where(eq(links.id, existing.id)).returning()
    )[0];
  } catch (e) {
    if (isUniqueViolation(e)) {
      return c.json({ error: "That custom alias is already taken" }, 409);
    }
    throw e;
  }

  await recordUpdate(db, schema, user.id, existing, patch);

  if (backHalfChanged) {
    // Reverting to one of this link's own old back-halves? Drop that alias row
    // so it doesn't duplicate the now-live one.
    await db
      .delete(linkAliases)
      .where(
        and(
          eq(linkAliases.linkId, existing.id),
          eq(linkAliases.slug, targetSlug),
          domainBucket(linkAliases.domainId, targetDomainId),
        ),
      );
    // Retire the previous (domain, slug) so old shared links keep redirecting.
    // The per-link change cap was already enforced above.
    await db
      .insert(linkAliases)
      .values({
        linkId: existing.id,
        domainId: existing.domainId,
        slug: existing.slug,
      })
      .onConflictDoNothing();
    // The old key no longer maps to a live back-half; clear it so a stale cache
    // can't serve it ahead of the alias lookup.
    await deleteCachedLink(c.env.LINKS_KV, existing.domainId, existing.slug);
  }

  // Clicks that happened while there was no limit weren't tallied by the counter.
  if (existing.maxClicks === null && row.maxClicks !== null) {
    await resetClickCap(c.env, row.id);
  }

  // Warm every entry point (new back-half + retained aliases) with fresh data.
  await refreshLinkCache(c.env, db, schema, row);
  // Drop any cached destination preview so changes show on the next share.
  await invalidateLinkPreview(c.env, row.id);
  const [host, base] = await Promise.all([
    hostFor(db, schema, row.domainId),
    shortOrigin(c.env),
  ]);
  const dto = toLinkDTO(base, row, host);
  c.executionCtx.waitUntil(emit(c.env, existing.userId, "link.updated", eventData(dto)));
  return c.json({ link: dto });
});

// DELETE
route.delete("/:id", async (c) => {
  const { links } = c.var.schema;
  const found = await linkAccess(c);
  if (!found) return c.json(NOT_FOUND, 404);
  if (!canEdit(found.role)) return c.json(VIEW_ONLY, 403);
  const existing = found.link;
  // Clear every entry point (live + aliases) before the cascade removes them.
  await purgeLinkCache(c.env, c.var.db, c.var.schema, existing);
  await c.var.db.delete(links).where(eq(links.id, existing.id));
  const [host, base] = await Promise.all([
    hostFor(c.var.db, c.var.schema, existing.domainId),
    shortOrigin(c.env),
  ]);
  c.executionCtx.waitUntil(
    emit(c.env, existing.userId, "link.deleted", eventData(toLinkDTO(base, existing, host))),
  );
  if (existing.maxClicks !== null) await resetClickCap(c.env, existing.id);
  if (existing.ogImage === "r2") {
    await c.env.LOGO_BUCKET.delete(`og/${existing.id}`).catch(() => {});
  }
  return c.json({ ok: true });
});

export default route;
