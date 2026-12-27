/**
 * Live test of scheduling, click limits, A/B splits and QR scan counts, over HTTP
 * against a running dev server with an EMPTY throwaway database.
 *
 * Run: BASE=http://localhost:5173 SETUP_TOKEN=… npx tsx tests/link-features.ts
 */
const BASE = process.env.BASE ?? "http://localhost:5173";
const HUMAN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, extra?: unknown) => {
  ok ? pass++ : fail++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}`, ok ? "" : JSON.stringify(extra) ?? "");
};
let cookie = "";
async function api(method: string, path: string, body?: unknown) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { origin: BASE, cookie, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.getSetCookie()[0];
  if (set) cookie = set.split(";")[0];
  const text = await res.text();
  return { status: res.status, json: text.startsWith("{") ? JSON.parse(text) : text };
}
async function visit(slug: string, o: { ip?: string; ua?: string; form?: string } = {}) {
  const res = await fetch(`${BASE}/${slug}`, {
    redirect: "manual",
    method: o.form ? "POST" : "GET",
    body: o.form,
    headers: {
      origin: BASE, "user-agent": o.ua ?? HUMAN, "cf-connecting-ip": o.ip ?? "203.0.113.7",
      ...(o.form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
  });
  return { status: res.status, to: res.headers.get("location"), html: await res.text() };
}
const make = async (body: object) => (await api("POST", "/links", { destination: "https://a.example/", ...body })).json.link;
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

await api("POST", "/setup", { token: process.env.SETUP_TOKEN, email: "t@example.com", password: "correct horse battery", appName: "Test", registrationEnabled: true });
check("signed in", (await api("GET", "/auth/me")).json.user?.role === "admin");

console.log("Schedule");
await make({ slug: "later", startsAt: at(3_600_000) });
let v = await visit("later");
check("closed before it opens", v.status === 404 && v.html.includes("Not open yet"), v.status);
await make({ slug: "opened", startsAt: at(-60_000), expiresAt: at(3_600_000) });
check("open inside its window", (await visit("opened")).to === "https://a.example/");
check("window must be in order", (await api("POST", "/links", { destination: "https://a.example/", startsAt: at(9e6), expiresAt: at(1e6) })).status === 400);
const soon = await make({ slug: "ended", expiresAt: at(3_600_000), fallbackUrl: "https://over.example/" });
await api("PATCH", `/links/${soon.id}`, { expiresAt: at(-1000) });
check("expired link uses its fallback", (await visit("ended")).to === "https://over.example/");
await api("PATCH", `/links/${soon.id}`, { fallbackUrl: null });
check("without one it shows the expired page", (await visit("ended")).status === 410);

console.log("Click limit");
const cap = await make({ slug: "first3", maxClicks: 3 });
await visit("first3", { ua: "curl/8.0 automated client" });
const rush = await Promise.all(Array.from({ length: 12 }, (_, i) => visit("first3", { ip: `198.51.100.${i}` })));
check("12 at once, exactly 3 get in", rush.filter((r) => r.status === 302).length === 3, rush.map((r) => r.status));
await api("PATCH", `/links/${cap.id}`, { maxClicks: 4 });
check("raising the limit lets one more in", (await visit("first3")).status === 302 && (await visit("first3")).status === 410);
const late = await make({ slug: "cap-later" });
await visit("cap-later"); await visit("cap-later");
await new Promise((r) => setTimeout(r, 600));
await api("PATCH", `/links/${late.id}`, { maxClicks: 3 });
check("a limit added later counts earlier clicks", (await visit("cap-later")).status === 302 && (await visit("cap-later")).status === 410);
await make({ slug: "locked", maxClicks: 1, password: "pw" });
check("viewing the password page costs nothing", (await visit("locked")).status === 200 && (await visit("locked")).status === 200);
check("a wrong password costs nothing", (await visit("api/unlock/locked", { form: "password=no" })).status === 401);
check("unlocking takes the click", (await visit("api/unlock/locked?qr=1", { form: "password=pw" })).status === 302);
check("then the link is used up", (await visit("locked")).status === 410);

console.log("A/B split");
const ab = await make({ slug: "split", variants: [{ id: "b1", url: "https://b.example/", weight: 30 }], geoRules: [{ country: "ZZ", url: "https://z.example/" }] });
const hits: Record<string, number> = {};
for (let i = 0; i < 200; i += 20)
  for (const r of await Promise.all(Array.from({ length: 20 }, (_, k) => visit("split", { ip: `10.1.${i}.${k}` })))) hits[r.to!] = (hits[r.to!] ?? 0) + 1;
check("30% share lands near 30%", hits["https://b.example/"] > 36 && hits["https://b.example/"] < 84, hits);
const same = await Promise.all(Array.from({ length: 8 }, () => visit("split", { ip: "10.9.9.9" })));
check("one visitor always gets the same page", new Set(same.map((r) => r.to)).size === 1);
check("shares above 100% are refused", (await api("PATCH", `/links/${ab.id}`, { variants: [{ id: "a", url: "https://b.example", weight: 60 }, { id: "b", url: "https://c.example", weight: 60 }] })).status === 400);

console.log("QR scans and stats");
await visit("split?qr=1", { ip: "10.8.0.1" }); await visit("split?qr=1", { ip: "10.8.0.2" });
await new Promise((r) => setTimeout(r, 1200));
const s = (await api("GET", `/links/${ab.id}/stats?range=24h`)).json;
check("total holds every visit", s.totalClicks === 210, s.totalClicks);
check("scans counted apart", s.qrScans === 2, s.qrScans);
const n = (id: string) => s.variants.find((x: { name: string }) => x.name === id)?.count ?? 0;
check("variants add up to the total", n("main") + n("b1") === 210, s.variants);
const csv = (await api("GET", `/links/${ab.id}/clicks.csv?range=24h`)).json as string;
check("CSV has source and variant", csv.includes("source,variant") && /,qr,(main|b1)/.test(csv), csv.slice(0, 200));
check("QR image still renders", (await visit("qr/split.svg")).html.includes("<svg"));

console.log("Blocklist");
await api("PATCH", "/admin/settings", { blockedDomains: ["bad.example"] });
check("A/B URL on create", (await api("POST", "/links", { destination: "https://a.example", variants: [{ id: "x", url: "https://bad.example", weight: 10 }] })).status === 400);
check("fallback URL on update", (await api("PATCH", `/links/${ab.id}`, { fallbackUrl: "https://bad.example/x" })).status === 400);

console.log(`\n=== ${pass} passed, ${fail} failed ===`);
process.exit(fail ? 1 : 0);
