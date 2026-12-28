/**
 * Live test of link pages, shared projects, reset links, the app manifest and
 * who may do what, over HTTP against a dev server with an EMPTY throwaway
 * database.
 *
 * Run: BASE=http://localhost:5173 SETUP_TOKEN=… npx tsx tests/sharing-pages.ts
 */
const BASE = process.env.BASE ?? "http://localhost:5173";
const HUMAN = "Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const PASS = "correct horse battery";

let pass = 0, fail = 0;
const check = (name: string, ok: boolean, extra?: unknown) => {
  ok ? pass++ : fail++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}`, ok ? "" : (JSON.stringify(extra) ?? ""));
};
/** One signed-in person. */
function person() {
  let cookie = "";
  return async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(`${BASE}/api${path}`, {
      method,
      headers: { origin: BASE, "user-agent": HUMAN, ...(cookie && !headers.authorization ? { cookie } : {}), ...(body ? { "content-type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.getSetCookie()[0];
    if (set) cookie = set.split(";")[0];
    const text = await res.text();
    return { status: res.status, json: text.startsWith("{") ? JSON.parse(text) : text };
  };
}
const visit = async (path: string, ua = HUMAN, form?: string) => {
  const res = await fetch(`${BASE}/${path}`, {
    redirect: "manual", method: form ? "POST" : "GET", body: form,
    headers: { origin: BASE, "user-agent": ua, ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) },
  });
  return { status: res.status, to: res.headers.get("location"), html: await res.text(), cache: res.headers.get("cache-control") };
};
const settle = () => new Promise((r) => setTimeout(r, 700)); // clicks are logged after the answer

const admin = person(), editor = person(), viewer = person(), stranger = person();
await admin("POST", "/setup", { token: process.env.SETUP_TOKEN, email: "t@example.com", password: PASS, appName: "Test", registrationEnabled: true });
await admin("PATCH", "/admin/settings", { challengeMode: "disabled", authRateLimit: 0, blockedDomains: ["bad.example"] });
for (const [p, email] of [[editor, "ed@example.com"], [viewer, "vi@example.com"], [stranger, "st@example.com"]] as const) {
  const r = await p("POST", "/auth/register", { email, password: PASS });
  if (r.status !== 201) console.log("register", r);
}

console.log("Link pages");
const items = [
  { id: "aaaaaa11", label: "Shop <b>", url: "https://shop.example/?a=1&b=2" },
  { id: "bbbbbb22", label: "ไลน์", url: "https://line.example/" },
];
if ((await admin("GET", "/auth/me")).json.user?.role !== "admin") throw new Error("setup failed: is the database empty?");
const page = { title: "ร้าน \"A\" <script>", bio: "Open daily", theme: "auto", color: "#112233", items };
const made = await admin("POST", "/links", { slug: "mypage", page });
check("created without a destination", made.status === 201 && made.json.link.page.items.length === 2, made);
let v = await visit("mypage");
check("opens as a page", v.status === 200 && v.html.includes("ไลน์") && v.html.includes('href="/mypage?b=bbbbbb22"'), v.status);
check("text can't become markup", !v.html.includes("<script>") && !v.html.includes("Shop <b>"));
check("never cached, so every visit counts", v.cache === "private, no-store", v.cache);
check("has its own card tags", v.html.includes('property="og:title"'));
v = await visit("mypage?b=aaaaaa11");
check("a button goes to its address", v.to === items[0].url, v);
await visit("mypage?b=aaaaaa11");
check("an unknown button shows the page", (await visit("mypage?b=nothere")).status === 200);
await visit("mypage?b=bbbbbb22", "curl/8.0 automated client");
await settle();
const id = made.json.link.id;
const stats = (await admin("GET", `/links/${id}/stats`)).json;
check("visits and taps are counted apart", stats.totalClicks === 2 && stats.taps.length === 1 && stats.taps[0].count === 2, [stats.totalClicks, stats.taps]);
check("taps don't raise the click count", (await admin("GET", `/links/${id}`)).json.link.clickCount === 2);
check("blocked addresses are refused in buttons", (await admin("POST", "/links", { page: { ...page, items: [{ ...items[0], url: "https://bad.example/" }] } })).status === 400);
check("scripts are refused as addresses", (await admin("POST", "/links", { page: { ...page, items: [{ ...items[0], url: "javascript:alert(1)" }] } })).status === 400);
check("needs a destination or a page", (await admin("POST", "/links", { slug: "nothing" })).status === 400);
await admin("PATCH", `/links/${id}`, { page: { ...page, items: [items[1]] } });
v = await visit("mypage");
check("an edit shows at once", v.html.includes("ไลน์") && !v.html.includes("Shop"));
await admin("PATCH", `/links/${id}`, { password: "letmein" });
check("a password hides it", !(await visit("mypage")).html.includes("ไลน์"));
v = await visit("api/unlock/mypage", HUMAN, "password=letmein");
check("the password opens it, buttons still work", v.html.includes('href="/mypage?b=bbbbbb22"') && (await visit("mypage?b=bbbbbb22")).to === items[1].url);
await admin("PATCH", `/links/${id}`, { password: null, maxClicks: 1 + (await admin("GET", `/links/${id}`)).json.link.clickCount });
await visit("mypage");
await settle();
check("the click limit closes the page", (await visit("mypage")).status === 410);
check("but the last visitor's buttons work", (await visit("mypage?b=bbbbbb22")).to === items[1].url);
await admin("PATCH", `/links/${id}`, { isActive: false });
check("a paused page closes its buttons too", (await visit("mypage?b=bbbbbb22")).status === 410);
const plain = (await admin("POST", "/links", { slug: "plain", destination: "https://a.example/" })).json.link;
check("a normal link can't turn into a page", (await admin("PATCH", `/links/${plain.id}`, { page })).status === 400);
check("LINE's in-app browser gets the link itself", (await visit("plain", "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari Line/15.1.0")).to === "https://a.example/");

console.log("Shared projects");
const project = (await admin("POST", "/projects", { name: "Team" })).json.project;
const secret = (await admin("POST", "/links", { slug: "teamlink", destination: "https://t.example/", projectId: project.id })).json.link;
const invite = async (role: string) => (await admin("POST", `/projects/${project.id}/invites`, { role })).json.url.split("#")[1];
const edToken = await invite("editor");
check("the invitation says what it is", (await editor("POST", "/projects/invite", { token: edToken })).json.projectName === "Team");
check("signed-out people can't use it", (await person()("POST", "/projects/join", { token: edToken })).status === 401);
check("opening your own doesn't use it up", (await admin("POST", "/projects/join", { token: edToken })).status === 200);
check("the editor gets in", (await editor("POST", "/projects/join", { token: edToken })).status === 200);
check("it works once", (await stranger("POST", "/projects/join", { token: edToken })).status === 404);
check("the viewer gets in", (await viewer("POST", "/projects/join", { token: await invite("viewer") })).status === 200);
const raced = await invite("viewer");
const race = await Promise.all([stranger("POST", "/projects/join", { token: raced }), stranger("POST", "/projects/join", { token: raced })]);
check("two clicks at once let one in", race.filter((r) => r.status === 200).length === 1, race);
const strangerId = (await stranger("GET", "/auth/me")).json.user.id;
await admin("DELETE", `/projects/${project.id}/members/${strangerId}`);

const list = (p: typeof admin) => p("GET", `/links?projectId=${project.id}`);
check("members see the links", (await list(editor)).json.links.length === 1 && (await list(viewer)).json.links.length === 1);
check("a removed person sees nothing", (await list(stranger)).json.links.length === 0);
check("only an editor is told they can edit", (await list(editor)).json.links[0].canEdit === true && (await list(viewer)).json.links[0].canEdit === false);
const all = (await editor("GET", "/links")).json.links;
check("shared links stay out of your own list", all.length === 0, all.length);
const added = await editor("POST", "/links", { slug: "byeditor", destination: "https://e.example/", projectId: project.id });
check("an editor adds links", added.status === 201);
check("they belong to the owner", (await admin("GET", `/links/${added.json.link.id}`)).status === 200);
check("an editor edits", (await editor("PATCH", `/links/${secret.id}`, { destination: "https://t2.example/" })).status === 200 && (await visit("teamlink")).to === "https://t2.example/");
const mine = (await editor("GET", "/projects")).json;
await editor("PATCH", `/links/${secret.id}`, { projectId: mine.defaultProjectId });
check("an editor can't move a link away", (await admin("GET", `/links/${secret.id}`)).json.link.projectId === project.id);
check("a viewer sees stats", (await viewer("GET", `/links/${secret.id}/stats`)).status === 200);
check("a viewer can't edit, delete, add or import", (await Promise.all([
  viewer("PATCH", `/links/${secret.id}`, { isActive: false }), viewer("DELETE", `/links/${secret.id}`),
  viewer("POST", "/links", { destination: "https://v.example/", projectId: project.id }),
  viewer("POST", "/links/import", { rows: [{ destination: "https://v.example/" }], projectId: project.id }),
])).every((r) => r.status === 403));
check("a stranger can't see, edit or read stats", (await Promise.all([
  stranger("GET", `/links/${secret.id}`), stranger("PATCH", `/links/${secret.id}`, { isActive: false }),
  stranger("GET", `/links/${secret.id}/stats`), stranger("GET", `/links/${secret.id}/activity`),
  stranger("GET", `/links/${secret.id}/clicks.csv`), stranger("GET", `/links/${secret.id}/aliases`), stranger("DELETE", `/links/${secret.id}`),
])).every((r) => r.status === 404));
check("members can't manage the project", (await Promise.all([
  editor("PATCH", `/projects/${project.id}`, { name: "Mine" }), editor("DELETE", `/projects/${project.id}`),
  editor("GET", `/projects/${project.id}/team`), editor("POST", `/projects/${project.id}/invites`, { role: "editor" }),
  editor("PATCH", `/projects/${project.id}/members/${strangerId}`, { role: "editor" }), editor("DELETE", `/projects/${project.id}/members/${strangerId}`),
])).every((r) => r.status === 404));
const key = (await admin("POST", "/keys", { name: "k" })).json;
const bearer = { authorization: `Bearer ${key.secret ?? key.token ?? key.key}` };
check("an API key works for links", (await person()("GET", "/v1/links", undefined, bearer)).status === 200, key);
check("an API key can't invite people", [403, 404].includes((await person()("POST", `/projects/${project.id}/invites`, { role: "editor" }, bearer)).status));
const edId = (await editor("GET", "/auth/me")).json.user.id;
await admin("PATCH", `/projects/${project.id}/members/${edId}`, { role: "viewer" });
check("a changed role applies at once", (await editor("PATCH", `/links/${secret.id}`, { isActive: false })).status === 403);
check("a member can leave", (await editor("DELETE", `/projects/${project.id}/members/${edId}`)).status === 200 && (await list(editor)).json.links.length === 0);
await admin("PATCH", "/admin/settings", { maxProjectMembers: 1 });
check("the member limit holds", (await admin("POST", `/projects/${project.id}/invites`, { role: "viewer" })).status === 409);

console.log("Reset links");
check("hidden until mail is set up", (await admin("GET", "/config")).json.passwordResetEnabled === false && (await person()("POST", "/auth/forgot", { email: "ed@example.com" })).status === 404);
check("members can't make reset links", (await viewer("POST", `/admin/users/${edId}/reset-link`)).status === 403);
const token = (await admin("POST", `/admin/users/${edId}/reset-link`)).json.url.split("#")[1];
check("a made-up token fails", (await person()("POST", "/auth/reset", { token: "0".repeat(64), password: "a new password" })).status === 400);
check("a short password doesn't use the link up", (await person()("POST", "/auth/reset", { token, password: "short" })).status === 400);
check("the link sets a password", (await person()("POST", "/auth/reset", { token, password: "a new password" })).status === 200);
check("and works once", (await person()("POST", "/auth/reset", { token, password: "another password" })).status === 400);
check("old sessions are closed", (await editor("GET", "/auth/me")).json.user === null);
check("the new password works, the old one doesn't", (await person()("POST", "/auth/login", { email: "ed@example.com", password: "a new password" })).status === 200 && (await person()("POST", "/auth/login", { email: "ed@example.com", password: PASS })).status === 401);
const saved = (await admin("PATCH", "/admin/settings", { emailFrom: "no-reply@example.com", emailApiKey: "re_test_not_real", emailDailyLimit: 5 })).json;
check("the mail key is never sent back", saved.emailKeySet === true && !JSON.stringify(saved).includes("re_test"));
check("then it's offered", (await admin("GET", "/config")).json.passwordResetEnabled === true);
const known = await person()("POST", "/auth/forgot", { email: "nobody@example.com" });
check("it doesn't say who has an account", known.status === 200 && known.json.ok === true, known);
await admin("PATCH", "/admin/settings", { emailApiKey: "" });
check("removing the key turns it off", (await admin("GET", "/config")).json.passwordResetEnabled === false);

console.log("App");
const mf = await fetch(`${BASE}/manifest.webmanifest`);
const m = await mf.json() as { name: string; icons: { src: string }[]; share_target: { action: string } };
check("manifest carries this instance's name", (mf.headers.get("content-type") ?? "").includes("manifest+json") && m.name === "Test" && m.share_target.action === "/dashboard/links/new", m);
check("its icons exist", (await Promise.all(m.icons.map((i) => fetch(new URL(i.src, BASE))))).every((r) => (r.headers.get("content-type") ?? "").startsWith("image/")));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
