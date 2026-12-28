/** The page behind `<short link>+`: where a link goes and, when its owner allows
 *  it, how many people used it. Plain HTML, no script. */
import { htmlEsc, renderShell, type BrandBits } from "./brandPages";
import type { NameCount } from "./types";
import { visitorText } from "./visitorThai";

export interface PublicStats {
  total: number;
  /** Last 30 days, oldest first, one entry per day. */
  days: number[];
  countries: NameCount[];
  referrers: NameCount[];
  devices: NameCount[];
}

export interface LinkInfo {
  slug: string;
  /** Null when the link is password protected. */
  destination: string | null;
  /** Set for a link page. */
  pageTitle: string | null;
  varies: boolean;
  stats: PublicStats | null;
}

export function linkInfoHtml(cfg: BrandBits, support: { label: string; url: string }, info: LinkInfo): string {
  const t = (s: string) => htmlEsc(visitorText(s, cfg.lang ?? "en"));
  const num = (n: number) => n.toLocaleString("en-US");
  let host = info.destination ?? "";
  try {
    host = new URL(host).hostname;
  } catch {
    // shown as written
  }
  const where = info.pageTitle
    ? `<p class="dest">${t("A page with several links")}<strong>${htmlEsc(info.pageTitle)}</strong></p>`
    : info.destination
      ? `<p class="dest"><strong>${htmlEsc(host)}</strong><span class="url">${htmlEsc(info.destination)}</span></p>`
      : `<p class="dest">${t("This link asks for a password, so its destination is hidden.")}</p>`;
  const list = (title: string, items: NameCount[]) => {
    if (items.length === 0) return "";
    const max = Math.max(1, ...items.map((i) => i.count));
    return `<h2>${t(title)}</h2><ul>${items
      .map((i) => `<li><i style="width:${Math.round((i.count / max) * 100)}%"></i><span>${t(i.name)}</span><b>${num(i.count)}</b></li>`)
      .join("")}</ul>`;
  };
  let stats = "";
  if (info.stats) {
    const s = info.stats;
    const max = Math.max(1, ...s.days);
    const w = 300 / Math.max(1, s.days.length);
    const bars = s.days
      .map((n, i) => {
        const h = n ? Math.max(2, Math.round((n / max) * 56)) : 1;
        return `<rect x="${(i * w + 1).toFixed(1)}" y="${58 - h}" width="${(w - 2).toFixed(1)}" height="${h}" rx="1.5"${n ? "" : ' class="z"'}/>`;
      })
      .join("");
    stats = `<section class="stats"><p class="big">${num(s.total)}<span>${t("Clicks")}</span></p>${
      s.total
        ? `<h2>${t("Last 30 days")}</h2><svg viewBox="0 0 300 58" role="img" aria-label="${t("Last 30 days")}">${bars}</svg>${list("Countries", s.countries)}${list("Came from", s.referrers)}${list("Devices", s.devices)}`
        : `<p class="none">${t("No clicks yet")}</p>`
    }</section>`;
  }
  const css = `<style>.dest strong{margin-top:0}.url{display:block;margin-top:6px;font-size:12.5px;overflow-wrap:anywhere}.vary{margin:-10px auto 22px;max-width:36ch;color:var(--mut);font-size:13px}.stats{margin-top:26px;padding-top:22px;border-top:1px solid var(--bd);text-align:left}.big{margin:0;font-size:32px;font-weight:600;line-height:1.1;font-variant-numeric:tabular-nums}.big span{margin-left:8px;font-size:14px;font-weight:500;color:var(--mut)}.stats h2{margin:20px 0 8px;font-size:12.5px;font-weight:500;color:var(--mut)}.stats svg{display:block;width:100%;fill:var(--b)}.stats .z{fill:var(--bd)}.stats ul{list-style:none;margin:0;padding:0;display:grid;gap:4px}.stats li{position:relative;display:flex;justify-content:space-between;gap:12px;padding:5px 8px;font-size:14px;border-radius:6px;overflow:hidden}.stats li i{position:absolute;inset:0 auto 0 0;background:color-mix(in srgb,var(--b) 14%,transparent)}.stats li span,.stats li b{position:relative}.stats li span{min-width:0;overflow-wrap:anywhere}.stats li b{font-weight:600;font-variant-numeric:tabular-nums}.none{margin:12px 0 0;color:var(--mut);font-size:14px}</style>`;
  return renderShell(cfg, {
    title: `/${info.slug}`,
    heading: visitorText("Where this link goes", cfg.lang ?? "en"),
    sub: "",
    support,
    body: `${css}${where}${info.varies ? `<p class="vary">${t("Some visitors are sent to other pages, for example by country or device.")}</p>` : ""}<a class="btn" href="/${htmlEsc(info.slug)}" rel="noreferrer noopener">${t("Open link")}</a>${stats}`,
  });
}
