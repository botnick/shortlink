/** Files exported by other shorteners read correctly. Pure, no server. */
import { parseImport } from "../src/lib/importLinks";
let pass = 0, fail = 0;
const eq = (name: string, text: string, want: unknown) => {
  const got = JSON.stringify(parseImport(text));
  const ok = got === JSON.stringify(want);
  ok ? pass++ : fail++;
  console.log(`  ${ok ? "✓" : "✗"} ${name}`, ok ? "" : got);
};
const D = "https://a.example/x?b=1,2";
eq("plain lines", "a.example/x,promo,one two\n\nhttps://b.example", [{ destination: "https://a.example/x", slug: "promo", tags: ["one", "two"] }, { destination: "https://b.example" }]);
eq("this app", `destination,slug,tags,note,short_url,clicks\r\n"${D}",promo,"summer sale|two","say ""hi"", ok",https://go.x/promo,5\r\n`, [{ destination: D, slug: "promo", tags: ["summer sale", "two"], note: 'say "hi", ok' }]);
eq("Bitly", `Title,Bitlink,Long URL,Created,Tags\nMy page,bit.ly/abc123,"${D}",2026-01-01,news`, [{ destination: D, slug: "abc123", tags: ["news"], note: "My page" }]);
eq("Dub", `link,url,clicks,tags\nhttps://dub.sh/launch,${"https://a.example/"},3,"one, two"`, [{ destination: "https://a.example/", slug: "launch", tags: ["one", "two"] }]);
eq("Rebrandly", `Title,Slashtag,Destination URL\nHome,home,https://a.example/`, [{ destination: "https://a.example/", slug: "home", note: "Home" }]);
eq("YOURLS", `keyword;url;title\noz;https://a.example/;Oz`, [{ destination: "https://a.example/", slug: "oz", note: "Oz" }]);
eq("Kutt", `target,address,description\nhttps://a.example/,k1x,`, [{ destination: "https://a.example/", slug: "k1x" }]);
eq("Shlink", `createdAt,shortUrl,longUrl,title,tags,visits\n2026-01-01,https://s.test/zz9,https://a.example/,T,x|y,0`, [{ destination: "https://a.example/", slug: "zz9", tags: ["x", "y"], note: "T" }]);
eq("Excel: tabs and a byte-order mark", "\uFEFFShort Link\tOriginal URL\nhttps://s.test/aaa/\thttps://a.example/", [{ destination: "https://a.example/", slug: "aaa" }]);
eq("a line break inside quotes", 'url,note\nhttps://a.example/,"one\ntwo"', [{ destination: "https://a.example/", note: "one\ntwo" }]);
eq("a defused formula comes back", "destination,note\nhttps://a.example/,'=1+1", [{ destination: "https://a.example/", note: "=1+1" }]);
eq("nothing", "\n\n", []);
console.log(`\nimport-csv: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
