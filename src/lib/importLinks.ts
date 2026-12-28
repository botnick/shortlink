/** Read a list of links from pasted lines or a CSV exported by another shortener
 *  (Bitly, Dub, Rebrandly, Short.io, YOURLS, Kutt, Shlink, Sink) or by this app. */
export interface ImportRow {
  destination: string;
  slug?: string;
  tags?: string[];
  note?: string;
}

/** RFC 4180 with a guessed separator: Excel writes ; or tabs in some countries. */
function parseCsv(text: string): string[][] {
  const first = text.slice(0, text.search(/\r?\n|$/));
  const sep = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (text[i + 1] === '"') cell += text[++i];
      else quoted = false;
    } else if (ch === '"' && cell.trim() === "") {
      quoted = true;
      cell = "";
    } else if (ch === sep || ch === "\n") {
      row.push(cell.trim());
      cell = "";
      if (ch === "\n") {
        rows.push(row);
        row = [];
      }
    } else if (ch !== "\r") cell += ch;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((r) => r.some(Boolean));
}

const norm = (h: string) => h.toLowerCase().replace(/[^a-z]/g, "");
/** Column names, best first. "url" and "link" mean different things to different
 *  apps, so they only count when nothing clearer is there. */
const COLUMNS = {
  destination: ["destination", "destinationurl", "longurl", "originalurl", "targeturl", "target", "redirecturl", "url"],
  slug: ["slug", "shortcode", "backhalf", "custombackhalf", "keyword", "key", "alias", "address", "path", "slashtag"],
  short: ["shorturl", "shortlink", "bitlink", "custombitlink", "link"],
  tags: ["tags", "tag", "labels"],
  note: ["note", "notes", "title", "comments", "comment", "description"],
} as const;

const withScheme = (v: string) => (v && !/^[a-z][a-z0-9+.-]*:\/\//i.test(v) ? `https://${v}` : v);
const lastPart = (v: string) => v.replace(/[?#].*$/, "").replace(/\/+$/, "").split("/").pop() ?? "";
const unquote = (v: string) => v.replace(/^'(?=[=+\-@])/, "");

export function parseImport(text: string): ImportRow[] {
  const rows = parseCsv(text.replace(/^\uFEFF/, ""));
  if (rows.length === 0) return [];
  const head = rows[0].map(norm);
  const col = (names: readonly string[]) => names.map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1;
  const at = {
    destination: col(COLUMNS.destination),
    slug: col(COLUMNS.slug),
    short: col(COLUMNS.short),
    tags: col(COLUMNS.tags),
    note: col(COLUMNS.note),
  };
  // A header names its columns; an address in the first cell means there is none.
  const header = at.destination >= 0 && !/[./]/.test(rows[0][at.destination]);
  const splitTags = (v: string, re: RegExp) => {
    const tags = v.split(re).map((t) => t.trim().slice(0, 40)).filter(Boolean).slice(0, 20);
    return tags.length ? tags : undefined;
  };
  const get = (r: string[], i: number) => (i >= 0 ? (r[i] ?? "") : "");
  const out = header
    ? rows.slice(1).map((r) => ({
        destination: withScheme(get(r, at.destination)),
        slug: get(r, at.slug).replace(/^\//, "") || lastPart(get(r, at.short)) || undefined,
        // With real columns only list separators split, so "summer sale" stays one tag.
        tags: splitTags(get(r, at.tags), /[|;,]+/),
        note: unquote(get(r, at.note)).slice(0, 500) || undefined,
      }))
    : rows.map((r) => ({
        destination: withScheme(r[0]),
        slug: r[1] || undefined,
        tags: splitTags(r[2] ?? "", /[ |;]+/),
        note: unquote(r[3] ?? "").slice(0, 500) || undefined,
      }));
  return out.filter((r) => r.destination);
}
