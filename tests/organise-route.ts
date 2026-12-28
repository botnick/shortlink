/**
 * Live test of routing rules, forwarded parameters, the "+" page, bulk edits,
 * import/export, history, domain redirects and contact cards, over HTTP against a
 * running server with an EMPTY throwaway database.
 *
 * Run: BASE=http://localhost:5173 SETUP_TOKEN=… npx tsx tests/organise-route.ts
 */
import { ruleMatches, forwardParams, type Visit } from "../worker/lib/rules";
import type { LinkRule } from "../shared/types";

const BASE = process.env.BASE ?? "http://localhost:5173";
const PC = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1";
let pass = 0, fail = 0;
const check = (name: string, ok: boolean, extra?: unknown) => {
  ok ? pass++ : fail++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}`, ok ? "" : JSON.stringify(extra)?.slice(0, 500) ?? "");
};
const client = () => {
  let cookie = "";
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${BASE}/api${path}`, {
      method,
      headers: { origin: BASE, cookie, ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie()[0];
    if (set) cookie = set.split(";")[0];
    const text = await res.text();
    return { status: res.status, json: text.startsWith("{") ? JSON.parse(text) : text };
  };
};
const visit = async (path: string, o: { ua?: string; lang?: string; host?: string; ref?: string } = {}) => {
  const res = await fetch(`${BASE}${path}`, {
    redirect: "manual",
    headers: { "user-agent": o.ua ?? PC, "accept-language": o.lang ?? "en-US,en;q=0.9", ...(o.ref ? { referer: o.ref } : {}) },
  });
  return { status: res.status, to: res.headers.get("location"), html: await res.text(), type: res.headers.get("content-type") };
};

console.log("Rules (pure)");
const at = (iso: string, more: Partial<Visit> = {}): Visit => ({ country: "TH", os: "iOS", deviceType: "mobile", languages: "th-TH,th;q=0.9,en;q=0.8", query: new URLSearchParams("a=1"), now: new Date(iso), ...more });
const hit = (when: Omit<LinkRule, "url">, v = at("2026-12-29T03:00:00Z")) => ruleMatches({ url: "https://x.example/", ...when }, v);
check("every condition must match", hit({ countries: ["TH"], devices: ["ios"], languages: ["th"] }) && !hit({ countries: ["TH"], devices: ["android"] }));
check("only the first language counts", !hit({ languages: ["en"] }) && hit({ languages: ["en"] }, at("2026-12-29T03:00:00Z", { languages: "fr;q=0.2, en-GB" })));
check("query value, or any value", hit({ query: { key: "a", value: "1" } }) && hit({ query: { key: "a", value: "" } }) && !hit({ query: { key: "a", value: "2" } }) && !hit({ query: { key: "b", value: "" } }));
const bkk = { from: "09:00", to: "17:00", tz: "Asia/Bangkok" };
check("hours are local", hit({ time: bkk }) && !hit({ time: bkk }, at("2026-12-29T10:00:00Z")) && hit({ time: bkk }, at("2026-12-29T09:59:00Z")));
const night = { from: "22:00", to: "02:00", days: [2], tz: "Asia/Bangkok" }; // Tuesday night
check("a night belongs to the day it started", hit({ time: night }, at("2026-12-29T16:00:00Z")) && hit({ time: night }, at("2026-12-29T18:30:00Z")) && !hit({ time: night }, at("2026-12-28T18:30:00Z")));
check("days alone", hit({ time: { days: [2], tz: "Asia/Bangkok" } }) && !hit({ time: { days: [3], tz: "Asia/Bangkok" } }));
check("the owner's parameters win", forwardParams("https://x.example/p?ref=me#top", new URLSearchParams("ref=you&c=2&qr=1&go=1")) === "https://x.example/p?ref=me&c=2#top");
check("no parameters, untouched address", forwardParams("https://x.example/a?b", new URLSearchParams("qr=1")) === "https://x.example/a?b");

const api = client();
await api("POST", "/setup", { token: process.env.SETUP_TOKEN, email: "t@example.com", password: "correct horse battery", appName: "Test", registrationEnabled: true });
await api("PATCH", "/admin/settings", { challengeMode: "disabled", authRateLimit: 0, createRateLimit: 0 });
const make = async (body: object) => { const r = await api("POST", "/links", { destination: "https://a.example/", ...body }); return r.json.link ?? r; };

console.log("Rules and parameters");
await make({ slug: "ruled", forwardQuery: true, iosUrl: "https://ios.example/", rules: [{ url: "https://th.example/", languages: ["TH"] }, { url: "https://vip.example/", query: { key: "vip", value: "" } }] });
check("language rule beats the device link", (await visit("/ruled", { ua: IPHONE, lang: "th" })).to === "https://th.example/");
check("query rule, and the parameter goes along", (await visit("/ruled?vip=7")).to === "https://vip.example/?vip=7");
check("no match falls through to the device link", (await visit("/ruled?x=1", { ua: IPHONE })).to === "https://ios.example/?x=1");
check("our own marker stays here", (await visit("/ruled?qr=1&x=2")).to === "https://a.example/?x=2");
await make({ slug: "plain" });
check("parameters aren't passed unless asked", (await visit("/plain?x=1")).to === "https://a.example/");
check("a rule needs a condition", (await api("POST", "/links", { destination: "https://a.example/", rules: [{ url: "https://b.example/" }] })).status === 400);
check("a bad time zone is refused", (await api("POST", "/links", { destination: "https://a.example/", rules: [{ url: "https://b.example/", time: { from: "09:00", tz: "Mars/Base" } }] })).status === 400);
await api("PATCH", "/admin/settings", { blockedDomains: ["bad.example"] });
check("rules obey the blocklist", (await api("POST", "/links", { destination: "https://a.example/", rules: [{ url: "https://bad.example/", languages: ["th"] }] })).status === 400);
await make({ slug: "lockfwd", forwardQuery: true, password: "pw" });
check("parameters survive the password page", (await visit("/lockfwd?x=1&qr=1")).html.includes("/api/unlock/lockfwd?x=1&amp;qr=1"));

console.log("The + page");
let v = await visit("/ruled+");
check("shows the destination and that it varies", v.status === 200 && v.html.includes("https://a.example/") && v.html.includes("Some visitors"));
check("no totals unless shared", !v.html.includes('class="stats"'));
check("in Thai for a Thai browser", (await visit("/ruled+", { lang: "th-TH" })).html.includes("ลิงก์นี้พาไปที่ไหน"));
check("a password hides the destination", !(await visit("/lockfwd+")).html.includes("a.example"));
check("unknown link is still not found", (await visit("/nothing1+")).status === 404);
const pub = await make({ slug: "public1", publicStats: true });
for (let i = 0; i < 3; i++) await visit("/public1", { ref: "https://news.example/private/page?q=secret" });
await new Promise((r) => setTimeout(r, 700));
v = await visit("/public1+");
check("shared totals", v.html.includes('class="stats"') && v.html.includes(">3<"), v.html.slice(-1500));
check("referrers are cut to the domain", v.html.includes("news.example") && !v.html.includes("secret"));
await api("PATCH", "/admin/settings", { linkPreviewEnabled: false });
await new Promise((r) => setTimeout(r, 300));
const s = (await api("GET", "/admin/settings")).json;
check("setting saved", (s.settings ?? s).linkPreviewEnabled === false);
await api("PATCH", "/admin/settings", { linkPreviewEnabled: true });
check("Thai error page", (await visit("/nothing1", { lang: "th" })).html.includes("ไม่พบลิงก์นี้"));

console.log("Organising");
const a = await make({ slug: "org-a", note: "for the poster", tags: ["x"] });
const b = await make({ slug: "org-b" });
const list = async (q: string) => (await api("GET", `/links?${q}`)).json.links.map((l: { slug: string }) => l.slug) as string[];
check("notes are searchable", (await list("q=poster")).join() === "org-a");
check("find by destination", (await list(`destination=${encodeURIComponent("https://a.example/")}`)).includes("org-b"));
const bulk = (action: string, more = {}) => api("POST", "/links/bulk", { ids: [a.id, b.id], action, ...more });
check("tag both, skipping one that has it", (await bulk("tag", { tag: "x" })).json.count === 1 && (await list("tag=x")).length === 2);
check("untag both", (await bulk("untag", { tag: "x" })).json.count === 2 && (await list("tag=x")).length === 0);
await visit("/org-a");
await bulk("pause");
check("pause stops them at once", (await visit("/org-a")).status === 410);
await bulk("activate");
check("activate brings them back", (await visit("/org-a")).status === 302);
await bulk("archive");
check("archived links leave the list and still work", !(await list("")).includes("org-a") && (await list("filter=archived")).length === 2 && (await visit("/org-b")).status === 302);
check("an archived link is found by its address", (await list("slug=org-a")).join() === "org-a");
await bulk("restore");
await new Promise((r) => setTimeout(r, 500));
check("most clicked first", (await list("sort=clicks"))[0] === "ruled" || (await list("sort=clicks"))[0] === "public1", await list("sort=clicks"));
const proj = (await api("POST", "/projects", { name: "Second" })).json.project;
check("move", (await bulk("move", { projectId: proj.id })).json.count === 2 && (await list(`projectId=${proj.id}`)).length === 2);
await api("PATCH", `/links/${a.id}`, { destination: "https://new.example/", note: "changed", password: "s3cret" });
const h = (await api("GET", `/links/${a.id}/history`)).json.events;
check("history: newest first, with both destinations", h[0].action === "updated" && h[0].to === "https://new.example/" && h[0].from === "https://a.example/" && h[0].by === "t@example.com", h[0]);
check("history never holds the password", h[0].fields.includes("password") && !JSON.stringify(h).includes("s3cret"));
check("history has the bulk edits", h.map((e: { action: string }) => e.action).join() === "updated,moved,restored,archived,activated,paused,tagged", h.map((e: { action: string }) => e.action));
await api("PATCH", `/links/${a.id}`, { note: "changed" });
check("saving nothing new adds nothing", (await api("GET", `/links/${a.id}/history`)).json.events.length === h.length);
const other = client();
await other("POST", "/auth/register", { email: "o@example.com", password: "correct horse battery" });
check("strangers change nothing", (await other("POST", "/links/bulk", { ids: [a.id, b.id], action: "delete" })).json.count === 0 && (await visit("/org-b")).status === 302);
check("strangers see no history", (await other("GET", `/links/${a.id}/history`)).status === 404);

console.log("Import and export");
const rows = Array.from({ length: 500 }, (_, i) => ({ destination: `https://many.example/${i}`, ...(i % 2 ? {} : { slug: `many-${i}` }), tags: i === 0 ? ["แท็ก", "two"] : undefined, note: i === 0 ? "it's \"quoted\"" : undefined }));
rows[2] = { ...rows[2], slug: "many-0" };
rows[4] = { ...rows[4], slug: "org-a" };
rows[6] = { ...rows[6], destination: "https://bad.example/" };
const t0 = Date.now();
const imp = await api("POST", "/links/import", { rows });
check("500 rows: 497 made, 3 explained", imp.json.created?.length === 497 && imp.json.errors.map((e: { index: number }) => e.index).join() === "2,4,6", imp.json.errors ?? imp);
console.log(`    ${Date.now() - t0} ms`);
const first = imp.json.created.find((l: { slug: string }) => l.slug === "many-0");
check("tags and notes come through", first.tags.join() === "แท็ก,two" && first.note === 'it\'s "quoted"', first);
check("no tags is an empty list", imp.json.created[1].tags.length === 0);
check("an imported link works", (await visit("/many-0")).to === "https://many.example/0");
const mixed = await api("POST", "/links/import", { rows: [{ destination: "not a url" }, { destination: "https://ok.example/", slug: "x y" }, null, { destination: "https://ok.example/" }] });
check("broken rows don't sink the good one", mixed.json.created?.length === 1 && mixed.json.errors.map((e: { index: number }) => e.index).join() === "0,1,2", mixed.json);
check("bulk of 100", (await api("POST", "/links/bulk", { ids: imp.json.created.slice(0, 100).map((l: { id: string }) => l.id), action: "delete" })).json.count === 100);
const adminIds = imp.json.created.slice(100, 400).map((l: { id: string }) => l.id);
check("admin bulk of 300", (await api("POST", "/admin/links/bulk", { ids: adminIds, action: "delete" })).json.count === 300);
await make({ slug: "sheet", note: "=HYPERLINK(1)" });
const csv = (await api("GET", "/links/export.csv")).json as unknown as string;
check("export has a header and every link", csv.startsWith("destination,slug,tags,note") && csv.includes("org-a"));
check("formulas are defused", csv.includes("'=HYPERLINK(1)"));

console.log("Pages");
const page = await make({ destination: undefined, slug: "shop", page: { title: "Shop", bio: "", theme: "auto", color: "#e23a2e",
  items: [{ id: "aaaaaa11", label: "Contact us", url: "", kind: "heading" }, { id: "bbbbbb22", label: "Mail", url: "mailto:hi@shop.example" }, { id: "cccccc33", label: "Site", url: "https://shop.example/" }],
  contact: { label: "Save contact", name: "ร้าน; เอ, บี", phone: "+66 2 123 4567", email: "hi@shop.example" } } });
v = await visit("/shop");
check("heading, direct mail link, counted web link", v.html.includes("<h2>Contact us</h2>") && v.html.includes('href="mailto:hi@shop.example"') && v.html.includes('href="/shop?b=cccccc33"'), page);
v = await visit("/shop?b=contact");
check("contact card, escaped", Boolean(v.type?.startsWith("text/vcard")) && v.html.includes("FN:ร้าน\\; เอ\\, บี\r\n") && v.html.endsWith("END:VCARD\r\n"), v.html);
check("javascript: is refused", (await api("POST", "/links", { page: { title: "x", bio: "", theme: "auto", color: "#e23a2e", items: [{ id: "aaaaaa11", label: "x", url: "javascript:alert(1)" }] } })).status === 400);

console.log("Stats, templates, domains");
const st = (await api("GET", `/links/${pub.id}/stats?range=7d`)).json;
check("heatmap adds up, previous period known", st.heatmap.reduce((n: number, x: { count: number }) => n + x.count, 0) === st.totalClicks && st.previousClicks === 0, st.heatmap);
const now = new Date();
check("heatmap has the right weekday", st.heatmap.some((x: { day: number }) => x.day === now.getUTCDay()), st.heatmap);
check("no previous period for all time", (await api("GET", `/links/${pub.id}/stats?range=all`)).json.previousClicks === null);
const tpl = await api("POST", "/utm-templates", { name: "Mail", params: { source: "newsletter", medium: "email" } });
check("templates are private", tpl.status === 201 && (await api("GET", "/utm-templates")).json.templates.length === 1 && (await other("GET", "/utm-templates")).json.templates.length === 0);
check("only the owner deletes one", (await other("DELETE", `/utm-templates/${tpl.json.template.id}`)).status === 404 && (await api("DELETE", `/utm-templates/${tpl.json.template.id}`)).status === 200);
const dom = (await api("POST", "/domains", { hostname: "go.shop.example" })).json.domain;
const dp = (body: object) => api("PATCH", `/domains/${dom.id}`, body);
check("domain redirects", (await dp({ rootUrl: "https://shop.example/", notFoundUrl: "https://shop.example/lost" })).json.domain?.rootUrl === "https://shop.example/");
check("no loops", (await dp({ notFoundUrl: "https://go.shop.example/x" })).status === 400 && (await dp({ rootUrl: "https://go.shop.example/" })).status === 400);
check("blocked there too", (await dp({ rootUrl: "https://bad.example/" })).status === 400);
check("not somebody else's", (await other("PATCH", `/domains/${dom.id}`, { rootUrl: null })).status === 404);
await api("PATCH", "/admin/settings", { notFoundUrl: "https://home.example/" });
check("admin sets where unknown links go", (await api("GET", "/config")).json.notFoundUrl === "https://home.example/" && (await visit("/nothing2")).to === "https://home.example/");

console.log(`\norganise-route: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
