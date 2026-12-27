/**
 * Passkey (WebAuthn) verification with WebCrypto, no library: attestation is not
 * requested, so what's left of the spec is parsing a fixed-layout byte array and
 * checking one signature.
 *
 * Checked on every sign-in: the challenge is ours, unexpired and unused; the
 * browser was on our origin; the authenticator answered for our host and verified
 * the user (PIN or biometrics); the signature matches the stored public key.
 */
import type { AppBindings } from "../env";
import { bytesToHex, randomHex, timingSafeEqual } from "./encoding";
import { counterBump, counterGet } from "./ratelimit";

const TTL_MS = 5 * 60_000;
const enc = new TextEncoder();

export const fromB64u = (s: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export const toB64u = (b: Uint8Array): string =>
  btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const sha256 = async (d: BufferSource) => new Uint8Array(await crypto.subtle.digest("SHA-256", d));

async function hmac(env: AppBindings, data: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", enc.encode(env.SESSION_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return bytesToHex(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(data))));
}

/** A signed, expiring value bound to a purpose ("2fa:<user>", "passkey-login", …).
 *  Carries its own state, so starting a sign-in writes nothing. */
export async function issueTicket(env: AppBindings, purpose: string): Promise<string> {
  const body = `${Date.now() + TTL_MS}.${randomHex(16)}`;
  return `${body}.${await hmac(env, `ticket:${purpose}:${body}`)}`;
}

export async function ticketValid(env: AppBindings, purpose: string, ticket: string): Promise<boolean> {
  const [exp, nonce, sig] = ticket.split(".");
  if (!exp || !nonce || !sig || !(Number(exp) > Date.now())) return false;
  const want = await hmac(env, `ticket:${purpose}:${exp}.${nonce}`);
  return timingSafeEqual(enc.encode(sig), enc.encode(want));
}

/** Use a ticket up. False when it was used before. */
export async function burnTicket(env: AppBindings, ticket: string): Promise<boolean> {
  const key = `ticket:${ticket.split(".")[1]}`;
  if ((await counterGet(env, key)) > 0) return false;
  await counterBump(env, key, TTL_MS / 1000);
  return true;
}

export interface ParsedAuthData {
  userVerified: boolean;
  counter: number;
  credentialId: string | null;
}

/** Common checks: what the browser says it signed, and for which host. */
export async function checkCeremony(o: {
  type: "webauthn.create" | "webauthn.get";
  clientDataJSON: Uint8Array<ArrayBuffer>;
  authData: Uint8Array<ArrayBuffer>;
  ticket: string;
  origin: string;
}): Promise<ParsedAuthData | null> {
  let client: { type?: string; challenge?: string; origin?: string; crossOrigin?: boolean };
  try {
    client = JSON.parse(new TextDecoder().decode(o.clientDataJSON));
  } catch {
    return null;
  }
  if (client.type !== o.type || client.origin !== o.origin || client.crossOrigin === true) return null;
  if (client.challenge !== toB64u(enc.encode(o.ticket))) return null;
  const a = o.authData;
  if (a.length < 37) return null;
  if (!timingSafeEqual(a.subarray(0, 32), await sha256(enc.encode(new URL(o.origin).hostname)))) return null;
  const flags = a[32];
  if (!(flags & 1)) return null; // user present
  const view = new DataView(a.buffer, a.byteOffset, a.byteLength);
  let credentialId: string | null = null;
  if (flags & 64 && a.length >= 55) {
    const len = view.getUint16(53);
    if (a.length < 55 + len) return null;
    credentialId = toB64u(a.subarray(55, 55 + len));
  }
  return { userVerified: Boolean(flags & 4), counter: view.getUint32(33), credentialId };
}

// COSE algorithm ids offered to the browser: ES256, then RS256 (Windows Hello).
export const ALGS = [-7, -257];

async function importSpki(spki: Uint8Array<ArrayBuffer>, alg: number): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "spki",
    spki,
    alg === -7 ? { name: "ECDSA", namedCurve: "P-256" } : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"],
  );
}

/** Can this key be used at all? Asked once, when it's registered. */
export const keyUsable = (spki: Uint8Array<ArrayBuffer>, alg: number) =>
  ALGS.includes(alg) ? importSpki(spki, alg).then(() => true, () => false) : Promise.resolve(false);

/** Authenticators sign ECDSA as ASN.1 DER; WebCrypto wants the two raw numbers. */
function derToRaw(der: Uint8Array): Uint8Array<ArrayBuffer> | null {
  const out = new Uint8Array(64);
  let p = 2;
  if (der[0] !== 0x30) return null;
  for (const at of [0, 32]) {
    if (der[p] !== 2) return null;
    const len = der[p + 1];
    let n = der.subarray(p + 2, p + 2 + len);
    if (n.length !== len) return null;
    while (n.length > 32 && n[0] === 0) n = n.subarray(1);
    if (n.length > 32) return null;
    out.set(n, at + 32 - n.length);
    p += 2 + len;
  }
  return p === der.length ? out : null;
}

export async function verifyAssertion(o: {
  spki: Uint8Array<ArrayBuffer>;
  alg: number;
  authData: Uint8Array<ArrayBuffer>;
  clientDataJSON: Uint8Array<ArrayBuffer>;
  signature: Uint8Array<ArrayBuffer>;
}): Promise<boolean> {
  const hash = await sha256(o.clientDataJSON);
  const signed = new Uint8Array(o.authData.length + hash.length);
  signed.set(o.authData);
  signed.set(hash, o.authData.length);
  const key = await importSpki(o.spki, o.alg);
  if (o.alg !== -7) return crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, o.signature, signed);
  const raw = derToRaw(o.signature);
  return raw !== null && crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, raw, signed);
}
