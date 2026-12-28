import { count } from "drizzle-orm";
import type { DB, DbSchema } from "../db";
import type { AppConfigDTO, BrandCopy } from "@shared/types";
import {
  POOL_GAME_TYPES,
  type GameType,
  type VerificationMode,
} from "@shared/captcha";
import {
  DEFAULT_APP_NAME,
  DEFAULT_BRAND_COLOR,
  DEFAULT_BRAND_COPY,
  DEFAULT_OG_FONT,
  DEFAULT_OG_TEMPLATE,
} from "@shared/defaults";
import { decryptSecret } from "./secret";

export const SETTING_KEYS = {
  registration: "registration_enabled",
  appName: "app_name",
  brandColor: "brand_color",
  logo: "logo_url",
  description: "description",
  ogImage: "og_image_url",
  indexable: "indexable",
  blockedDomains: "blocked_domains",
  extraReserved: "extra_reserved_slugs",
  maxLinksPerUser: "max_links_per_user",
  authRateLimit: "auth_rate_limit",
  createRateLimit: "create_rate_limit",
  maxDomainsPerUser: "max_domains_per_user",
  maxAliasesPerLink: "max_aliases_per_link",
  apiEnabled: "api_enabled",
  apiRateLimit: "api_rate_limit",
  maxApiKeysPerUser: "max_api_keys_per_user",
  mcpEnabled: "mcp_enabled",
  slugLength: "slug_length",
  accountHoldDays: "account_hold_days",
  emailBlockDays: "email_block_days",
  powDifficulty: "pow_difficulty",
  challengeMode: "challenge_mode",
  captchaGames: "captcha_games",
  captchaMinGames: "captcha_min_games",
  captchaMaxGames: "captcha_max_games",
  captchaChallengeTtl: "captcha_challenge_ttl",
  captchaTokenTtl: "captcha_token_ttl",
  captchaMaxRetries: "captcha_max_retries",
  captchaMaxEvents: "captcha_max_events",
  captchaRiskMedium: "captcha_risk_medium",
  captchaRiskHigh: "captcha_risk_high",
  captchaTolerance: "captcha_tolerance",
  captchaCreateLimit: "captcha_create_limit",
  captchaVerifyLimit: "captcha_verify_limit",
  captchaEnforce: "captcha_enforce",
  captchaTransportBind: "captcha_transport_bind",
  captchaReputation: "captcha_reputation",
  captchaRegisterGame: "captcha_register_game",
  cfApiToken: "cf_api_token",
  cfZoneId: "cf_zone_id",
  cfFallbackHost: "cf_fallback_host",
  maxCustomHostnames: "max_custom_hostnames",
  aiAssistantEnabled: "ai_assistant_enabled",
  clickLoggingMode: "click_logging_mode",
  domainUnverifiedDays: "domain_unverified_days",
  clicksRetentionDays: "clicks_retention_days",
  exportMaxRows: "export_max_rows",
  linkHealthEnabled: "link_health_enabled",
  webhooksEnabled: "webhooks_enabled",
  maxProjectMembers: "max_project_members",
  linkPreviewEnabled: "link_preview_enabled",
  notFoundUrl: "not_found_url",
  historyDays: "history_days",
  emailApiKey: "email_api_key",
  emailFrom: "email_from",
  emailDailyLimit: "email_daily_limit",
  maxWebhooksPerUser: "max_webhooks_per_user",
  ogTemplate: "og_template",
  ogFont: "og_font",
  ogLabel: "og_label",
  ogTitle: "og_title",
  ogTagline: "og_tagline",
  ogAccent: "og_accent",
  brandCopy: "brand_copy",
  safetyInterstitial: "safety_interstitial",
  twitterHandle: "twitter_handle",
  setupCompleted: "setup_completed",
} as const;

export async function getAllSettings(
  db: DB,
  schema: DbSchema,
): Promise<Record<string, unknown>> {
  const rows = await db.select().from(schema.settings);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

// In-isolate memo of the settings map for HOT, latency-sensitive read paths
// (the human-check challenge mint runs an INSERT already; skipping the settings
// SELECT halves its DB round-trips). Short TTL so an admin save takes effect
// quickly; setSetting clears it immediately within the same isolate.
let settingsMemo: { map: Record<string, unknown>; until: number } | null = null;
const SETTINGS_MEMO_MS = 8000;

export async function getCachedSettings(
  db: DB,
  schema: DbSchema,
): Promise<Record<string, unknown>> {
  if (settingsMemo && settingsMemo.until > Date.now()) return settingsMemo.map;
  const map = await getAllSettings(db, schema);
  settingsMemo = { map, until: Date.now() + SETTINGS_MEMO_MS };
  return map;
}

/** Drop the memo (called after any write so reads don't serve a stale map). */
function resetSettingsCache(): void {
  settingsMemo = null;
}

export async function setSetting(
  db: DB,
  schema: DbSchema,
  key: string,
  value: unknown,
): Promise<void> {
  const { settings } = schema;
  await db
    .insert(settings)
    .values({ key, value })
    .onConflictDoUpdate({ target: settings.key, set: { value } });
  resetSettingsCache(); // never serve the just-overwritten value from the memo
}

function asString(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

export function appNameFrom(map: Record<string, unknown>): string {
  return asString(map[SETTING_KEYS.appName], DEFAULT_APP_NAME);
}

export function brandColorFrom(map: Record<string, unknown>): string {
  const v = map[SETTING_KEYS.brandColor];
  return typeof v === "string" && /^#[0-9a-fA-F]{6}$/.test(v)
    ? v
    : DEFAULT_BRAND_COLOR;
}

export function logoFrom(map: Record<string, unknown>): string {
  return asString(map[SETTING_KEYS.logo], "");
}

export function descriptionFrom(map: Record<string, unknown>): string {
  return asString(map[SETTING_KEYS.description], "");
}

export function ogImageFrom(map: Record<string, unknown>): string {
  return asString(map[SETTING_KEYS.ogImage], "");
}

export function indexableFrom(map: Record<string, unknown>): boolean {
  return map[SETTING_KEYS.indexable] !== false; // default: indexable
}

export function safetyInterstitialFrom(map: Record<string, unknown>): boolean {
  return map[SETTING_KEYS.safetyInterstitial] === true; // default: off
}

/** The brand's X/Twitter handle for `twitter:site` (e.g. "@acme"). Stored
 *  loosely (with or without a leading @); always returned normalised to "@handle"
 *  or "" when unset, so the meta tag is only emitted when there's a real value. */
export function twitterHandleFrom(map: Record<string, unknown>): string {
  const v = map[SETTING_KEYS.twitterHandle];
  if (typeof v !== "string") return "";
  const h = v.trim().replace(/^@+/, "");
  return h ? `@${h}` : "";
}

/**
 * Resolve the editable brand-page copy: a stored partial override DEEP-MERGED
 * onto DEFAULT_BRAND_COPY, field by field. So an admin can override just one
 * string, missing/new fields always fall back to the centralised default, and a
 * malformed stored value degrades to all defaults. Nothing hardcoded here — the
 * literals live in shared/defaults.ts.
 */
export function brandCopyFrom(map: Record<string, unknown>): BrandCopy {
  const v = map[SETTING_KEYS.brandCopy];
  const o = (typeof v === "object" && v !== null && !Array.isArray(v) ? v : {}) as Record<string, unknown>;
  const d = DEFAULT_BRAND_COPY;
  // Blank / whitespace-only → use the default, so clearing a field in the admin
  // form and saving reverts it to the default instead of rendering empty.
  const pick = (x: unknown, fb: string): string =>
    typeof x === "string" && x.trim() !== "" ? x : fb;
  const sub = (k: string): Record<string, unknown> => {
    const x = o[k];
    return typeof x === "object" && x !== null ? (x as Record<string, unknown>) : {};
  };
  const errIn = sub("errors");
  const oneErr = (k: keyof BrandCopy["errors"]) => {
    const e = typeof errIn[k] === "object" && errIn[k] !== null ? (errIn[k] as Record<string, unknown>) : {};
    return { heading: pick(e.heading, d.errors[k].heading), sub: pick(e.sub, d.errors[k].sub) };
  };
  const pw = sub("password");
  const it = sub("interstitial");
  const sp = sub("support");
  return {
    errors: {
      "not-found": oneErr("not-found"),
      scheduled: oneErr("scheduled"),
      expired: oneErr("expired"),
      disabled: oneErr("disabled"),
      "rate-limited": oneErr("rate-limited"),
      error: oneErr("error"),
    },
    password: {
      heading: pick(pw.heading, d.password.heading),
      sub: pick(pw.sub, d.password.sub),
      label: pick(pw.label, d.password.label),
      button: pick(pw.button, d.password.button),
    },
    interstitial: {
      heading: pick(it.heading, d.interstitial.heading),
      sub: pick(it.sub, d.interstitial.sub),
      leaving: pick(it.leaving, d.interstitial.leaving),
      continue: pick(it.continue, d.interstitial.continue),
    },
    homeCta: pick(o.homeCta, d.homeCta),
    // Support is hidden by default (blank), so a blank here correctly stays blank.
    support: { label: pick(sp.label, d.support.label), url: pick(sp.url, d.support.url) },
  };
}

const OG_TEMPLATE_IDS = [
  "minimal",
  "dark",
  "brand",
  "split",
  "grid",
  "editorial",
  "glow",
  "sidebar",
  "footer",
  "frame",
  "card",
  "mono",
];
export function ogTemplateFrom(map: Record<string, unknown>): string {
  const v = map[SETTING_KEYS.ogTemplate];
  return typeof v === "string" && OG_TEMPLATE_IDS.includes(v) ? v : DEFAULT_OG_TEMPLATE;
}

const OG_FONT_IDS = [
  "ibm-plex-thai",
  "ibm-plex-thai-looped",
  "kanit",
  "noto-sans-thai",
  "sarabun",
];
export function ogFontFrom(map: Record<string, unknown>): string {
  const v = map[SETTING_KEYS.ogFont];
  return typeof v === "string" && OG_FONT_IDS.includes(v) ? v : DEFAULT_OG_FONT;
}

// Social-card identity — configured independently of branding, but each falls
// back to the matching branding value when left blank (raw getters expose the
// stored override for the admin form; the *From getters resolve the fallback).
export function ogLabelRawFrom(map: Record<string, unknown>): string {
  return asString(map[SETTING_KEYS.ogLabel], "");
}
export function ogTitleRawFrom(map: Record<string, unknown>): string {
  return asString(map[SETTING_KEYS.ogTitle], "");
}
export function ogTaglineRawFrom(map: Record<string, unknown>): string {
  return asString(map[SETTING_KEYS.ogTagline], "");
}
export function ogAccentRawFrom(map: Record<string, unknown>): string {
  return asString(map[SETTING_KEYS.ogAccent], "");
}
function ogLabelFrom(map: Record<string, unknown>): string {
  return ogLabelRawFrom(map) || appNameFrom(map);
}
function ogTitleFrom(map: Record<string, unknown>): string {
  return ogTitleRawFrom(map) || appNameFrom(map);
}
function ogTaglineFrom(map: Record<string, unknown>): string {
  return ogTaglineRawFrom(map) || descriptionFrom(map);
}
function ogAccentFrom(map: Record<string, unknown>): string {
  const v = ogAccentRawFrom(map);
  return /^#[0-9a-fA-F]{6}$/.test(v) ? v : brandColorFrom(map);
}

function asStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((v): v is string => typeof v === "string")
    : [];
}

export function blockedDomainsFrom(map: Record<string, unknown>): string[] {
  return asStringArray(map[SETTING_KEYS.blockedDomains]);
}

export function extraReservedFrom(map: Record<string, unknown>): string[] {
  return asStringArray(map[SETTING_KEYS.extraReserved]);
}

export function maxLinksPerUserFrom(map: Record<string, unknown>): number {
  const v = map[SETTING_KEYS.maxLinksPerUser];
  return typeof v === "number" && v > 0 ? Math.floor(v) : 0; // 0 = unlimited
}

/** A non-negative integer setting with a default (and a 0-allowed floor). */
function asCount(value: unknown, fallback: number): number {
  return typeof value === "number" && value >= 0 ? Math.floor(value) : fallback;
}

// --- Abuse limits (all admin-configurable; 0 disables the limit) -------------

/** Login/registration attempts allowed per IP per 15-minute window. */
export function authRateLimitFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.authRateLimit], 10);
}

/** New links a single user may create per hour. */
export function createRateLimitFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.createRateLimit], 60);
}

/** Custom domains a single user may add. */
export function maxDomainsPerUserFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.maxDomainsPerUser], 10);
}

/** Days of raw click rows to keep; a daily cron purges older ones to bound the
 *  clicks table (the only table that grows with traffic). 0 = keep forever.
 *  All-time totals survive purges via the denormalized links.click_count. */
export function clicksRetentionDaysFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.clicksRetentionDays], 0);
}

/** "+" after a short link shows where it goes. On unless an admin turned it off. */
export function linkPreviewEnabledFrom(map: Record<string, unknown>): boolean {
  return map[SETTING_KEYS.linkPreviewEnabled] !== false;
}
/** Where unknown short links on the main address go; "" = the not-found page. */
export function notFoundUrlFrom(map: Record<string, unknown>): string {
  const v = map[SETTING_KEYS.notFoundUrl];
  return typeof v === "string" ? v : "";
}
export function historyDaysFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.historyDays], 365);
}

/** Max rows a single analytics CSV export may return (0 = export disabled). The
 *  default fits the Workers FREE 10ms-CPU budget; raising it well past ~10k is
 *  only safe on Workers Paid (more CPU to format the rows). */
/** Hourly dead-link check. Off by default: it makes outgoing requests. */
export function linkHealthEnabledFrom(map: Record<string, unknown>): boolean {
  return map[SETTING_KEYS.linkHealthEnabled] === true;
}
export function maxProjectMembersFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.maxProjectMembers], 10);
}
export function emailFromFrom(map: Record<string, unknown>): string {
  return asString(map[SETTING_KEYS.emailFrom], "");
}
/** Default leaves a little of Resend's free 100 a day for other uses. */
export function emailDailyLimitFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.emailDailyLimit], 90);
}
export function emailReadyFrom(map: Record<string, unknown>): boolean {
  return Boolean(map[SETTING_KEYS.emailApiKey]) && emailFromFrom(map) !== "" && emailDailyLimitFrom(map) > 0;
}
export function webhooksEnabledFrom(map: Record<string, unknown>): boolean {
  return map[SETTING_KEYS.webhooksEnabled] !== false;
}
export function maxWebhooksPerUserFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.maxWebhooksPerUser], 5);
}

export function exportMaxRowsFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.exportMaxRows], 10_000);
}

/** How many times a link's back-half may be changed (each change retires the old
 *  one to a still-working alias). 0 = unlimited. */
export function maxAliasesPerLinkFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.maxAliasesPerLink], 5);
}

// --- Public API (all admin-configurable) -------------------------------------

/** Master switch for the public API (bearer keys). Default: on. */
export function apiEnabledFrom(map: Record<string, unknown>): boolean {
  return map[SETTING_KEYS.apiEnabled] !== false;
}

/** Public-API requests allowed per key per minute. 0 = unlimited. */
export function apiRateLimitFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.apiRateLimit], 120);
}

/** API keys a single member may hold. 0 = unlimited. */
export function maxApiKeysPerUserFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.maxApiKeysPerUser], 10);
}

/** MCP server (AI-agent transport) — rides under the public-API master switch. */
export function mcpEnabledFrom(map: Record<string, unknown>): boolean {
  return map[SETTING_KEYS.mcpEnabled] !== false;
}

/** Days a closed account is held (soft-deleted) before the cron purges it. */
export function accountHoldDaysFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.accountHoldDays], 180);
}

/** Days after the purge during which the email still can't register again. */
export function emailBlockDaysFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.emailBlockDays], 180);
}

/** Sign-up bot deterrence: leading zero bits the browser's proof-of-work hash
 *  must have. 0 disables. The base is deliberately modest (≈65k hashes ≈ tens
 *  of ms in the Web Worker solver) so a real user — who never fails — barely
 *  waits; every failed attempt escalates this by +1 bit (×2 cost) per the
 *  adaptive layer, so grinding bots are the ones that pay. Self-hosted by
 *  design — no third-party challenge service. */
export function powDifficultyFrom(map: Record<string, unknown>): number {
  const v = map[SETTING_KEYS.powDifficulty];
  const n = typeof v === "number" ? Math.floor(v) : 16;
  return Math.min(26, Math.max(0, n));
}

/** Human check on sign-in AND sign-up. v3 modes, with the v2 values that may
 *  still sit in the settings table mapped onto them (off→disabled,
 *  game→game-only) so existing installs keep their behavior untouched. */
export function challengeModeFrom(map: Record<string, unknown>): VerificationMode {
  const v = map[SETTING_KEYS.challengeMode];
  if (v === "off") return "disabled"; // legacy v2 value
  if (v === "game" || v === "forced-game") return "game-only"; // legacy values
  if (v === "disabled" || v === "invisible" || v === "game-only") return v;
  // Default to invisible-first (Turnstile-style): now that the no-game path
  // scores the passive automation probe, most humans pass with zero UI and only
  // risky sessions ever see a game. Admins can still pick game-only/disabled.
  return "invisible";
}

// --- Human check v3 (interactive game CAPTCHA) --------------------------------
// Every knob is an admin setting; nothing about the check is hardcoded.

// The pool only decides warm-ups: whatever is in it, the last game before a token
// is the motion game (see finalPool). The other games put their answer in the
// payload, so they are off unless an admin wants a longer check.
const DEFAULT_GAMES: GameType[] = ["motion-tap"];

/** Which VISUAL games the pool may serve. Unknown/non-pool entries (e.g. the
 *  accessible `key-count`, which is never in the rotation) are dropped; an empty
 *  or missing list falls back to the simple default set. */
export function captchaGamesFrom(map: Record<string, unknown>): GameType[] {
  const v = map[SETTING_KEYS.captchaGames];
  const valid = Array.isArray(v)
    ? (v.filter(
        (g): g is GameType =>
          typeof g === "string" && (POOL_GAME_TYPES as readonly string[]).includes(g),
      ) as GameType[])
    : [];
  return valid.length > 0 ? valid : [...DEFAULT_GAMES];
}

function clampInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = typeof value === "number" ? Math.floor(value) : fallback;
  return Math.min(max, Math.max(min, n));
}

/** Games per challenge in forced-game mode (floor; risk can add up to max). */
export function captchaMinGamesFrom(map: Record<string, unknown>): number {
  return clampInt(map[SETTING_KEYS.captchaMinGames], 1, 1, 3);
}

export function captchaMaxGamesFrom(map: Record<string, unknown>): number {
  const min = captchaMinGamesFrom(map);
  return clampInt(map[SETTING_KEYS.captchaMaxGames], Math.max(2, min), min, 3);
}

/** Seconds a challenge stays playable. Short on purpose — staleness is a core
 *  screenshot/replay defense. */
export function captchaChallengeTtlFrom(map: Record<string, unknown>): number {
  return clampInt(map[SETTING_KEYS.captchaChallengeTtl], 120, 30, 600);
}

/** Seconds a verification token stays redeemable (single-use either way). */
export function captchaTokenTtlFrom(map: Record<string, unknown>): number {
  return clampInt(map[SETTING_KEYS.captchaTokenTtl], 300, 60, 900);
}

/** Wrong-answer retries before a challenge locks (each retry = fresh layout). */
export function captchaMaxRetriesFrom(map: Record<string, unknown>): number {
  return clampInt(map[SETTING_KEYS.captchaMaxRetries], 3, 1, 10);
}

/** Interaction events accepted per submit (cost + flooding cap). */
export function captchaMaxEventsFrom(map: Record<string, unknown>): number {
  return clampInt(map[SETTING_KEYS.captchaMaxEvents], 300, 50, 1000);
}

/** Risk score from which a submit gets logged for review. */
export function captchaRiskMediumFrom(map: Record<string, unknown>): number {
  return clampInt(map[SETTING_KEYS.captchaRiskMedium], 30, 1, 100);
}

/** Risk score from which a submit is rejected (counts as a failed attempt). */
export function captchaRiskHighFrom(map: Record<string, unknown>): number {
  return clampInt(map[SETTING_KEYS.captchaRiskHigh], 60, 1, 100);
}

type CaptchaTolerance = "lenient" | "standard" | "strict";

/** Geometry forgiveness for shaky hands / coarse touch. */
export function captchaToleranceFrom(
  map: Record<string, unknown>,
): CaptchaTolerance {
  const v = map[SETTING_KEYS.captchaTolerance];
  // Default LENIENT: this is a public link shortener whose audience includes
  // older / less dexterous users, and the captcha's security never rested on
  // tight geometry — it's the PoW economics + single-use + interaction risk +
  // bindings (see docs/human-check-v3.md). An admin can still pick strict.
  return v === "lenient" || v === "strict" || v === "standard" ? v : "lenient";
}

const TOLERANCE_MULT: Record<CaptchaTolerance, number> = {
  lenient: 1.3,
  standard: 1.0,
  strict: 0.8,
};

/** Challenge mints allowed per IP per minute (0 = unlimited). */
export function captchaCreateLimitFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.captchaCreateLimit], 10);
}

/** Verify submits allowed per IP per minute (0 = unlimited). */
export function captchaVerifyLimitFrom(map: Record<string, unknown>): number {
  return asCount(map[SETTING_KEYS.captchaVerifyLimit], 30);
}

/** Enforce the risk score, or run in SHADOW mode. Default on (enforce). When
 *  off, a high risk score is logged but never blocks — so an admin can watch the
 *  numbers on real traffic and tune the thresholds before turning on blocking,
 *  which is how you keep false-positives at zero. The game itself is still
 *  required either way (shadow disables only the behavioral-risk block). */
export function captchaEnforceFrom(map: Record<string, unknown>): boolean {
  return map[SETTING_KEYS.captchaEnforce] !== false;
}

/** Soft TLS-cohort transport binding (Phase D). Default on. When on, a shift in
 *  the connection's TLS fingerprint between mint and verify/consume adds a small
 *  capped risk signal — it never hard-blocks. Off makes the layer fully inert. */
export function captchaTransportBindFrom(map: Record<string, unknown>): boolean {
  return map[SETTING_KEYS.captchaTransportBind] !== false;
}

/** Abuse reputation feeds the risk engine (Phase E). Default on. Recent per-IP /
 *  per-ASN check failures add a small capped risk so a grinding offender is
 *  blocked sooner. A real user (zero failures) scores zero. Off = inert. */
/** Invisible mode: still ask for one game on sign-up. Default on. */
export function captchaRegisterGameFrom(map: Record<string, unknown>): boolean {
  return map[SETTING_KEYS.captchaRegisterGame] !== false;
}

export function captchaReputationFrom(map: Record<string, unknown>): boolean {
  return map[SETTING_KEYS.captchaReputation] !== false;
}

/** Everything the challenge engine needs, resolved in one place. */
export interface CaptchaConfig {
  mode: VerificationMode;
  games: GameType[];
  minGames: number;
  maxGames: number;
  challengeTtlSec: number;
  tokenTtlSec: number;
  maxRetries: number;
  maxEvents: number;
  riskMedium: number;
  riskHigh: number;
  toleranceMult: number;
  createLimit: number;
  verifyLimit: number;
  enforce: boolean;
  transportBind: boolean;
  reputation: boolean;
  registerGame: boolean;
}

export function captchaConfigFrom(map: Record<string, unknown>): CaptchaConfig {
  const riskMedium = captchaRiskMediumFrom(map);
  return {
    mode: challengeModeFrom(map),
    games: captchaGamesFrom(map),
    minGames: captchaMinGamesFrom(map),
    maxGames: captchaMaxGamesFrom(map),
    challengeTtlSec: captchaChallengeTtlFrom(map),
    tokenTtlSec: captchaTokenTtlFrom(map),
    maxRetries: captchaMaxRetriesFrom(map),
    maxEvents: captchaMaxEventsFrom(map),
    riskMedium,
    // High must sit at or above medium whatever the admin typed, or the tiers
    // (≥medium → a game, ≥high → block) would be incoherent.
    riskHigh: Math.max(captchaRiskHighFrom(map), riskMedium),
    toleranceMult: TOLERANCE_MULT[captchaToleranceFrom(map)],
    createLimit: captchaCreateLimitFrom(map),
    verifyLimit: captchaVerifyLimitFrom(map),
    enforce: captchaEnforceFrom(map),
    transportBind: captchaTransportBindFrom(map),
    reputation: captchaReputationFrom(map),
    registerGame: captchaRegisterGameFrom(map),
  };
}

/** Length of auto-generated back-halves (server defaults + editor suggestions),
 *  clamped to the slug rules (3–32). */
export function slugLengthFrom(map: Record<string, unknown>): number {
  const v = map[SETTING_KEYS.slugLength];
  const n = typeof v === "number" ? Math.floor(v) : 6;
  return Math.min(32, Math.max(3, n));
}

export interface SaasConfig {
  token: string;
  zoneId: string;
  fallbackHost: string;
}

/** Cloudflare-for-SaaS config, read from settings (configured via /admin — no
 *  env vars). Returns null unless a token + zone id are present. Fallback host
 *  defaults to the app's own host. */
export async function saasConfigFrom(
  map: Record<string, unknown>,
  appUrl: string,
  secret: string,
): Promise<SaasConfig | null> {
  const stored = asString(map[SETTING_KEYS.cfApiToken], "");
  const zoneId = asString(map[SETTING_KEYS.cfZoneId], "");
  if (!stored || !zoneId) return null;
  // The token is encrypted at rest (see encryptSecret); decrypt with the env
  // secret. A blank result means corrupt/undecryptable → treat SaaS as unset.
  const token = await decryptSecret(stored, secret);
  if (!token) return null;
  let fallbackHost = asString(map[SETTING_KEYS.cfFallbackHost], "");
  if (!fallbackHost) {
    try {
      fallbackHost = new URL(appUrl).host;
    } catch {
      fallbackHost = "";
    }
  }
  return { token, zoneId, fallbackHost };
}

export function cfZoneIdFrom(map: Record<string, unknown>): string {
  return asString(map[SETTING_KEYS.cfZoneId], "");
}

export function cfFallbackHostFrom(map: Record<string, unknown>): string {
  return asString(map[SETTING_KEYS.cfFallbackHost], "");
}

/** Global safety cap on Cloudflare-for-SaaS custom hostnames (a cost guard — the
 *  free tier is 100 hostnames, then ~$0.10 each/month). The SaaS add path refuses
 *  to create a new custom hostname once the total reaches this. Default 95 — a
 *  safety buffer under the 100 free tier; 0 = unlimited (you accept charges). */
export function maxCustomHostnamesFrom(map: Record<string, unknown>): number {
  const v = map[SETTING_KEYS.maxCustomHostnames];
  return typeof v === "number" && v >= 0 ? Math.floor(v) : 95;
}

/** How clicks are recorded. "raw" (default) inserts one row per click — exact,
 *  granular, fine for normal traffic. "rollup" batches counts through a Durable
 *  Object that flushes hourly aggregates to `click_rollups`, so a high-traffic
 *  install stays under D1's daily rows-written cap (no per-click DB write). Only
 *  takes effect on D1; Postgres always uses raw. */
export function clickLoggingModeFrom(map: Record<string, unknown>): "raw" | "rollup" {
  return map[SETTING_KEYS.clickLoggingMode] === "rollup" ? "rollup" : "raw";
}

/** Whether the opt-in AI link assistant (slug + social-card suggestions) is on.
 *  Default true; the endpoint still degrades to the offline optimizer when the
 *  Workers AI binding is absent or the daily cap is hit. */
export function aiAssistantEnabledFrom(map: Record<string, unknown>): boolean {
  return map[SETTING_KEYS.aiAssistantEnabled] !== false;
}

/** Days an unverified custom domain is kept before the cron removes it.
 *  Default 90; 0 disables auto-removal. */
export function domainUnverifiedDaysFrom(map: Record<string, unknown>): number {
  const v = map[SETTING_KEYS.domainUnverifiedDays];
  return typeof v === "number" && v >= 0 ? Math.floor(v) : 90;
}

export function cfConfiguredFrom(map: Record<string, unknown>): boolean {
  return Boolean(
    asString(map[SETTING_KEYS.cfApiToken], "") &&
      asString(map[SETTING_KEYS.cfZoneId], ""),
  );
}

/** True if `destination`'s host is on the blocked list (exact or subdomain). */
export function isBlockedDestination(
  destination: string,
  blocked: string[],
): boolean {
  if (blocked.length === 0) return false;
  let host: string;
  try {
    // Strip trailing dot(s) ("evil.com." -> "evil.com") so a fully-qualified
    // hostname can't slip past the blocklist. new URL() also lowercases and
    // punycode-encodes IDN hosts, so the compared host is always ASCII.
    host = new URL(destination).hostname.toLowerCase().replace(/\.+$/, "");
  } catch {
    return false;
  }
  return blocked.some((d) => {
    let dom = d.trim().toLowerCase().replace(/^\*?\.?/, "").replace(/\.+$/, "");
    if (dom === "") return false;
    // Normalize IDN entries to punycode so a Unicode blocklist entry still
    // matches new URL()'s ASCII (punycode) destination host, and vice versa.
    try {
      // Strip AFTER IDNA conversion too: Unicode dot separators (U+3002/FF0E/FF61)
      // only become ASCII dots here, so a trailing one would re-appear and break
      // the match against the (dot-stripped) destination host.
      dom = new URL(`https://${dom}`).hostname.replace(/\.+$/, "");
    } catch {
      // Not a parseable host — compare it literally.
    }
    return host === dom || host.endsWith(`.${dom}`);
  });
}

/** Public, unauthenticated app config used by the SPA at startup. */
export async function getPublicConfig(
  db: DB,
  schema: DbSchema,
  appUrl: string,
): Promise<AppConfigDTO> {
  const map = await getAllSettings(db, schema);

  let needsSetup = map[SETTING_KEYS.setupCompleted] !== true;
  if (needsSetup) {
    const [row] = await db.select({ c: count() }).from(schema.users);
    needsSetup = Number(row?.c ?? 0) === 0;
  }

  // The canonical public origin for display and docs comes from APP_URL — the
  // single source of truth, set at deploy alongside the Worker route. (Never a
  // dev host; the client only ever displays this server-provided origin.)
  const appOrigin = appUrl.replace(/\/+$/, "");
  let appHost = "";
  try {
    appHost = new URL(appOrigin).host;
  } catch {
    appHost = "";
  }

  return {
    needsSetup,
    appName: appNameFrom(map),
    // Display host for short links: the admin setting, else the app's own host.
    shortDomain: appHost,
    appOrigin,
    brandColor: brandColorFrom(map),
    logoUrl: logoFrom(map),
    description: descriptionFrom(map),
    indexable: indexableFrom(map),
    registrationEnabled: map[SETTING_KEYS.registration] === true,
    ogTemplate: ogTemplateFrom(map),
    ogFont: ogFontFrom(map),
    ogLabel: ogLabelFrom(map),
    ogTitle: ogTitleFrom(map),
    ogTagline: ogTaglineFrom(map),
    ogAccent: ogAccentFrom(map),
    domainUnverifiedDays: domainUnverifiedDaysFrom(map),
    apiEnabled: apiEnabledFrom(map),
    mcpEnabled: mcpEnabledFrom(map),
    slugLength: slugLengthFrom(map),
    // Human check (sign-in & sign-up): mode + proof-of-work difficulty.
    challengeMode: challengeModeFrom(map),
    powDifficulty: powDifficultyFrom(map),
    brandCopy: brandCopyFrom(map),
    passwordResetEnabled: emailReadyFrom(map),
    safetyInterstitial: safetyInterstitialFrom(map),
    linkPreviewEnabled: linkPreviewEnabledFrom(map),
    notFoundUrl: notFoundUrlFrom(map),
  };
}
