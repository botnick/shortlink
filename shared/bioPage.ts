/**
 * A link page: one short address showing a list of buttons. Rendered to plain
 * HTML with no script, so it costs the Worker a string and the phone nothing.
 * Pure, because the editor shows its live preview with this same function.
 */
import { CONTACT_ITEM, type LinkPage, type PageContact } from "./types";

export interface BioPageOptions {
  /** Absolute URL of the page, for social cards. "" in the editor preview. */
  url: string;
  image: string | null;
  /** Absolute image URL for social cards. */
  ogImage?: string;
  appName: string;
  /** Where a button points. The live page counts the tap first. */
  href: (itemId: string, url: string) => string;
  indexable?: boolean;
}

const esc = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** White text unless it would be hard to read on `hex` (contrast under 4:1), then
 *  black. Taking the higher contrast instead puts black on ordinary brand reds. */
export function readableOn(hex: string): "#000000" | "#ffffff" {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return 1.05 / (l + 0.05) < 4 ? "#000000" : "#ffffff";
}

const LIGHT = "--bg:#f6f6f7;--fg:#18181b;--mut:#5b5b64";
const DARK = "--bg:#0f0f12;--fg:#fafafa;--mut:#a6a6b0";

export function bioPageHtml(p: LinkPage, o: BioPageOptions): string {
  const color = /^#[0-9a-fA-F]{6}$/.test(p.color) ? p.color : "#e23a2e";
  const vars =
    p.theme === "dark"
      ? `:root{color-scheme:dark;${DARK}}`
      : p.theme === "light"
        ? `:root{color-scheme:light;${LIGHT}}`
        : `:root{color-scheme:light dark;${LIGHT}}@media(prefers-color-scheme:dark){:root{${DARK}}}`;
  const title = esc(p.title);
  const card = o.url
    ? `<link rel="canonical" href="${esc(o.url)}"><meta property="og:type" content="profile"><meta property="og:title" content="${title}"><meta property="og:url" content="${esc(o.url)}"><meta property="og:site_name" content="${esc(o.appName)}"><meta name="twitter:card" content="summary">` +
      (p.bio ? `<meta name="description" content="${esc(p.bio)}"><meta property="og:description" content="${esc(p.bio)}">` : "") +
      (o.ogImage ? `<meta property="og:image" content="${esc(o.ogImage)}">` : "")
    : "";
  const avatar = o.image
    ? `<img src="${esc(o.image)}" alt="" width="96" height="96">`
    : `<div class="ph" aria-hidden="true">${esc([...p.title.trim()][0]?.toUpperCase() ?? "")}</div>`;
  const items = p.items
    .map((i) =>
      i.kind === "heading"
        ? `<li><h2>${esc(i.label)}</h2></li>`
        : i.kind === "text"
          ? `<li><p class="txt">${esc(i.label)}</p></li>`
          : // Phones open mail and calls straight from the page; a redirect to
            // them is unreliable, so those taps aren't counted.
            `<li><a href="${esc(/^(mailto|tel):/i.test(i.url) ? i.url : o.href(i.id, i.url))}" rel="noopener">${esc(i.label)}</a></li>`,
    )
    .join("");
  const contact = p.contact
    ? `<p class="save"><a href="${esc(o.href(CONTACT_ITEM, ""))}" rel="noopener">${esc(p.contact.label)}</a></p>`
    : "";
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">${o.indexable === false ? '<meta name="robots" content="noindex">' : ""}<title>${title}</title>${card}<style>
${vars}
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;background:var(--bg);color:var(--fg);font:16px/1.5 "IBM Plex Sans Thai",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;-webkit-font-smoothing:antialiased;padding:max(48px,env(safe-area-inset-top)) max(20px,env(safe-area-inset-right)) max(28px,env(safe-area-inset-bottom)) max(20px,env(safe-area-inset-left));display:flex;flex-direction:column;align-items:center}
main{width:100%;max-width:560px;flex:1;text-align:center}
img,.ph{width:96px;height:96px;border-radius:50%;object-fit:cover;margin:0 auto 16px;display:block}
.ph{background:${color};color:${readableOn(color)};font-size:40px;font-weight:600;line-height:96px}
h1{margin:0;font-size:24px;line-height:1.3;font-weight:600;overflow-wrap:anywhere;text-wrap:balance}
.bio{margin:8px auto 0;max-width:42ch;color:var(--mut);white-space:pre-line;overflow-wrap:anywhere}
ul{list-style:none;margin:28px 0 0;padding:0;display:grid;gap:12px}
a{display:flex;align-items:center;justify-content:center;min-height:56px;padding:12px 20px;border-radius:14px;background:${color};color:${readableOn(color)};font-weight:600;text-decoration:none;overflow-wrap:anywhere;transition:transform .12s ease-out}
li a{word-break:break-word}
h2{margin:16px 0 0;font-size:16px;font-weight:600;overflow-wrap:anywhere}
.txt{margin:0 auto;max-width:48ch;color:var(--mut);white-space:pre-line;overflow-wrap:anywhere}
.save{margin:12px 0 0}
.save a{background:none;color:var(--fg);box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--fg) 28%,transparent)}
a:active{transform:scale(.98)}
a:focus-visible{outline:3px solid var(--fg);outline-offset:3px}
footer{margin-top:40px;font-size:13px;color:var(--mut)}
@media(prefers-reduced-motion:reduce){a{transition:none}}
</style></head><body><main>${avatar}<h1>${title}</h1>${p.bio ? `<p class="bio">${esc(p.bio)}</p>` : ""}<ul>${items}</ul>${contact}</main><footer>${esc(o.appName)}</footer></body></html>`;
}

/** vCard 3.0, which iPhone and Android both open in their contacts app. */
export function contactCard(c: PageContact): string {
  const v = (s: string) => s.replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/[,;]/g, (m) => `\\${m}`);
  return [
    "BEGIN:VCARD",
    "VERSION:3.0",
    `N:;${v(c.name)};;;`,
    `FN:${v(c.name)}`,
    c.org && `ORG:${v(c.org)}`,
    c.phone && `TEL;TYPE=CELL:${v(c.phone)}`,
    c.email && `EMAIL:${v(c.email)}`,
    "END:VCARD",
  ]
    .filter(Boolean)
    .join("\r\n")
    .concat("\r\n");
}
