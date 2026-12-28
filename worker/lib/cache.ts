/**
 * Edge cache for the redirect hot path. Postgres stays the source of truth;
 * KV is a globally-replicated read cache so redirects rarely touch the DB.
 */
import { MAIN_VARIANT, type GeoRule, type LinkPage, type LinkRule, type LinkVariant } from "@shared/types";

export interface CachedLink {
  id: string;
  destination: string;
  /** Per-OS deep-link targets; null = fall back to `destination`. */
  iosUrl: string | null;
  androidUrl: string | null;
  desktopUrl: string | null;
  /** Per-country redirect overrides; absent on links cached before this shipped. */
  geoRules?: GeoRule[] | null;
  /** The four below are absent on links cached before they shipped. */
  variants?: LinkVariant[] | null;
  /** Left out of the payload when unused, to keep it small. */
  rules?: LinkRule[];
  forwardQuery?: boolean;
  publicStats?: boolean;
  /** epoch ms */
  startsAt?: number | null;
  maxClicks?: number | null;
  fallbackUrl?: string | null;
  /** Link page and its picture, when this address shows buttons. */
  page?: (LinkPage & { image: string | null }) | null;
  /** Owner, for webhooks; absent on links cached before it shipped. */
  userId?: string;
  isActive: boolean;
  /** true when the link is password-gated (the hash itself stays in the DB) */
  hasPassword: boolean;
  /** epoch ms, or null when the link never expires */
  expiresAt: number | null;
}

/**
 * Pick the destination for a visitor. Precedence: a matching per-country rule
 * wins first, then the per-OS deep links (iOS / Android / desktop), then the
 * canonical `destination`. Run on the cached payload so it stays on the edge hot
 * path with no extra DB read. `country` is the edge-detected ISO-3166 alpha-2
 * code (uppercased here); unknown/missing simply skips the geo step.
 */
export function routeDestination(
  link: CachedLink,
  country: string | null,
  os: string | null,
  deviceType: string | null,
): string {
  if (country && link.geoRules && link.geoRules.length > 0) {
    const cc = country.toUpperCase();
    const rule = link.geoRules.find((r) => r.country === cc);
    if (rule) return rule.url;
  }
  if (os === "iOS" && link.iosUrl) return link.iosUrl;
  if (os === "Android" && link.androidUrl) return link.androidUrl;
  if (deviceType === "desktop" && link.desktopUrl) return link.desktopUrl;
  return link.destination;
}

/** Deterministic 0–99 bucket (FNV-1a), so one visitor always lands on the same
 *  side of a split without a cookie. */
export function splitBucket(seed: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  // FNV's low bits are weak on similar inputs; mix before the modulo.
  h ^= h >>> 16;
  h = Math.imul(h, 0x45d9f3b);
  h ^= h >>> 16;
  return (h >>> 0) % 100;
}

/**
 * Routing plus the A/B split. Country and device rules are explicit, so they win
 * and stay out of the test; only visitors heading for `destination` are split.
 */
export function pickTarget(
  link: CachedLink,
  country: string | null,
  os: string | null,
  deviceType: string | null,
  bucket: number,
): { url: string; variant: string | null } {
  const variants = link.variants ?? [];
  const url = routeDestination({ ...link, destination: "" }, country, os, deviceType);
  if (url) return { url, variant: null };
  if (variants.length === 0) return { url: link.destination, variant: null };
  let edge = 0;
  for (const v of variants) {
    edge += v.weight;
    if (bucket < edge) return { url: v.url, variant: v.id };
  }
  return { url: link.destination, variant: MAIN_VARIANT };
}

// 24h backstop only — correctness comes from explicit invalidation on every
// edit/delete (refreshLinkCache/purgeLinkCache), and expiry/active/password are
// re-evaluated from the payload at request time. A long TTL keeps the lazy
// re-fill from rewriting hot entries hourly (which would eat the KV write cap).
const TTL_SECONDS = 60 * 60 * 24;

// The cache key is scoped by domain so the same slug can live on more than one
// host (per-domain custom back-halves). `null` = the default short host bucket.
const key = (domainId: string | null, slug: string) =>
  `link:${domainId ?? "_"}:${slug}`;

export async function getCachedLink(
  kv: KVNamespace,
  domainId: string | null,
  slug: string,
): Promise<CachedLink | null> {
  try {
    return await kv.get<CachedLink>(key(domainId, slug), "json");
  } catch {
    // KV unavailable / over its read quota → treat as a miss so the caller
    // falls through to the database (the source of truth) instead of 500ing.
    return null;
  }
}

export async function putCachedLink(
  kv: KVNamespace,
  domainId: string | null,
  slug: string,
  value: CachedLink,
): Promise<void> {
  try {
    await kv.put(key(domainId, slug), JSON.stringify(value), {
      expirationTtl: TTL_SECONDS,
    });
  } catch {
    // KV write blip / over quota — the cache just stays cold; the DB still
    // serves. Never let a cache-warm failure surface to the visitor.
  }
}

export async function deleteCachedLink(
  kv: KVNamespace,
  domainId: string | null,
  slug: string,
): Promise<void> {
  await kv.delete(key(domainId, slug));
}
