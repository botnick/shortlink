/**
 * Conditional destinations: language, time of day, query parameters, device and
 * country, in any combination. Pure and synchronous, run on the cached payload,
 * so a link without rules pays nothing and one with rules pays no lookup.
 */
import type { LinkRule } from "@shared/types";

export interface Visit {
  country: string | null;
  os: string | null;
  deviceType: string | null;
  /** The raw Accept-Language header. */
  languages: string | null;
  query: URLSearchParams;
  now: Date;
}

/** Languages the browser accepts, most wanted first. */
export function acceptedLanguages(header: string | null | undefined): string[] {
  return (header ?? "")
    .split(",")
    .map((part, i) => {
      const [tag, ...params] = part.trim().toLowerCase().split(";");
      const q = Number(params.find((p) => p.trim().startsWith("q="))?.split("=")[1] ?? 1);
      return { tag, q: Number.isFinite(q) ? q : 0, i };
    })
    .filter((l) => l.tag && l.tag !== "*" && l.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i)
    .map((l) => l.tag);
}

// Building a formatter costs far more than using one, so keep them.
const clocks = new Map<string, Intl.DateTimeFormat>();
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function localTime(now: Date, tz: string): { day: number; minutes: number } {
  let clock = clocks.get(tz);
  if (!clock) {
    clock = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    if (clocks.size > 100) clocks.clear();
    clocks.set(tz, clock);
  }
  const p = Object.fromEntries(clock.formatToParts(now).map((x) => [x.type, x.value]));
  return { day: DAYS.indexOf(p.weekday), minutes: Number(p.hour) * 60 + Number(p.minute) };
}

const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

function timeMatches(t: NonNullable<LinkRule["time"]>, now: Date): boolean {
  const { day, minutes } = localTime(now, t.tz);
  const from = t.from ? minutesOf(t.from) : 0;
  const to = t.to ? minutesOf(t.to) : 24 * 60;
  const overnight = from > to;
  if (overnight ? minutes < from && minutes >= to : minutes < from || minutes >= to) return false;
  if (!t.days?.length) return true;
  // After midnight an overnight window still belongs to the day it started on.
  return t.days.includes(overnight && minutes < to ? (day + 6) % 7 : day);
}

export function ruleMatches(r: LinkRule, v: Visit): boolean {
  if (r.countries?.length && !r.countries.includes(v.country?.toUpperCase() ?? "")) return false;
  if (r.devices?.length) {
    const kind = v.os === "iOS" ? "ios" : v.os === "Android" ? "android" : v.deviceType === "desktop" ? "desktop" : null;
    if (!kind || !r.devices.includes(kind)) return false;
  }
  if (r.languages?.length) {
    // The first choice only: nearly every browser lists English somewhere.
    const first = acceptedLanguages(v.languages)[0] ?? "";
    if (!r.languages.some((l) => first === l || first.startsWith(`${l}-`))) return false;
  }
  if (r.query) {
    const got = v.query.get(r.query.key);
    if (got === null || (r.query.value !== "" && got !== r.query.value)) return false;
  }
  return !r.time || timeMatches(r.time, v.now);
}

/** Where the first matching rule sends this visitor, or null. */
export function ruleTarget(rules: LinkRule[] | null | undefined, v: Visit): string | null {
  return rules?.find((r) => ruleMatches(r, v))?.url ?? null;
}

/** Parameters that belong to the short link itself, never to the destination. */
const OWN_PARAMS = new Set(["qr", "b", "go"]);

/** The visitor's own parameters, without ours. */
export function visitorParams(query: URLSearchParams): URLSearchParams {
  const out = new URLSearchParams();
  for (const [k, v] of query) if (!OWN_PARAMS.has(k)) out.append(k, v);
  return out;
}

/** Add the visitor's parameters to a destination. What the owner wrote in the
 *  destination wins, so nobody can swap a campaign tag or an affiliate id. */
export function forwardParams(target: string, query: URLSearchParams): string {
  const extra = visitorParams(query);
  if ([...extra].length === 0) return target;
  try {
    const u = new URL(target);
    const own = new Set(u.searchParams.keys());
    for (const [k, v] of extra) if (!own.has(k)) u.searchParams.append(k, v);
    return u.toString();
  } catch {
    return target;
  }
}
