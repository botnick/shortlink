/** Browser side of passkeys. The server's ticket is the challenge, byte for byte. */
import type { UserDTO } from "@shared/types";
import { api } from "./api";

const b64u = (b: ArrayBuffer | null) =>
  btoa(String.fromCharCode(...new Uint8Array(b ?? new ArrayBuffer(0))))
    .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const bytes = (s: string) => new TextEncoder().encode(s);
const fromB64u = (s: string) =>
  Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

export const passkeysSupported = () =>
  typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";

/** True when the person closed the system dialog: not an error worth a message. */
export const wasCancelled = (e: unknown) =>
  e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "AbortError");

export async function addPasskey(o: { password: string; name: string; email: string; appName: string }) {
  const opt = await api.post<{ ticket: string; userId: string; exclude: string[] }>(
    "/account/security/passkeys/options",
    { password: o.password },
  );
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: bytes(opt.ticket),
      rp: { name: o.appName },
      user: { id: bytes(opt.userId), name: o.email, displayName: o.email },
      pubKeyCredParams: [-7, -257].map((alg) => ({ type: "public-key" as const, alg })),
      excludeCredentials: opt.exclude.map((id) => ({ type: "public-key" as const, id: fromB64u(id) })),
      authenticatorSelection: { residentKey: "required", userVerification: "required" },
      attestation: "none",
    },
  })) as PublicKeyCredential;
  const r = cred.response as AuthenticatorAttestationResponse;
  await api.post("/account/security/passkeys", {
    ticket: opt.ticket,
    name: o.name,
    clientDataJSON: b64u(r.clientDataJSON),
    authData: b64u(r.getAuthenticatorData()),
    publicKey: b64u(r.getPublicKey()),
    alg: r.getPublicKeyAlgorithm(),
  });
}

export async function signInWithPasskey(): Promise<UserDTO> {
  const { ticket } = await api.post<{ ticket: string }>("/auth/passkey/options");
  const cred = (await navigator.credentials.get({
    publicKey: { challenge: bytes(ticket), userVerification: "required" },
  })) as PublicKeyCredential;
  const r = cred.response as AuthenticatorAssertionResponse;
  const { user } = await api.post<{ user: UserDTO }>("/auth/passkey/login", {
    ticket,
    id: b64u(cred.rawId),
    clientDataJSON: b64u(r.clientDataJSON),
    authData: b64u(r.authenticatorData),
    signature: b64u(r.signature),
  });
  return user;
}
