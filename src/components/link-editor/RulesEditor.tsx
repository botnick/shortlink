import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { MAX_RULES, type LinkRule } from "@shared/types";
import { isHttpUrl } from "@/lib/linkForm";
import { cn } from "@/lib/utils";
import { locale, tr } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type Kind = "languages" | "time" | "query" | "devices" | "countries";
const KINDS: { kind: Kind; label: string }[] = [
  { kind: "languages", label: tr("Browser language") },
  { kind: "time", label: tr("Day and time") },
  { kind: "query", label: tr("Parameter in the link") },
  { kind: "devices", label: tr("Device") },
  { kind: "countries", label: tr("Country") },
];
const DEVICES = [
  { value: "ios", label: "iPhone, iPad" },
  { value: "android", label: "Android" },
  { value: "desktop", label: tr("Computer") },
] as const;
// 4 Jan 1970 was a Sunday.
const WEEKDAYS = Array.from({ length: 7 }, (_, i) =>
  new Date(Date.UTC(1970, 0, 4 + i)).toLocaleDateString(locale, { weekday: "short", timeZone: "UTC" }),
);
const myZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const start: Record<Kind, () => Partial<LinkRule>> = {
  languages: () => ({ languages: [] }),
  time: () => ({ time: { from: "09:00", to: "17:00", days: [], tz: myZone() } }),
  query: () => ({ query: { key: "", value: "" } }),
  devices: () => ({ devices: ["ios", "android"] }),
  countries: () => ({ countries: [] }),
};
const codes = (v: string) => v.split(/[\s,]+/).filter(Boolean);

/** Codes typed as "th, en". Keeps the text as typed, and follows the rule when
 *  rules are reordered under it. */
function CodesInput({ value, onChange, upper, ...rest }: { value: string[]; onChange: (v: string[]) => void; upper?: boolean; label: string; placeholder: string }) {
  const read = (t: string) => codes(upper ? t.toUpperCase() : t.toLowerCase());
  const [text, setText] = useState(value.join(", "));
  const shown = read(text).join() === value.join() ? text : value.join(", ");
  return (
    <Input
      aria-label={rest.label}
      placeholder={rest.placeholder}
      value={shown}
      onChange={(e) => {
        setText(e.target.value);
        onChange(read(e.target.value));
      }}
      autoCapitalize={upper ? "characters" : "none"}
      spellCheck={false}
    />
  );
}

/** Rules as the server takes them: unfinished conditions and empty rules dropped. */
export function cleanRules(rules: LinkRule[]): LinkRule[] {
  return rules
    .map((r) => {
      const out: LinkRule = { url: r.url.trim() };
      if (r.countries?.length) out.countries = r.countries;
      if (r.devices?.length) out.devices = r.devices;
      if (r.languages?.length) out.languages = r.languages;
      if (r.query?.key.trim()) out.query = { key: r.query.key.trim(), value: r.query.value };
      if (r.time && (r.time.from || r.time.to || r.time.days?.length)) {
        out.time = {
          ...(r.time.from ? { from: r.time.from } : {}),
          ...(r.time.to ? { to: r.time.to } : {}),
          ...(r.time.days?.length ? { days: r.time.days } : {}),
          tz: r.time.tz,
        };
      }
      return out;
    })
    .filter((r) => r.url || Object.keys(r).length > 1);
}

export function rulesError(rules: LinkRule[]): string | null {
  for (const r of rules) {
    if (!isHttpUrl(r.url)) return tr("Every rule needs a full web address to send people to");
    if (Object.keys(r).length === 1) return tr("Every rule needs a condition");
    if (r.countries?.some((c) => !/^[A-Z]{2}$/.test(c))) return tr("Countries are 2-letter codes, like TH");
    if (r.languages?.some((l) => !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(l))) return tr("Languages are codes, like th or en");
    if (r.time?.from && r.time.from === r.time.to) return tr("The hours can’t start and end at the same time");
  }
  return null;
}

const chip = "flex min-h-9 cursor-pointer items-center rounded-md border px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/10 has-[:checked]:text-primary has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring";

export function RulesEditor({ rules, onChange }: { rules: LinkRule[]; onChange: (r: LinkRule[]) => void }) {
  const patch = (i: number, p: Partial<LinkRule>) => onChange(rules.map((r, n) => (n === i ? { ...r, ...p } : r)));
  const drop = (i: number, k: Kind) =>
    onChange(rules.map((r, n) => (n === i ? (Object.fromEntries(Object.entries(r).filter(([x]) => x !== k)) as unknown as LinkRule) : r)));
  const swap = (i: number, by: number) => {
    const next = [...rules];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    onChange(next);
  };
  const addMenu = (label: string, options: typeof KINDS, pick: (k: Kind) => void) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="min-h-9"><Plus className="size-4" />{label}</Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        {options.map((k) => (
          <DropdownMenuItem key={k.kind} className="py-2.5" onClick={() => pick(k.kind)}>{k.label}</DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <div className="space-y-3">
      <ol className="space-y-3">
        {rules.map((r, i) => {
          const has = KINDS.filter((k) => r[k.kind] !== undefined);
          const left = KINDS.filter((k) => r[k.kind] === undefined);
          const badUrl = Boolean(r.url.trim() && !isHttpUrl(r.url));
          return (
            <li key={i} className="space-y-3 rounded-xl border bg-background p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-medium">{tr("Rule {0}", { 0: i + 1 })}</span>
                <span className="-my-1 flex">
                  <Button type="button" variant="ghost" size="icon" disabled={i === 0} onClick={() => swap(i, -1)} title={tr("Move up")} aria-label={tr("Move rule {0} up", { 0: i + 1 })}><ArrowUp /></Button>
                  <Button type="button" variant="ghost" size="icon" disabled={i === rules.length - 1} onClick={() => swap(i, 1)} title={tr("Move down")} aria-label={tr("Move rule {0} down", { 0: i + 1 })}><ArrowDown /></Button>
                  <Button type="button" variant="ghost" size="icon" onClick={() => onChange(rules.filter((_, n) => n !== i))} title={tr("Remove")} aria-label={tr("Remove rule {0}", { 0: i + 1 })}><Trash2 /></Button>
                </span>
              </div>
              {has.map(({ kind, label }) => (
                <fieldset key={kind} className="min-w-0">
                  <legend className="float-left mb-1 text-xs text-muted-foreground">{label}</legend>
                  {has.length > 1 && (
                    <button type="button" onClick={() => drop(i, kind)} aria-label={tr("Remove {0}", { 0: label })} title={tr("Remove")} className="float-right -mr-1 rounded p-1 text-muted-foreground hover:text-foreground">
                      <X className="size-3.5" />
                    </button>
                  )}
                  <div className="clear-both">
                    {kind === "languages" && (
                      <CodesInput label={label} value={r.languages!} onChange={(languages) => patch(i, { languages })} placeholder="th, en" />
                    )}
                    {kind === "countries" && (
                      <CodesInput label={label} upper value={r.countries!} onChange={(countries) => patch(i, { countries })} placeholder="TH, LA" />
                    )}
                    {kind === "devices" && (
                      <div className="flex flex-wrap gap-2">
                        {DEVICES.map((d) => (
                          <label key={d.value} className={chip}>
                            <input
                              type="checkbox"
                              className="sr-only"
                              checked={r.devices!.includes(d.value)}
                              onChange={(e) => patch(i, { devices: e.target.checked ? [...r.devices!, d.value] : r.devices!.filter((x) => x !== d.value) })}
                            />
                            {d.label}
                          </label>
                        ))}
                      </div>
                    )}
                    {kind === "query" && (
                      <div className="flex items-center gap-2">
                        <Input aria-label={tr("Parameter name")} value={r.query!.key} onChange={(e) => patch(i, { query: { ...r.query!, key: e.target.value } })} placeholder="ref" autoCapitalize="none" spellCheck={false} />
                        <span className="text-muted-foreground">=</span>
                        <Input aria-label={tr("Parameter value")} value={r.query!.value} onChange={(e) => patch(i, { query: { ...r.query!, value: e.target.value } })} placeholder={tr("anything")} autoCapitalize="none" spellCheck={false} />
                      </div>
                    )}
                    {kind === "time" && (
                      <div className="space-y-2">
                        <div className="flex items-center gap-2">
                          <Input type="time" aria-label={tr("From")} value={r.time!.from ?? ""} onChange={(e) => patch(i, { time: { ...r.time!, from: e.target.value } })} />
                          <span className="shrink-0 text-sm text-muted-foreground">{tr("to")}</span>
                          <Input type="time" aria-label={tr("Until")} value={r.time!.to ?? ""} onChange={(e) => patch(i, { time: { ...r.time!, to: e.target.value } })} />
                        </div>
                        <div className="grid grid-cols-7 gap-1">
                          {WEEKDAYS.map((name, d) => (
                            <label key={d} className={cn(chip, "justify-center px-0 text-xs")}>
                              <input
                                type="checkbox"
                                className="sr-only"
                                checked={r.time!.days?.includes(d) ?? false}
                                onChange={(e) => patch(i, { time: { ...r.time!, days: e.target.checked ? [...(r.time!.days ?? []), d].sort() : r.time!.days!.filter((x) => x !== d) } })}
                              />
                              {name}
                            </label>
                          ))}
                        </div>
                        <p className="text-[11px] text-muted-foreground">{tr("No day picked means every day. Time zone: {0}", { 0: r.time!.tz })}</p>
                      </div>
                    )}
                  </div>
                </fieldset>
              ))}
              {left.length > 0 && addMenu(tr("And also"), left, (k) => patch(i, start[k]()))}
              <div className="space-y-1">
                <Label htmlFor={`rule-url-${i}`} className="text-xs text-muted-foreground">{tr("Send them to")}</Label>
                <Input id={`rule-url-${i}`} type="url" value={r.url} onChange={(e) => patch(i, { url: e.target.value })} placeholder="https://example.com/th" aria-invalid={badUrl} />
                {badUrl && <p className="text-[11px] text-red-600">{tr("Must be a valid http(s) URL.")}</p>}
              </div>
            </li>
          );
        })}
      </ol>
      {rules.length < MAX_RULES && addMenu(tr("Add a rule"), KINDS, (k) => onChange([...rules, { url: "", ...start[k]() }]))}
      <p className="text-[11px] text-muted-foreground">{tr("Checked from the top. The first rule that fits wins, before country and device routing. Everyone else goes to your normal destination.")}</p>
    </div>
  );
}
