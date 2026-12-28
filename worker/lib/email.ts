/** Password-reset mail through Resend's REST API (free plan: 100 a day). One
 *  fetch, no library; the wait for it isn't billed as Worker CPU time. */
import type { AppBindings } from "../env";
import { decryptSecret } from "./secret";
import { SETTING_KEYS, appNameFrom, emailFromFrom } from "./settings";

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export async function sendResetEmail(
  env: AppBindings,
  map: Record<string, unknown>,
  to: string,
  url: string,
  lang: "en" | "th",
): Promise<boolean> {
  const stored = map[SETTING_KEYS.emailApiKey];
  const from = emailFromFrom(map);
  const key = typeof stored === "string" && stored ? await decryptSecret(stored, env.SESSION_SECRET) : "";
  if (!key || !from) return false;
  const app = appNameFrom(map).replace(/[\r\n<>"]/g, " ").trim();
  const t =
    lang === "th"
      ? {
          subject: `ตั้งรหัสผ่านใหม่สำหรับ ${app}`,
          intro: "มีคนขอตั้งรหัสผ่านใหม่ให้บัญชีนี้ ลิงก์ใช้ได้ 1 ชั่วโมงและใช้ได้ครั้งเดียว",
          button: "ตั้งรหัสผ่านใหม่",
          ignore: "ถ้าไม่ได้ขอ ไม่ต้องทำอะไร รหัสผ่านเดิมยังใช้ได้",
        }
      : {
          subject: `Reset your ${app} password`,
          intro: "Someone asked to reset the password for this account. The link works once, for 1 hour.",
          button: "Set a new password",
          ignore: "If it wasn’t you, ignore this email. Your password stays the same.",
        };
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({
      from: `${app} <${from}>`,
      to: [to],
      subject: t.subject,
      text: `${t.intro}\n\n${url}\n\n${t.ignore}`,
      html: `<div style="font:16px/1.5 system-ui,sans-serif;max-width:480px;margin:auto;padding:24px"><p>${t.intro}</p><p style="margin:24px 0"><a href="${esc(url)}" style="display:inline-block;padding:12px 20px;border-radius:10px;background:#18181b;color:#fff;text-decoration:none;font-weight:600">${t.button}</a></p><p style="color:#666;font-size:14px">${t.ignore}</p></div>`,
    }),
    signal: AbortSignal.timeout(8000),
  });
  // Status only: the body could echo the address back into the logs.
  if (!res.ok) console.error("reset email not accepted:", res.status);
  return res.ok;
}
