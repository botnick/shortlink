import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  CheckCircle2,
  ChevronRight,
  Globe,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { DomainDTO, DomainListDTO } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Card, CardContent } from "@/components/ui/card";
import { CopyButton } from "@/components/CopyButton";
import { useConfirm } from "@/components/ConfirmProvider";
import { tr, trx } from "@/i18n";
import { useConfig } from "@/lib/config";
import { DomainRedirects } from "@/components/DomainRedirects";

const HOST_RE = /^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/;

/** Reduce a pasted value to a bare hostname (mirrors the server's domainSchema). */
function normalizeHost(v: string): string {
  return v
    .trim()
    .toLowerCase()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/^\.+|\.+$/g, "");
}

function statusBadge(status: string) {
  if (status === "active")
    return (
      <Badge variant="success">
        <CheckCircle2 className="size-3.5" />{" "}{tr("Live")}</Badge>
    );
  if (status === "verified")
    return (
      <Badge variant="success">
        <CheckCircle2 className="size-3.5" />{" "}{tr("Verified")}</Badge>
    );
  return <Badge variant="muted">{tr("Needs setup")}</Badge>;
}

function RecordRow({ label, value, copy }: { label: string; value: string; copy?: boolean }) {
  return (
    <div className="flex items-center gap-3 border-b px-3 py-2.5 last:border-b-0">
      <span className="w-14 shrink-0 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
        {label}
      </span>
      <code className="min-w-0 flex-1 truncate font-mono text-sm" title={value}>
        {value}
      </code>
      {copy && <CopyButton value={value} />}
    </div>
  );
}

/** A DNS record shown as a clean three-row table (Type / Name / Value).
 *  No overflow-hidden — it would clip the copy buttons' tooltips. */
function DnsRecord({ type, name, value }: { type: string; name: string; value: string }) {
  return (
    <div className="rounded-lg border bg-background">
      <RecordRow label={tr("Type")} value={type} />
      <RecordRow label={tr("Name")} value={name} copy />
      <RecordRow label={tr("Value")} value={value} copy />
    </div>
  );
}

function NoticeBox({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 text-sm text-muted-foreground">
      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
      <p>{children}</p>
    </div>
  );
}

function HowStep({ n, title, desc }: { n: number; title: string; desc: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <span className="flex size-7 items-center justify-center rounded-full bg-primary/10 text-sm font-bold text-primary">
        {n}
      </span>
      <p className="mt-2.5 text-sm font-semibold">{title}</p>
      <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{desc}</p>
    </div>
  );
}

export function Domains() {
  const [mode, setMode] = useState<"dns" | "saas">("dns");
  const [domains, setDomains] = useState<DomainDTO[] | null>(null);
  const [hostname, setHostname] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const confirm = useConfirm();
  const { config } = useConfig();
  const cleanupDays = config.domainUnverifiedDays;

  const toggle = (id: string) =>
    setOpen((s) => {
      const next = new Set(s);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  useEffect(() => {
    api
      .get<DomainListDTO>("/domains")
      .then((r) => {
        setMode(r.mode);
        setDomains(r.domains);
      })
      .catch(() => toast.error(tr("Couldn't load domains")));
  }, []);

  async function add(e: FormEvent) {
    e.preventDefault();
    const cleaned = normalizeHost(hostname);
    if (!HOST_RE.test(cleaned)) return;
    setAdding(true);
    try {
      const { domain } = await api.post<{ domain: DomainDTO }>("/domains", {
        hostname: cleaned,
      });
      setDomains((d) => [domain, ...(d ?? [])]);
      setOpen((s) => new Set(s).add(domain.id)); // expand the one just added
      setHostname("");
      toast.success(tr("Domain added — follow the steps to connect it"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Couldn't add domain"));
    } finally {
      setAdding(false);
    }
  }

  async function check(d: DomainDTO) {
    setBusy(d.id);
    try {
      const { domain } = await api.post<{ domain: DomainDTO }>(`/domains/${d.id}/check`);
      setDomains((list) => (list ?? []).map((x) => (x.id === domain.id ? domain : x)));
      toast.success(
        domain.status === "active"
          ? tr("Domain is live!")
          : domain.status === "verified"
            ? tr("Domain verified!")
            : tr("Still waiting on DNS"),
      );
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Not ready yet"));
    } finally {
      setBusy(null);
    }
  }

  async function remove(d: DomainDTO) {
    if (
      !(await confirm({
        title: tr("Remove {0}?", { 0: d.hostname }),
        confirmLabel: tr("Remove"),
        destructive: true,
      }))
    )
      return;
    setBusy(d.id);
    try {
      await api.delete(`/domains/${d.id}`);
      setDomains((list) => (list ?? []).filter((x) => x.id !== d.id));
      toast.success(tr("Domain removed"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Delete failed"));
    } finally {
      setBusy(null);
    }
  }

  const cleanedHost = normalizeHost(hostname);
  const validHost =
    cleanedHost.length > 0 && cleanedHost.length <= 253 && HOST_RE.test(cleanedHost);
  const typed = hostname.trim().length > 0;

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="display text-3xl">{tr("Custom domains")}</h1>
        <p className="max-w-prose text-sm text-muted-foreground">{trx("Serve short links from a domain you own — like {0} — instead of the default one.", { 0: <span className="font-medium text-foreground">{tr("go.yourbrand.com/abc")}</span> })}</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <HowStep n={1} title={tr("Add your domain")} desc={tr("Enter a subdomain you own in the box below.")} />
        <HowStep
          n={2}
          title={tr("Add one DNS record")}
          desc={
            mode === "saas"
              ? tr("Paste the CNAME + TXT we give you into your domain's DNS.")
              : tr("Paste the TXT record we give you into your domain's DNS.")
          }
        />
        <HowStep
          n={3}
          title={tr("It goes live")}
          desc={
            mode === "saas"
              ? tr("Once it resolves, it connects with TLS automatically.")
              : tr("Once verified, an admin connects it and your links work on it.")
          }
        />
      </div>

      <div className="space-y-2">
        <Label htmlFor="domain">{tr("Your domain")}</Label>
        <form onSubmit={add} className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Globe className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="domain"
              value={hostname}
              onChange={(e) => setHostname(e.target.value)}
              placeholder="go.yourbrand.com"
              className="pl-9"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
            />
          </div>
          <Button type="submit" disabled={adding || !validHost} className="sm:w-auto">
            {adding ? <Loader2 className="animate-spin" /> : <Plus />}{" "}{tr("Add domain")}</Button>
        </form>
        {typed && !validHost ? (
          <p className="text-xs text-destructive">{tr("Enter a valid domain like go.brand.com — no http:// or paths.")}</p>
        ) : validHost && cleanedHost !== hostname.trim().toLowerCase() ? (
          <p className="text-xs text-muted-foreground">{tr("Will be added as")}{" "}
            <span className="font-medium text-foreground">{cleanedHost}</span>.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">{tr("A domain or subdomain you control — we'll show the exact DNS record to add next.")}</p>
        )}
      </div>

      {domains === null ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-[58px] w-full" />
          ))}
        </div>
      ) : domains.length === 0 ? (
        <div className="rounded-xl border border-dashed py-12 text-center">
          <Globe className="mx-auto size-7 text-muted-foreground/60" />
          <p className="mt-2 text-sm font-medium">{tr("No custom domains yet")}</p>
          <p className="text-sm text-muted-foreground">{tr("Add one above to brand your short links.")}</p>
        </div>
      ) : (
        <div className="space-y-2">
          {domains.map((d) => {
            const done = d.status === "active" || d.status === "verified";
            const loading = busy === d.id;
            const isOpen = open.has(d.id);
            return (
              <Card key={d.id}>
                <CardContent className="p-2.5 sm:p-3">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => toggle(d.id)}
                      aria-expanded={isOpen}
                      className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md px-1.5 py-1 text-left hover:bg-accent/50"
                    >
                      <ChevronRight
                        className={cn(
                          "size-4 shrink-0 text-muted-foreground transition-transform",
                          isOpen && "rotate-90",
                        )}
                      />
                      <span className="truncate font-semibold">{d.hostname}</span>
                      {statusBadge(d.status)}
                    </button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => remove(d)}
                      disabled={loading}
                      aria-label={tr("Remove domain")}
                      title={tr("Remove domain")}
                    >
                      <Trash2 />
                    </Button>
                  </div>

                  {isOpen && (
                    <div className="mt-3 border-t px-1.5 pt-4">
                      {!done && d.records.length > 0 && (
                        <div className="space-y-3">
                          <p className="text-sm text-muted-foreground">{tr("Add {0} in your DNS provider (Cloudflare, Namecheap, GoDaddy…), then check the connection.", { 0: d.records.length > 1 ? tr("these records") : tr("this record") })}</p>
                          {cleanupDays > 0 && (
                            <p className="text-xs font-medium text-amber-600 dark:text-amber-500">{tr("Verify within {0} days or this domain is removed automatically.", { 0: Math.max(
                                0,
                                Math.ceil(
                                  cleanupDays -
                                    (Date.now() - new Date(d.createdAt).getTime()) / 86_400_000,
                                ),
                              ) })}</p>
                          )}
                          {d.records.map((r, i) => (
                            <DnsRecord key={i} type={r.type} name={r.name} value={r.value} />
                          ))}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 pt-0.5">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => check(d)}
                              disabled={loading}
                            >
                              <RefreshCw className={loading ? "animate-spin" : ""} />{" "}{tr("Check connection")}</Button>
                            <span className="text-xs text-muted-foreground">{tr("DNS can take a few minutes to propagate{0}", { 0: d.mode === "saas" ? tr(" — TLS is issued automatically.") : "." })}
                            </span>
                          </div>
                        </div>
                      )}

                      {d.status === "verified" && d.mode === "dns" && (
                        <NoticeBox>{trx("Ownership confirmed. An admin connects {0} and TLS is issued — your links go live shortly after.", { 0: <strong className="text-foreground">{d.hostname}</strong> })}</NoticeBox>
                      )}

                      {d.status === "active" && (
                        <NoticeBox>{tr("Live — your short links now work at")}{" "}
                          <strong className="text-foreground">{d.hostname}</strong>.
                        </NoticeBox>
                      )}
                      {done && (
                        <DomainRedirects
                          domain={d}
                          onSaved={(n) => setDomains((list) => (list ?? []).map((x) => (x.id === n.id ? n : x)))}
                        />
                      )}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
