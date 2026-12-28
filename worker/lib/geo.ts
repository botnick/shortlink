import type { AppContext } from "../env";
import { bytesToHex } from "./encoding";

export function getCountry(c: AppContext): string | null {
  const cf = c.req.raw.cf as { country?: string } | undefined;
  return cf?.country ?? null;
}

export function getReferrer(c: AppContext): string | null {
  const r = c.req.header("referer");
  return r ? r.slice(0, 500) : null;
}

export function getClientIp(c: AppContext): string | null {
  return c.req.header("cf-connecting-ip") ?? null;
}

/** The address to count abuse against. One IPv6 customer owns a whole /64 (2^64
 *  addresses) and can use a new one for every request, so limits keyed on the full
 *  address never trip. Phones also swap their own address inside that /64. */
export function netOf(ip: string | null): string | null {
  if (!ip || !ip.includes(":")) return ip;
  const mapped = ip.match(/:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return mapped[1];
  const [head, tail] = ip.toLowerCase().split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    const end = tail ? tail.split(":") : [];
    while (groups.length + end.length < 8) groups.push("0");
    groups.push(...end);
  }
  return `${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

/** `netOf` for the current request: use this for every rate limit and failure count. */
export function getClientNet(c: AppContext): string | null {
  return netOf(getClientIp(c));
}

/** Privacy: store a salted, truncated SHA-256 of the IP — never the raw IP. */
export async function hashIp(
  ip: string | null,
  salt: string,
): Promise<string | null> {
  if (!ip) return null;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(ip + salt),
  );
  return bytesToHex(new Uint8Array(digest)).slice(0, 32);
}

// Automation/bot fingerprints: HTTP libraries, CLI tools, crawlers, headless
// browsers and uptime monitors. Tokens are chosen to never appear in real
// browser UAs (which all start "Mozilla/5.0" and name a real engine).
const BOT_RE =
  /bot\b|bot\/|crawl|spider|slurp|preview\b|curl\/|wget\/|python|php\/|java\/|ruby\b|perl\b|okhttp|go-http|node-fetch|node\/|axios\/|got \(|httpx|aiohttp|libwww|httpclient|http_request|headless|phantomjs|electron\b|selenium|playwright|puppeteer|scrapy|pingdom|uptime|statuscake|monitor(ing)?\b|checkly|newrelic|datadog|facebookexternalhit|whatsapp|telegram|discord|slack|twitterbot|linkedin|skypeuripreview|vkshare|embedly|quora link preview|outbrain|nuzzel|bitlybot|qwantify|bufferbot|xing-contenttabreceiver|chrome-lighthouse|google-inspectiontool/i;

/** True when the UA is clearly automated traffic (or missing entirely). */
export function isBotUA(ua: string | null): boolean {
  if (!ua || ua.trim().length < 12) return true;
  return BOT_RE.test(ua);
}

interface UAInfo {
  browser: string | null;
  os: string | null;
  deviceType: string | null;
}

/** Lightweight User-Agent parsing — no heavyweight dependency. */
export function parseUserAgent(ua: string | null): UAInfo {
  if (!ua) return { browser: null, os: null, deviceType: null };

  let os: string | null = null;
  if (/Windows NT/i.test(ua)) os = "Windows";
  else if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Mac OS X/i.test(ua)) os = "macOS";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Linux/i.test(ua)) os = "Linux";

  let browser: string | null = null;
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
  else if (/Chrome\//i.test(ua)) browser = "Chrome";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Safari\//i.test(ua)) browser = "Safari";

  let deviceType: string;
  if (/iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua))) {
    deviceType = "tablet";
  } else if (/Mobi|iPhone|iPod/i.test(ua)) {
    deviceType = "mobile";
  } else {
    deviceType = "desktop";
  }

  return { browser, os, deviceType };
}
