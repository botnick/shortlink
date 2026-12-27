/** Time-based one-time codes (RFC 6238: SHA-1, 6 digits, 30 s) and recovery codes. */
import { randomHex } from "./encoding";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STEP_MS = 30_000;

export function newTotpSecret(): string {
  // 20 bytes (160 bits), the size RFC 4226 recommends → 32 base32 characters.
  return [...crypto.getRandomValues(new Uint8Array(32))].map((b) => B32[b & 31]).join("");
}

function base32Bytes(s: string): Uint8Array {
  const out: number[] = [];
  let bits = 0, value = 0;
  for (const ch of s) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
      value &= (1 << bits) - 1;
    }
  }
  return new Uint8Array(out);
}

export async function totpAt(secret: string, step: number): Promise<string> {
  const key = await crypto.subtle.importKey("raw", base32Bytes(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new DataView(new ArrayBuffer(8));
  msg.setBigUint64(0, BigInt(step));
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg.buffer));
  const o = h[19] & 15;
  const n = (((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000;
  return String(n).padStart(6, "0");
}

/** The time step a code belongs to (one step of clock drift allowed either way),
 *  or null. Steps up to `lastStep` were already used and can't be replayed. */
export async function matchTotp(secret: string, code: string, lastStep = 0): Promise<number | null> {
  const now = Math.floor(Date.now() / STEP_MS);
  let found: number | null = null;
  for (const step of [now - 1, now, now + 1]) {
    if ((await totpAt(secret, step)) === code && step > lastStep) found = step;
  }
  return found;
}

/** Ten one-time codes like "3f9a1-c07be" (40 bits each; sign-in tries are capped). */
export const newRecoveryCodes = () =>
  Array.from({ length: 10 }, () => randomHex(5).replace(/^(.{5})/, "$1-"));

export const normalizeRecovery = (s: string) => s.toLowerCase().replace(/[^0-9a-f]/g, "");
