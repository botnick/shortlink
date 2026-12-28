// Shared DTOs between the Worker API and the React client.

import type { GameType, VerificationMode } from "./captcha";

export type Role = "user" | "admin";

export interface UserDTO {
  id: string;
  email: string;
  role: Role;
}

export type PreviewMode = "off" | "custom" | "destination";

/** A per-country redirect override. `country` is an uppercase ISO-3166 alpha-2
 *  code; visitors from that country are sent to `url`. Takes precedence over the
 *  per-OS deep links and the default `destination`. */
export interface GeoRule {
  country: string;
  url: string;
}

/** One extra A/B destination. `weight` is the percent of visitors it gets; the
 *  link's own `destination` keeps whatever is left of 100. */
export interface LinkVariant {
  id: string;
  url: string;
  weight: number;
}

export const WEBHOOK_EVENTS = [
  "link.created",
  "link.updated",
  "link.deleted",
  "link.clicked",
  "link.limit_reached",
  "link.dead",
  "link.recovered",
  "summary.weekly",
] as const;
/** `webhook.test` is only ever sent by the "Send test" button. */
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number] | "webhook.test";

export interface WebhookDTO {
  id: string;
  url: string;
  events: string[];
  isActive: boolean;
  failCount: number;
  lastStatus: number | null;
  createdAt: string;
}

export interface PasskeyDTO {
  id: string;
  name: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface SecurityDTO {
  totpEnabled: boolean;
  recoveryCodesLeft: number;
  passkeys: PasskeyDTO[];
}

/** What a QR code should encode: the short link, marked so a scan can be told
 *  apart from a click. The marker never reaches the destination. */
export function qrTarget(shortUrl: string): string {
  return `${shortUrl}?qr=1`;
}

/** Variant id recorded for visitors who got the link's own `destination`. */
export const MAIN_VARIANT = "main";

/** Send matching visitors somewhere else. Every condition that is set must match;
 *  the first matching rule wins, ahead of country and device routing. */
export interface LinkRule {
  url: string;
  /** ISO-3166 alpha-2 codes; any of them. */
  countries?: string[];
  devices?: ("ios" | "android" | "desktop")[];
  /** Lowercase; "th" matches th-TH too. Only the browser's first choice counts. */
  languages?: string[];
  /** A parameter in the short link's own query; an empty value matches any. */
  query?: { key: string; value: string };
  /** Local time in the IANA zone `tz`: "HH:MM" from (included) to (excluded), on
   *  `days` (0 = Sunday). A `from` later than `to` runs past midnight. */
  time?: { from?: string; to?: string; days?: number[]; tz: string };
}

export const MAX_RULES = 10;

/** One line on a link page. `id` is stable so its taps survive a reorder. */
export interface PageItem {
  id: string;
  label: string;
  /** "" for a heading or a text. */
  url: string;
  /** Absent = a button. */
  kind?: "heading" | "text";
}

/** Details behind a page's "save contact" button (a vCard). */
export interface PageContact {
  /** The button's text. */
  label: string;
  name: string;
  org?: string;
  phone?: string;
  email?: string;
}

/** The item id used for the "save contact" button. */
export const CONTACT_ITEM = "contact";

/** A page of buttons shown at a short link instead of redirecting. */
export interface LinkPage {
  title: string;
  bio: string;
  theme: "auto" | "light" | "dark";
  /** Button color, #rrggbb. */
  color: string;
  items: PageItem[];
  contact?: PageContact;
}

export const MAX_PAGE_ITEMS = 25;

/** What someone may do in a project. Viewers see links and stats only. */
export type ProjectRole = "owner" | "editor" | "viewer";

export interface ProjectMemberDTO {
  userId: string;
  email: string;
  role: Exclude<ProjectRole, "owner">;
}

export interface ProjectInviteDTO {
  id: string;
  role: Exclude<ProjectRole, "owner">;
  expiresAt: string;
}

export interface ProjectTeamDTO {
  members: ProjectMemberDTO[];
  invites: ProjectInviteDTO[];
  /** Most people one project can have besides its owner; 0 = sharing is off. */
  limit: number;
}

export interface LinkDTO {
  id: string;
  slug: string;
  shortUrl: string;
  destination: string;
  /** Optional per-OS deep-link targets; null = use `destination`. */
  iosUrl: string | null;
  androidUrl: string | null;
  desktopUrl: string | null;
  /** Per-country redirect overrides (take precedence over OS routing). */
  geoRules: GeoRule[];
  /** Extra A/B destinations; empty = no split test. */
  variants: LinkVariant[];
  /** Conditional destinations, checked before country and device routing. */
  rules: LinkRule[];
  /** Pass the short link's query parameters on to the destination. */
  forwardQuery: boolean;
  /** Anyone can see this link's totals at `<short link>+`. */
  publicStats: boolean;
  /** Private note, shown only to people who can see the link here. */
  note: string | null;
  /** Hidden from the list; still redirects. */
  archived: boolean;
  /** Set when this link shows a page of buttons instead of redirecting. */
  page: LinkPage | null;
  /** False for a viewer in someone else's project. */
  canEdit: boolean;
  /** ISO time the link opens, or null when it is open already. */
  startsAt: string | null;
  /** Total human clicks allowed, or null for unlimited. */
  maxClicks: number | null;
  /** Where visitors go after expiry or the click limit; null = the notice page. */
  fallbackUrl: string | null;
  /** Last dead-link check, or null when it hasn't been checked. `status` is the
   *  HTTP code, 0 when nothing answered. */
  health: { dead: boolean; status: number; checkedAt: string } | null;
  isActive: boolean;
  expiresAt: string | null;
  clickCount: number;
  previewMode: PreviewMode;
  ogTitle: string | null;
  ogDescription: string | null;
  ogImage: string | null;
  projectId: string | null;
  /** The custom domain id this back-half lives on, or null for the default host. */
  domainId: string | null;
  /** The hostname for `domainId` (e.g. go.brand.com), or null for the default host. */
  domain: string | null;
  /** true when a password gate is set (the password itself is never returned) */
  hasPassword: boolean;
  /** the saved QR design (a QrCfg), or null to use the default */
  qrConfig: Record<string, unknown> | null;
  /** free-form labels for organising/filtering */
  tags: string[];
  createdAt: string;
}

export interface LinkListDTO {
  links: LinkDTO[];
  nextCursor: string | null;
}

/** A retired back-half that still redirects to the link (edit history). */
export interface LinkAliasDTO {
  id: string;
  slug: string;
  domain: string | null;
  shortUrl: string;
  createdAt: string;
}

/** One change to a link: who did it and which settings it touched. */
export interface LinkEventDTO {
  action: "updated" | "paused" | "activated" | "archived" | "restored" | "moved" | "tagged";
  fields: string[];
  /** Set when the destination changed. */
  from: string | null;
  to: string | null;
  by: string | null;
  at: string;
}

export interface UtmTemplateDTO {
  id: string;
  name: string;
  params: Partial<Record<"source" | "medium" | "campaign" | "term" | "content", string>>;
}

export interface LinkAliasListDTO {
  aliases: LinkAliasDTO[];
}

export interface BulkImportResultDTO {
  created: LinkDTO[];
  errors: { index: number; destination: string; reason: string }[];
}

/** One recent (human) click, for the live activity feed. */
export interface ActivityItemDTO {
  at: string;
  country: string | null;
  browser: string | null;
  os: string | null;
  deviceType: string | null;
  referrer: string | null;
  source: string | null;
}

export interface ActivityDTO {
  items: ActivityItemDTO[];
}

export interface ProjectDTO {
  id: string;
  name: string;
  /** Brand presets for this project — null inherits the global brand. */
  color: string | null;
  logo: string | null;
  /** Default custom domain for new links in this project (null = default host). */
  defaultDomainId: string | null;
  linkCount: number;
  isDefault: boolean;
  /** Your role; anything but "owner" means it was shared with you. */
  role: ProjectRole;
  /** Who it belongs to, or null when it's yours. */
  ownerEmail: string | null;
  createdAt: string;
}

export interface ProjectListDTO {
  projects: ProjectDTO[];
  defaultProjectId: string;
}

export interface TimePoint {
  day: string;
  count: number;
}

export interface NameCount {
  name: string;
  count: number;
}

export interface StatsWindows {
  last24h: number;
  last7d: number;
  last30d: number;
  allTime: number;
}

export interface StatsDTO {
  range: string;
  /** Time-series bucket size: hourly for the 24h view, daily otherwise. */
  granularity: "hour" | "day";
  createdAt: string;
  /** Clicks in the period just before this one; null for "all". */
  previousClicks: number | null;
  /** Clicks per weekday (0 = Sunday) and hour, both in UTC. */
  heatmap: { day: number; hour: number; count: number }[];
  totalClicks: number;
  uniqueVisitors: number;
  /** False in rollup logging mode — aggregates don't carry per-visitor hashes,
   *  so unique counts aren't available (show "—" instead of 0). Absent = true. */
  uniquesTracked?: boolean;
  windows: StatsWindows;
  bestDay: { day: string; count: number } | null;
  /** Visits that came from a scanned QR code (part of totalClicks). */
  qrScans: number;
  /** Human visits per A/B variant id; empty when nothing was split. */
  variants: NameCount[];
  /** Taps per button id on a link page (not part of totalClicks). */
  taps: NameCount[];
  directClicks: number;
  referrerClicks: number;
  /** Automated traffic (crawlers/monitors/CLIs) filtered out of the numbers above. */
  botClicks: number;
  timeseries: TimePoint[];
  countries: NameCount[];
  referrers: NameCount[];
  devices: NameCount[];
  browsers: NameCount[];
  os: NameCount[];
}

export interface AdminUserDTO {
  id: string;
  email: string;
  role: Role;
  isPrimary: boolean;
  createdAt: string;
  linkCount: number;
}

export interface AdminUserListDTO {
  users: AdminUserDTO[];
  nextCursor: string | null;
  total: number;
}

export interface AdminLinkDTO {
  id: string;
  slug: string;
  shortUrl: string;
  destination: string;
  isActive: boolean;
  clickCount: number;
  createdAt: string;
  ownerEmail: string;
  projectName: string | null;
  /** Custom domain hostname this link lives on, or null for the default host. */
  domain: string | null;
}

export interface AdminLinkListDTO {
  links: AdminLinkDTO[];
  nextCursor: string | null;
  total: number;
}

export interface AdminDomainDTO {
  id: string;
  hostname: string;
  status: string;
  ownerEmail: string;
  verifiedAt: string | null;
  createdAt: string;
}

export interface AdminDomainListDTO {
  domains: AdminDomainDTO[];
  nextCursor: string | null;
  total: number;
}

export interface AdminAnalyticsDTO {
  range: string;
  granularity: "hour" | "day";
  totalClicks: number;
  uniqueVisitors: number;
  /** False in rollup logging mode (unique counts unavailable). Absent = true. */
  uniquesTracked?: boolean;
  timeseries: TimePoint[];
  countries: NameCount[];
  referrers: NameCount[];
  devices: NameCount[];
  browsers: NameCount[];
  os: NameCount[];
  topLinks: { id: string; slug: string; clickCount: number; ownerEmail: string }[];
}

export interface AdminOverviewDTO {
  totals: {
    links: number;
    clicks: number;
    users: number;
    activeLinks: number;
  };
  clicks7d: number;
  newLinks7d: number;
  topLinks: { id: string; slug: string; clickCount: number; ownerEmail: string }[];
  timeseries: TimePoint[];
  dbDriver: "postgres" | "sqlite";
}

/** One branded page's copy (heading + supporting line). */
export interface BrandPageCopy {
  heading: string;
  sub: string;
}

/**
 * Every editable string on the worker-served no-JS branded pages. Admin-settable
 * (one `brand_copy` object setting); defaults live in shared/defaults.ts. Nothing
 * is hardcoded in the renderers — they read from here.
 */
export interface BrandCopy {
  errors: {
    "not-found": BrandPageCopy;
    scheduled: BrandPageCopy;
    expired: BrandPageCopy;
    disabled: BrandPageCopy;
    "rate-limited": BrandPageCopy;
    error: BrandPageCopy;
  };
  password: { heading: string; sub: string; label: string; button: string };
  /** Link-safety interstitial (shown only when the admin enables it). */
  interstitial: { heading: string; sub: string; leaving: string; continue: string };
  /** Label of the "go home" button on the error pages. */
  homeCta: string;
  /** Optional support link shown in the footer (blank url = hidden). */
  support: { label: string; url: string };
}

export interface SettingsDTO {
  registrationEnabled: boolean;
  appName: string;
  brandColor: string;
  logoUrl: string;
  description: string;
  ogImageUrl: string;
  indexable: boolean;
  /** X/Twitter handle for the `twitter:site` card tag ("@handle" or ""). */
  twitterHandle: string;
  blockedDomains: string[];
  extraReserved: string[];
  maxLinksPerUser: number;
  /** Abuse limits (0 = disabled). */
  authRateLimit: number;
  createRateLimit: number;
  maxDomainsPerUser: number;
  maxAliasesPerLink: number;
  /** Public API (bearer keys). */
  apiEnabled: boolean;
  apiRateLimit: number;
  maxApiKeysPerUser: number;
  /** MCP server for AI agents (rides under the API master switch). */
  mcpEnabled: boolean;
  /** Length of auto-generated back-halves (3–32). */
  slugLength: number;
  /** Closed accounts: days held before purge, then extra days the email stays blocked. */
  accountHoldDays: number;
  emailBlockDays: number;
  /** Human check (sign-in & sign-up): disabled | invisible | game-only | forced-game. */
  challengeMode: VerificationMode;
  /** Proof-of-work difficulty in bits (0 = off, ~18–20 recommended). */
  powDifficulty: number;
  /** Human check v3 — every knob of the interactive game CAPTCHA. */
  captchaGames: GameType[];
  captchaMinGames: number;
  captchaMaxGames: number;
  captchaChallengeTtl: number;
  captchaTokenTtl: number;
  captchaMaxRetries: number;
  captchaMaxEvents: number;
  captchaRiskMedium: number;
  captchaRiskHigh: number;
  captchaTolerance: "lenient" | "standard" | "strict";
  captchaCreateLimit: number;
  captchaVerifyLimit: number;
  /** Enforce the risk block, or run in shadow mode (log-only) to tune. */
  captchaEnforce: boolean;
  /** Soft TLS-cohort transport binding (request.cf). Off makes it fully inert. */
  captchaTransportBind: boolean;
  /** Abuse reputation (recent per-IP/ASN failures) feeds the risk engine. */
  captchaReputation: boolean;
  /** Invisible mode still asks for one game on sign-up. */
  captchaRegisterGame: boolean;
  /** Cloudflare for SaaS — configured via /admin. The token is never returned;
   *  `cfConfigured` reflects whether a token + zone id are set. */
  cfZoneId: string;
  cfFallbackHost: string;
  cfConfigured: boolean;
  /** Global cap on Cloudflare-for-SaaS custom hostnames — a cost guard (free tier
   *  is 100, then ~$0.10 each). Default 95 (buffer under the free tier); 0 = unlimited. */
  maxCustomHostnames: number;
  /** Whether the opt-in AI link assistant is enabled (default true). */
  aiAssistantEnabled: boolean;
  /** How clicks are recorded: "raw" (row per click) or "rollup" (DO-aggregated
   *  hourly counts — for high-traffic installs to stay under D1 write limits). */
  clickLoggingMode: "raw" | "rollup";
  /** Live custom-hostname usage right now (what counts toward the cap / free tier),
   *  split by status. Present on GET /settings; omitted elsewhere. */
  customHostnameUsage?: { total: number; active: number; pending: number };
  ogTemplate: string;
  ogFont: string;
  // Social-card identity (raw overrides; blank = inherit the branding value).
  ogLabel: string;
  ogTitle: string;
  ogTagline: string;
  ogAccent: string;
  domainUnverifiedDays: number;
  /** Days of raw click rows to keep (0 = forever); a cron purges older ones. */
  clicksRetentionDays: number;
  /** Max rows one analytics CSV export returns (0 = export off). */
  exportMaxRows: number;
  /** Hourly check that link destinations still answer. */
  linkHealthEnabled: boolean;
  /** Most people one project can be shared with (0 = sharing off). */
  maxProjectMembers: number;
  /** Sender for password-reset mail; the key itself is never returned. */
  emailFrom: string;
  emailKeySet: boolean;
  /** Reset mails sent per day at most, to stay inside a free mail plan. */
  emailDailyLimit: number;
  webhooksEnabled: boolean;
  /** Adding "+" to a short link shows where it leads. */
  linkPreviewEnabled: boolean;
  /** Where unknown short links on the main address go; "" = the not-found page. */
  notFoundUrl: string;
  /** Days of link change history to keep (0 = forever). */
  historyDays: number;
  maxWebhooksPerUser: number;
  /** Editable copy for the worker-served branded pages. */
  brandCopy: BrandCopy;
  /** Show a "you're leaving to …" interstitial before redirecting. */
  safetyInterstitial: boolean;
}

export interface AppConfigDTO {
  needsSetup: boolean;
  appName: string;
  /** Display host for short links (admin setting, falling back to the app host). */
  shortDomain: string;
  /** Canonical public origin (from APP_URL) — for docs/display, never localhost. */
  appOrigin: string;
  brandColor: string;
  logoUrl: string;
  description: string;
  indexable: boolean;
  registrationEnabled: boolean;
  ogTemplate: string;
  ogFont: string;
  // Social-card identity, resolved (override or branding fallback) for rendering.
  ogLabel: string;
  ogTitle: string;
  ogTagline: string;
  ogAccent: string;
  domainUnverifiedDays: number;
  /** Whether the public (bearer-key) API is enabled. */
  apiEnabled: boolean;
  /** Whether the MCP server (AI agents) is enabled. */
  mcpEnabled: boolean;
  /** Length of auto-generated back-halves. */
  slugLength: number;
  /** Human check on sign-in/sign-up: disabled | invisible (silent, escalates
   *  to a game when unsure) | game-only (always one game) | forced-game
   *  (always games; risk tunes difficulty/count). */
  challengeMode: VerificationMode;
  /** Proof-of-work difficulty in bits backing the human check. */
  powDifficulty: number;
  /** Editable copy for the worker-served branded pages. */
  brandCopy: BrandCopy;
  /** Whether people can ask for a reset link by email. */
  passwordResetEnabled: boolean;
  /** Show a "you're leaving to …" interstitial before redirecting. */
  safetyInterstitial: boolean;
  /** Adding "+" to a short link shows where it leads. */
  linkPreviewEnabled: boolean;
  /** Where unknown short links on the main address go; "" = the not-found page. */
  notFoundUrl: string;
}

/** A destination URL's own metadata, for the rich link-preview card. */
export interface UrlMetaDTO {
  title: string;
  description: string;
  image: string;
  siteName: string;
  favicon: string;
  domain: string;
}

export interface QrPresetDTO {
  id: string;
  name: string;
  config: Record<string, unknown>;
  createdAt: string;
}

export interface AssetDTO {
  id: string;
  name: string;
  url: string;
}

export interface DomainDnsRecord {
  type: string; // "CNAME" | "TXT"
  name: string;
  value: string;
}

export interface DomainDTO {
  id: string;
  hostname: string;
  status: string; // "pending" | "verified" | "active"
  mode: "dns" | "saas";
  records: DomainDnsRecord[];
  /** Where the bare domain goes, and where unknown addresses on it go. */
  rootUrl: string | null;
  notFoundUrl: string | null;
  verifiedAt: string | null;
  createdAt: string;
}

export interface DomainListDTO {
  mode: "dns" | "saas";
  domains: DomainDTO[];
}

/** A programmatic access token (the key itself is only returned at creation). */
export interface ApiKeyDTO {
  id: string;
  name: string;
  /** First characters of the key (e.g. "sk_ab12cd34") for identification. */
  prefix: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface ApiKeyListDTO {
  keys: ApiKeyDTO[];
}

export interface ApiKeyCreatedDTO {
  /** The full secret — shown exactly once; only a hash is stored. */
  key: string;
  apiKey: ApiKeyDTO;
}

/** One signed-in device on the account page (`id` is a safe public id). */
export interface SessionDTO {
  id: string;
  current: boolean;
  browser: string | null;
  os: string | null;
  deviceType: string | null;
  country: string | null;
  lastActiveAt: string;
  createdAt: string;
  expiresAt: string;
}

export interface SessionListDTO {
  sessions: SessionDTO[];
}
