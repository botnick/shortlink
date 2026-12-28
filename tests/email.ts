/** The password-reset mail, with the network replaced: what is sent, and that
 *  nothing is sent until it's fully set up. */
import { sendResetEmail } from "../worker/lib/email";
import { encryptSecret } from "../worker/lib/secret";
import type { AppBindings } from "../worker/env";

const env = { SESSION_SECRET: "test-secret-0123456789abcdef0123456789" } as AppBindings;
const calls: { url: string; auth: string; body: Record<string, unknown> }[] = [];
let status = 200;
globalThis.fetch = (async (url: string, init: RequestInit) => {
  calls.push({ url, auth: (init.headers as Record<string, string>).authorization, body: JSON.parse(String(init.body)) });
  return new Response("{}", { status });
}) as typeof fetch;

let fail = 0;
const check = (name: string, ok: boolean) => {
  if (!ok) fail++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}`);
};
const link = "https://s.example/reset#abc";
const map = { app_name: 'A"cme\r\nBcc: x@y.z', email_from: "no-reply@s.example", email_api_key: await encryptSecret("re_secret", env.SESSION_SECRET) };

check("sends", await sendResetEmail(env, map, "a@b.example", link, "th"));
const c = calls[0];
check("to Resend, with the decrypted key", c.url === "https://api.resend.com/emails" && c.auth === "Bearer re_secret");
check("to that person only", JSON.stringify(c.body.to) === '["a@b.example"]');
check("the app name can't add headers", !/[\r\n]/.test(String(c.body.from)) && String(c.body.from).endsWith("<no-reply@s.example>"));
check("the link is in both versions", String(c.body.text).includes(link) && String(c.body.html).includes(link));
check("in Thai when asked", /[ก-๙]/.test(String(c.body.subject)));
check("without a key nothing is sent", !(await sendResetEmail(env, { ...map, email_api_key: "" }, "a@b.example", link, "en")) && calls.length === 1);
status = 422;
const log = console.error;
console.error = () => {};
check("a refusal is reported as one", !(await sendResetEmail(env, map, "a@b.example", link, "en")));
console.error = log;
process.exit(fail ? 1 : 0);
