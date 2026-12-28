// Shortens the open tab through the server's public API. The key stays in this
// browser (chrome.storage.local) and is only ever sent to the server you typed.
const TEXT = {
  en: { connect: "Connect your server", server: "Address", key: "API key (from the API keys page)", save: "Connect", ending: "Custom ending (optional)", shorten: "Shorten this page", settings: "Change server", copied: "Copied. Paste it anywhere.", copy: "Copy again", denied: "The browser didn’t allow access to that server.", web: "Only web pages can be shortened.", failed: "The server didn’t answer.", key401: "The server didn’t accept that API key." },
  th: { connect: "เชื่อมกับเซิร์ฟเวอร์ของคุณ", server: "ที่อยู่", key: "คีย์ API (จากหน้าคีย์ API)", save: "เชื่อมต่อ", ending: "ตั้งชื่อท้ายลิงก์เอง (ไม่ใส่ก็ได้)", shorten: "ย่อลิงก์หน้านี้", settings: "เปลี่ยนเซิร์ฟเวอร์", copied: "คัดลอกแล้ว วางได้เลย", copy: "คัดลอกอีกครั้ง", denied: "เบราว์เซอร์ไม่อนุญาตให้เข้าถึงเซิร์ฟเวอร์นั้น", web: "ย่อได้เฉพาะหน้าเว็บ", failed: "เซิร์ฟเวอร์ไม่ตอบ", key401: "เซิร์ฟเวอร์ไม่รับคีย์นี้" },
};
const lang = navigator.language.startsWith("th") ? "th" : "en";
const t = TEXT[lang];
document.documentElement.lang = lang;
for (const el of document.querySelectorAll("[data-t]")) el.textContent = t[el.dataset.t];

const $ = (id) => document.getElementById(id);
const show = (id) => ["setup", "make", "done"].forEach((x) => ($(x).hidden = x !== id));
const fail = (msg) => {
  $("error").textContent = msg;
  $("error").hidden = !msg;
};

async function call(server, key, path, body) {
  let res;
  try {
    res = await fetch(`${server}/api/v1${path}`, {
      method: body ? "POST" : "GET",
      headers: { authorization: `Bearer ${key}`, ...(body ? { "content-type": "application/json" } : {}) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error(t.failed);
  }
  const json = await res.json().catch(() => ({}));
  if (res.status === 401) throw new Error(t.key401);
  if (!res.ok) throw new Error(typeof json.error === "string" ? json.error : t.failed);
  return json;
}

/** Run a form's work with its button locked and any problem shown. */
const busy = (form, work) => async (e) => {
  e.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  fail("");
  try {
    await work();
  } catch (err) {
    fail(err.message);
  } finally {
    button.disabled = false;
  }
};

$("setup").addEventListener("submit", busy($("setup"), async () => {
  const server = new URL($("server").value).origin;
  const key = $("key").value.trim();
  if (!(await chrome.permissions.request({ origins: [`${server}/*`] }))) throw new Error(t.denied);
  await call(server, key, "/projects");
  await chrome.storage.local.set({ server, key });
  await start();
}));

$("make").addEventListener("submit", busy($("make"), async () => {
  const { server, key } = await chrome.storage.local.get(["server", "key"]);
  const slug = $("slug").value.trim();
  const { link } = await call(server, key, "/links", { destination: url, ...(slug ? { slug } : {}) });
  $("short").textContent = link.shortUrl.replace(/^https?:\/\//, "");
  $("short").href = link.shortUrl;
  show("done");
  $("copied").hidden = !(await copy());
}));

const copy = () => navigator.clipboard.writeText($("short").href).then(() => true, () => false);
$("copy").addEventListener("click", async () => ($("copied").hidden = !(await copy())));
$("settings").addEventListener("click", async () => {
  $("server").value = (await chrome.storage.local.get("server")).server ?? "";
  show("setup");
});

let url = "";
async function start() {
  const { server, key } = await chrome.storage.local.get(["server", "key"]);
  if (!server || !key) return show("setup");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  url = tab?.url ?? "";
  $("page").textContent = url;
  show("make");
  const web = /^https?:/.test(url);
  $("make").querySelector("button").disabled = !web;
  if (!web) fail(t.web);
}
void start();
