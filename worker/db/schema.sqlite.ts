import { sql } from "drizzle-orm";
import {
  sqliteTable,
  text,
  integer,
  index,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type { GeoRule, LinkPage, LinkRule, LinkVariant, ProjectRole, UtmTemplateDTO } from "@shared/types";

// Coalesce a NULL domain (the default short host) to '' so it participates in
// the per-domain unique slug index — SQLite treats NULLs as distinct otherwise.
// Written as a raw expression (no column interpolation) so drizzle-kit emits it
// verbatim in the generated migration.
const DOMAIN_BUCKET = sql`coalesce(domain_id, '')`;

// SQLite (Cloudflare D1) mirror of schema.ts. Same table/column names so the
// query layer is dialect-agnostic; only the column storage types differ
// (uuid→text, timestamptz→unix integer, jsonb→json text, boolean→0/1,
// bigserial→autoincrement integer). `casing: "snake_case"` (set on the drizzle
// client) keeps the on-disk column names identical to the Postgres schema.

const uuid = () => crypto.randomUUID();
const now = () => new Date();

export const users = sqliteTable(
  "users",
  {
    id: text().primaryKey().$defaultFn(uuid),
    email: text().notNull(),
    passwordHash: text().notNull(),
    role: text({ enum: ["user", "admin"] })
      .notNull()
      .default("user"),
    isPrimary: integer({ mode: "boolean" }).notNull().default(false),
    // Two-step sign-in: the shared secret, encrypted with a key that isn't in the
    // database, and whether it has been confirmed with a first code.
    totpSecret: text(),
    totpEnabled: integer({ mode: "boolean" }).notNull().default(false),
    // Last time step accepted, so a code can't be used twice.
    totpLastStep: integer().notNull().default(0),
    // HMACs of the unused recovery codes.
    recoveryCodes: text({ mode: "json" }).$type<string[]>(),
    // Soft delete: purged by cron once the hold window passes.
    deletedAt: integer({ mode: "timestamp" }),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [uniqueIndex("users_email_idx").on(t.email)],
);

// Tombstones for closed accounts (keeps the email unregistrable for a window).
export const deletedAccounts = sqliteTable(
  "deleted_accounts",
  {
    id: text().primaryKey().$defaultFn(uuid),
    email: text().notNull(),
    deletedAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [uniqueIndex("deleted_accounts_email_idx").on(t.email)],
);

export const sessions = sqliteTable(
  "sessions",
  {
    id: text().primaryKey(),
    // Safe identifier for listing/revoking — `id` is the secret token.
    publicId: text().notNull().$defaultFn(uuid),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    browser: text(),
    os: text(),
    deviceType: text(),
    country: text(),
    lastActiveAt: integer({ mode: "timestamp" }),
    expiresAt: integer({ mode: "timestamp" }).notNull(),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [
    uniqueIndex("sessions_public_idx").on(t.publicId),
    index("sessions_user_idx").on(t.userId),
    index("sessions_expires_idx").on(t.expiresAt),
  ],
);

export const links = sqliteTable(
  "links",
  {
    id: text().primaryKey().$defaultFn(uuid),
    slug: text().notNull(),
    destination: text().notNull(),
    // Optional per-OS deep-link targets. When set, the redirect serves the one
    // matching the visitor's platform (else falls back to `destination`).
    iosUrl: text(),
    androidUrl: text(),
    desktopUrl: text(),
    // Optional per-country redirect overrides ([{ country, url }]). When a
    // visitor's country matches, it wins over the per-OS targets and destination.
    geoRules: text({ mode: "json" }).$type<GeoRule[]>(),
    // Optional A/B split ([{ id, url, weight }]). `destination` keeps the
    // remaining share; ids are stable so stats survive a reorder.
    variants: text({ mode: "json" }).$type<LinkVariant[]>(),
    // Conditional destinations (language, time, query…); the first match wins,
    // ahead of country and device routing.
    rules: text({ mode: "json" }).$type<LinkRule[]>(),
    // Pass the short link's query parameters on to the destination.
    forwardQuery: integer({ mode: "boolean" }).notNull().default(false),
    // Totals visible to anyone at `<short link>+`.
    publicStats: integer({ mode: "boolean" }).notNull().default(false),
    // Private note for whoever manages the link.
    note: text(),
    // Hidden from the list, still redirecting.
    archivedAt: integer({ mode: "timestamp" }),
    // A link page (many buttons on one address) instead of a redirect.
    page: text({ mode: "json" }).$type<LinkPage>(),
    // Opens at this time; before it, visitors get the "not open yet" page.
    startsAt: integer({ mode: "timestamp" }),
    // Total human clicks allowed, or null for unlimited (exact, via a DO).
    maxClicks: integer(),
    // Where visitors go once the link has expired or used up its clicks.
    fallbackUrl: text(),
    // Dead-link check (worker/lib/linkHealth.ts). healthStatus 0 = no answer.
    healthCheckedAt: integer({ mode: "timestamp" }),
    healthStatus: integer(),
    healthFails: integer().notNull().default(0),
    isDead: integer({ mode: "boolean" }).notNull().default(false),
    // Optional password gate (PBKDF2 hash). When set, the redirect serves a
    // password prompt instead of forwarding until the visitor unlocks it.
    passwordHash: text(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    projectId: text().references(() => projects.id, { onDelete: "set null" }),
    // Custom domain the back-half lives on; null = default short host.
    domainId: text().references(() => domains.id),
    isActive: integer({ mode: "boolean" }).notNull().default(true),
    expiresAt: integer({ mode: "timestamp" }),
    clickCount: integer().notNull().default(0),
    previewMode: text().notNull().default("off"),
    ogTitle: text(),
    ogDescription: text(),
    ogImage: text(),
    // Saved QR design (a QrCfg JSON) so the studio's choice shows everywhere.
    qrConfig: text({ mode: "json" }),
    // Free-form labels for organising/filtering links (a JSON string array).
    tags: text({ mode: "json" }).$type<string[]>(),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
    updatedAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [
    uniqueIndex("links_domain_slug_idx").on(DOMAIN_BUCKET, t.slug),
    index("links_slug_idx").on(t.slug),
    index("links_user_created_idx").on(t.userId, t.createdAt),
    index("links_project_created_idx").on(t.projectId, t.createdAt),
  ],
);

// Retired back-halves kept alive so old shared links still redirect (Bitly-style).
export const linkAliases = sqliteTable(
  "link_aliases",
  {
    id: text().primaryKey().$defaultFn(uuid),
    linkId: text()
      .notNull()
      .references(() => links.id, { onDelete: "cascade" }),
    domainId: text().references(() => domains.id),
    slug: text().notNull(),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [
    uniqueIndex("link_aliases_domain_slug_idx").on(DOMAIN_BUCKET, t.slug),
    index("link_aliases_slug_idx").on(t.slug),
    index("link_aliases_link_idx").on(t.linkId),
  ],
);

export const projects = sqliteTable(
  "projects",
  {
    id: text().primaryKey().$defaultFn(uuid),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text().notNull(),
    color: text(),
    logo: text(),
    // Default custom domain for new links in this project (null = default host).
    defaultDomainId: text().references(() => domains.id, { onDelete: "set null" }),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [index("projects_user_idx").on(t.userId, t.createdAt)],
);

export const clicks = sqliteTable(
  "clicks",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    linkId: text()
      .notNull()
      .references(() => links.id, { onDelete: "cascade" }),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
    country: text(),
    referrer: text(),
    browser: text(),
    os: text(),
    deviceType: text(),
    ipHash: text(),
    // Bot/automation traffic — kept for auditing, excluded from analytics.
    isBot: integer({ mode: "boolean" }),
    // "qr" when the visit came from a scanned code, null for a plain click.
    source: text(),
    // A/B variant id that served this click; null when the link has no split.
    variant: text(),
  },
  (t) => [
    index("clicks_link_created_idx").on(t.linkId, t.createdAt),
    // Mirrors schema.ts — global analytics filter created_at alone.
    index("clicks_created_idx").on(t.createdAt),
  ],
);

// Hourly click aggregates for "rollup" logging mode (mirrors schema.ts). A
// Durable Object flushes one upserted row per (link, hour, dimensions) instead
// of a row per click, keeping high-traffic installs under D1's write cap.
export const clickRollups = sqliteTable(
  "click_rollups",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    linkId: text()
      .notNull()
      .references(() => links.id, { onDelete: "cascade" }),
    bucket: integer().notNull(), // epoch hour: floor(epochMs / 3,600,000)
    country: text().notNull().default(""),
    referrerDomain: text().notNull().default(""),
    browser: text().notNull().default(""),
    os: text().notNull().default(""),
    deviceType: text().notNull().default(""),
    isBot: integer({ mode: "boolean" }).notNull().default(false),
    source: text().notNull().default(""),
    variant: text().notNull().default(""),
    count: integer().notNull().default(0),
  },
  (t) => [
    uniqueIndex("click_rollups_dims_idx").on(
      t.linkId,
      t.bucket,
      t.country,
      t.referrerDomain,
      t.browser,
      t.os,
      t.deviceType,
      t.isBot,
      t.source,
      t.variant,
    ),
    index("click_rollups_link_bucket_idx").on(t.linkId, t.bucket),
    index("click_rollups_bucket_idx").on(t.bucket),
  ],
);

export const settings = sqliteTable("settings", {
  key: text().primaryKey(),
  value: text({ mode: "json" }).notNull(),
});

export const qrPresets = sqliteTable(
  "qr_presets",
  {
    id: text().primaryKey().$defaultFn(uuid),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text().notNull(),
    config: text({ mode: "json" }).notNull(),
    projectId: text().references(() => projects.id, { onDelete: "cascade" }),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [
    index("qr_presets_user_idx").on(t.userId, t.createdAt),
    index("qr_presets_project_idx").on(t.projectId, t.createdAt),
  ],
);

// Programmatic access tokens (hash-only storage; key shown once at creation).
export const apiKeys = sqliteTable(
  "api_keys",
  {
    id: text().primaryKey().$defaultFn(uuid),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text().notNull(),
    keyHash: text().notNull(),
    prefix: text().notNull(),
    lastUsedAt: integer({ mode: "timestamp" }),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [
    uniqueIndex("api_keys_hash_idx").on(t.keyHash),
    index("api_keys_user_idx").on(t.userId, t.createdAt),
  ],
);

// Outgoing webhooks. The signing secret is encrypted at rest.
export const webhooks = sqliteTable(
  "webhooks",
  {
    id: text().primaryKey().$defaultFn(uuid),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    url: text().notNull(),
    secret: text().notNull(),
    events: text({ mode: "json" }).$type<string[]>().notNull(),
    isActive: integer({ mode: "boolean" }).notNull().default(true),
    failCount: integer().notNull().default(0),
    lastStatus: integer(),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [index("webhooks_user_idx").on(t.userId, t.createdAt)],
);

// Failed deliveries waiting for another try. Successful ones are never stored.
export const webhookDeliveries = sqliteTable(
  "webhook_deliveries",
  {
    id: text().primaryKey(),
    webhookId: text()
      .notNull()
      .references(() => webhooks.id, { onDelete: "cascade" }),
    payload: text().notNull(),
    attempts: integer().notNull().default(1),
    nextAt: integer({ mode: "timestamp" }).notNull(),
  },
  (t) => [index("webhook_deliveries_next_idx").on(t.nextAt)],
);

export const passkeys = sqliteTable(
  "passkeys",
  {
    // The credential id the authenticator chose (base64url).
    id: text().primaryKey(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    name: text().notNull(),
    publicKey: text().notNull(),
    alg: integer().notNull(),
    counter: integer().notNull().default(0),
    lastUsedAt: integer({ mode: "timestamp" }),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [index("passkeys_user_idx").on(t.userId, t.createdAt)],
);

// Human check v3 — see schema.ts for the full commentary. Mirror, same names.
export const humanChallenges = sqliteTable(
  "human_challenges",
  {
    id: text().primaryKey().$defaultFn(uuid),
    refHash: text().notNull(),
    action: text().notNull(),
    hostname: text().notNull(),
    clientKey: text().notNull(),
    // Soft TLS-cohort binding captured at mint (HMAC only, never raw TLS).
    transport: text(),
    mode: text().notNull(),
    status: text().notNull().default("active"), // "active" | "done" | "locked"
    version: integer().notNull().default(0),
    gameIndex: integer().notNull().default(0),
    gamesTotal: integer().notNull().default(0),
    retries: integer().notNull().default(0),
    powDifficulty: integer().notNull().default(0),
    powDone: integer({ mode: "boolean" }).notNull().default(false),
    riskScore: integer().notNull().default(0),
    game: text({ mode: "json" }),
    playedTypes: text({ mode: "json" }).$type<string[]>(),
    issuedAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
    expiresAt: integer({ mode: "timestamp" }).notNull(),
  },
  (t) => [
    uniqueIndex("human_challenges_ref_idx").on(t.refHash),
    index("human_challenges_expires_idx").on(t.expiresAt),
  ],
);

export const humanVerifications = sqliteTable(
  "human_verifications",
  {
    id: text().primaryKey().$defaultFn(uuid),
    tokenHash: text().notNull(),
    challengeId: text().notNull(),
    action: text().notNull(),
    hostname: text().notNull(),
    clientKey: text().notNull(),
    // Soft TLS-cohort carried from the challenge; checked at consume (log only).
    transport: text(),
    issuedAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
    expiresAt: integer({ mode: "timestamp" }).notNull(),
    consumedAt: integer({ mode: "timestamp" }),
  },
  (t) => [
    uniqueIndex("human_verifications_token_idx").on(t.tokenHash),
    index("human_verifications_expires_idx").on(t.expiresAt),
  ],
);

export const domains = sqliteTable(
  "domains",
  {
    id: text().primaryKey().$defaultFn(uuid),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    hostname: text().notNull(),
    status: text().notNull().default("pending"), // "pending" | "verified" | "active"
    verifyToken: text().notNull(),
    verifiedAt: integer({ mode: "timestamp" }),
    cfHostnameId: text(),
    cfRecords: text({ mode: "json" }),
    // Where the bare domain goes, and where unknown addresses on it go.
    rootUrl: text(),
    notFoundUrl: text(),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [
    uniqueIndex("domains_hostname_idx").on(t.hostname),
    index("domains_user_idx").on(t.userId, t.createdAt),
    // Serves the daily cron's stale-domain purge (worker/index.ts): filters by
    // status (NOT IN active/verified) bounded by created_at < cutoff.
    index("domains_status_created_idx").on(t.status, t.createdAt),
  ],
);

// People a project's owner has let in. The owner isn't listed here.
export const projectMembers = sqliteTable(
  "project_members",
  {
    id: text().primaryKey().$defaultFn(uuid),
    projectId: text().notNull().references(() => projects.id, { onDelete: "cascade" }),
    userId: text().notNull().references(() => users.id, { onDelete: "cascade" }),
    role: text().$type<Exclude<ProjectRole, "owner">>().notNull(),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [
    uniqueIndex("project_members_pair_idx").on(t.projectId, t.userId),
    index("project_members_user_idx").on(t.userId),
  ],
);

// One-time invitations. Only the hash of the link's token is stored.
export const projectInvites = sqliteTable(
  "project_invites",
  {
    id: text().primaryKey().$defaultFn(uuid),
    projectId: text().notNull().references(() => projects.id, { onDelete: "cascade" }),
    role: text().$type<Exclude<ProjectRole, "owner">>().notNull(),
    tokenHash: text().notNull(),
    expiresAt: integer({ mode: "timestamp" }).notNull(),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [
    uniqueIndex("project_invites_token_idx").on(t.tokenHash),
    index("project_invites_project_idx").on(t.projectId),
  ],
);

// One-time password reset links, stored as hashes like the invitations.
export const passwordResets = sqliteTable(
  "password_resets",
  {
    tokenHash: text().primaryKey(),
    userId: text().notNull().references(() => users.id, { onDelete: "cascade" }),
    expiresAt: integer({ mode: "timestamp" }).notNull(),
  },
  (t) => [index("password_resets_user_idx").on(t.userId)],
);

// Who changed what on a link. Pruned by the daily cron (setting `historyDays`).
export const linkEvents = sqliteTable(
  "link_events",
  {
    id: integer().primaryKey({ autoIncrement: true }),
    linkId: text().notNull().references(() => links.id, { onDelete: "cascade" }),
    userId: text().references(() => users.id, { onDelete: "set null" }),
    action: text().notNull(),
    fields: text({ mode: "json" }).$type<string[]>().notNull(),
    // Old and new destination, when that changed.
    fromUrl: text(),
    toUrl: text(),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [
    index("link_events_link_idx").on(t.linkId, t.createdAt),
    index("link_events_created_idx").on(t.createdAt),
  ],
);

// Saved sets of UTM parameters.
export const utmTemplates = sqliteTable(
  "utm_templates",
  {
    id: text().primaryKey().$defaultFn(uuid),
    userId: text().notNull().references(() => users.id, { onDelete: "cascade" }),
    name: text().notNull(),
    params: text({ mode: "json" }).$type<UtmTemplateDTO["params"]>().notNull(),
    createdAt: integer({ mode: "timestamp" }).notNull().$defaultFn(now),
  },
  (t) => [index("utm_templates_user_idx").on(t.userId, t.createdAt)],
);
