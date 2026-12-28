/** Every phrase the app shows has a Thai translation with the same placeholders. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { th } from "../src/i18n/th";

// Names, units and samples that read the same in Thai.
const SAME = new Set([
  "@acme", "AI", "Android", "Claude Code", "Claude Desktop / Cursor (mcp-remote)", "Cloudflare API token",
  "Cloudflare D1", "Facebook", "JPEG", "LINE", "PNG", "Postgres", "SVG", "TH", "Webhooks",
  "Windows · macOS · Linux", "Workers Custom Domain", "Zone ID", "email", "go.yourbrand.com/abc", "iOS",
  "example.com/page,promo,marketing q1\nhttps://blog.site/post", "malware.example\nspam.test", "newsletter",
  "pricing\nblog", "utm_{0}", "you@example.com", "· via {0}",
]);
const problems: string[] = [];
const holes = (s: string) => new Set(s.match(/\{\d+\}/g) ?? []);
for (const [en, t] of Object.entries(th)) {
  for (const h of holes(t)) if (!holes(en).has(h)) problems.push(`${JSON.stringify(en)}: ${h} is not in the English`);
}
let used = 0;
for (const f of readdirSync("src", { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f))) {
  const path = join("src", f);
  const sf = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true);
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && /^trx?$/.test(n.expression.getText(sf)) && n.arguments[0] && ts.isStringLiteralLike(n.arguments[0])) {
      used++;
      const key = n.arguments[0].text;
      if (!(key in th) && !SAME.has(key) && !/must be used within/.test(key)) problems.push(`${path}: ${JSON.stringify(key)} has no Thai`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(`i18n: ${used} phrases checked, ${Object.keys(th).length} translations`);
