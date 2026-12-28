import { useEffect, useState, type FormEvent } from "react";
import { Check, Copy, KeyRound, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { useConfig } from "@/lib/config";
import { formatDate, timeAgo } from "@/lib/format";
import type { ApiKeyCreatedDTO, ApiKeyDTO, ApiKeyListDTO } from "@shared/types";
import { WebhooksCard } from "@/components/WebhooksCard";
import { QuickToolsCard } from "@/components/QuickToolsCard";
import { useConfirm } from "@/components/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Hint } from "@/components/ui/tooltip";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { tr, trx } from "@/i18n";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

// The MCP tool catalogue, for display. kind drives the chip's status dot.
const MCP_TOOLS: { name: string; kind: "read" | "write" | "destructive" }[] = [
  { name: "get_overview", kind: "read" },
  { name: "create_link", kind: "write" },
  { name: "list_links", kind: "read" },
  { name: "get_link", kind: "read" },
  { name: "update_link", kind: "write" },
  { name: "delete_link", kind: "destructive" },
  { name: "get_link_stats", kind: "read" },
  { name: "get_link_activity", kind: "read" },
  { name: "list_domains", kind: "read" },
  { name: "list_projects", kind: "read" },
  { name: "bulk_import", kind: "write" },
  { name: "get_qr", kind: "read" },
];

const KIND_DOT: Record<string, string> = {
  read: "bg-emerald-500",
  write: "bg-sky-500",
  destructive: "bg-red-500",
};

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

function CopyIcon({ value, label = tr("Copy") }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Hint label={label}>
      <button
        type="button"
        aria-label={label}
        onClick={() => {
          void navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className="shrink-0 p-1 text-muted-foreground transition-colors hover:text-foreground"
      >
        {copied ? <Check className="size-4 text-emerald-600" /> : <Copy className="size-4" />}
      </button>
    </Hint>
  );
}

/** A curl example shown like the Domains page's DNS records: bordered mono rows.
 *  No overflow-hidden on the container — it would clip the copy tooltip. */
function CodeRow({ label, code }: { label: string; code: string }) {
  return (
    <div className="rounded-lg border bg-background">
      <div className="flex items-center justify-between border-b px-3 py-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
          {label}
        </span>
        <CopyIcon value={code} />
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">{code}</pre>
    </div>
  );
}

export function ApiKeys() {
  const { config } = useConfig();
  const confirm = useConfirm();
  const [keys, setKeys] = useState<ApiKeyDTO[] | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [creating, setCreating] = useState(false);
  // The freshly minted secret — surfaced inline above the list, shown once.
  const [reveal, setReveal] = useState<{ key: string; name: string } | null>(null);

  useEffect(() => {
    api
      .get<ApiKeyListDTO>("/keys")
      .then((r) => setKeys(r.keys))
      .catch(() => toast.error(tr("Couldn't load your API keys")));
  }, []);

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setCreating(true);
    try {
      const r = await api.post<ApiKeyCreatedDTO>("/keys", { name: name.trim() });
      setKeys((k) => [r.apiKey, ...(k ?? [])]);
      setReveal({ key: r.key, name: r.apiKey.name });
      setName("");
      setCreateOpen(false);
      toast.success(tr("API key created"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Couldn't create the key"));
    } finally {
      setCreating(false);
    }
  }

  async function revoke(k: ApiKeyDTO) {
    const ok = await confirm({
      title: tr("Revoke \"{0}\"?", { 0: k.name }),
      description: tr("Anything using this key stops working immediately."),
      confirmLabel: tr("Revoke"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/keys/${k.id}`);
      setKeys((list) => (list ?? []).filter((x) => x.id !== k.id));
      toast.success(tr("Key revoked"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Couldn't revoke it"));
    }
  }

  // Docs always show the canonical public origin, never a dev host.
  const origin = config.appOrigin || window.location.origin;
  const keyPlaceholder = "sk_YOUR_KEY";
  const mcpName = config.appName.toLowerCase().replace(/\s+/g, "-") || "shortlink";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h1 className="display text-3xl">{tr("API keys")}</h1>
          <p className="max-w-prose text-sm text-muted-foreground">{tr("Create and manage short links from your own code — same features as the dashboard, authenticated with a bearer key.")}</p>
        </div>
        <Button onClick={() => setCreateOpen(true)} disabled={!config.apiEnabled}>
          <Plus />{" "}{tr("New key")}</Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <HowStep n={1} title={tr("Create a key")} desc={tr("Name it after the app or script that will use it.")} />
        <HowStep n={2} title={tr("Send it as a Bearer token")} desc={tr("Call {0}/api/v1 with an Authorization header.", { 0: origin })} />
        <HowStep n={3} title={tr("Revoke any time")} desc={tr("Deleting a key cuts off whatever used it, instantly.")} />
      </div>

      {!config.apiEnabled && (
        <p className="rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">{tr("The public API is currently turned off by an administrator — keys can’t be created or used until it’s re-enabled.")}</p>
      )}

      {/* One-time key reveal — stays until dismissed. */}
      {reveal && (
        <Card className="border-primary/40">
          <CardContent className="space-y-3 p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-medium">{tr("“{0}” is ready — copy the key now", { 0: reveal.name })}</p>
              <Badge variant="secondary">{tr("shown once")}</Badge>
            </div>
            <div className="flex items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2">
              <code className="min-w-0 flex-1 break-all font-mono text-xs">{reveal.key}</code>
              <CopyIcon value={reveal.key} label={tr("Copy key")} />
            </div>
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground">{tr("Store it somewhere safe — it can’t be shown again.")}</p>
              <Button variant="outline" size="sm" onClick={() => setReveal(null)}>{tr("Done")}</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {keys === null ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <Skeleton key={i} className="h-16 w-full" />
          ))}
        </div>
      ) : keys.length === 0 ? (
        <div className="rounded-xl border border-dashed py-12 text-center">
          <KeyRound className="mx-auto size-7 text-muted-foreground/60" />
          <p className="mt-2 text-sm font-medium">{tr("No API keys yet")}</p>
          <p className="text-sm text-muted-foreground">{tr("Create one to start building with the API.")}</p>
        </div>
      ) : (
        <ul className="space-y-2">
          {keys.map((k) => (
            <li key={k.id} className="flex items-center gap-3 rounded-lg border bg-card p-3">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                <KeyRound className="size-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium">{k.name}</div>
                <div className="truncate font-mono text-xs text-muted-foreground">
                  {k.prefix}••••••••
                </div>
              </div>
              <div className="hidden flex-col items-end text-xs text-muted-foreground sm:flex">
                <span>{k.lastUsedAt ? tr("Used {0}", { 0: timeAgo(k.lastUsedAt) }) : tr("Never used")}</span>
                <span>{tr("Created {0}", { 0: formatDate(k.createdAt) })}</span>
              </div>
              <Hint label={tr("Revoke")}>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={() => revoke(k)}
                  aria-label={tr("Revoke key")}
                >
                  <Trash2 />
                </Button>
              </Hint>
            </li>
          ))}
        </ul>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{tr("Quick start")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">{trx("Endpoints live under {0} and accept JSON. Also available:", { 0: <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
              {origin}/api/v1
            </code> })}{" "}<code className="font-mono text-xs">PATCH /links/:id</code>,{" "}
            <code className="font-mono text-xs">DELETE /links/:id</code>,{" "}
            <code className="font-mono text-xs">GET /domains</code>,{" "}
            <code className="font-mono text-xs">GET /projects</code>.
          {" "}<a className="font-medium text-foreground underline underline-offset-4" href="/openapi.json" target="_blank" rel="noreferrer">{tr("Full reference (OpenAPI)")}</a>
          </p>
          <CodeRow
            label={tr("Create a link")}
            code={`curl -X POST ${origin}/api/v1/links \\
  -H "Authorization: Bearer ${keyPlaceholder}" \\
  -H "Content-Type: application/json" \\
  -d '{"destination": "https://github.com/botnick/shortlink", "slug": "shortlink"}'`}
          />
          <CodeRow
            label={tr("List your links")}
            code={`curl ${origin}/api/v1/links \\
  -H "Authorization: Bearer ${keyPlaceholder}"`}
          />
          <CodeRow
            label={tr("Analytics for a link")}
            code={`curl "${origin}/api/v1/links/LINK_ID/stats?range=7d" \\
  -H "Authorization: Bearer ${keyPlaceholder}"`}
          />
        </CardContent>
      </Card>

      <QuickToolsCard />

      <WebhooksCard />

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{tr("Connect an AI agent (MCP)")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-sm text-muted-foreground">{tr("A built-in MCP server lets agents create, edit and analyse links with the same key — point them at")}{" "}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">{origin}/mcp</code>.
          </p>
          {!config.mcpEnabled && (
            <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{tr("The MCP server is currently turned off by an administrator.")}</p>
          )}
          <CodeRow
            label={tr("Claude Code")}
            code={`claude mcp add --transport http ${mcpName} ${origin}/mcp \\
  --header "Authorization: Bearer ${keyPlaceholder}"`}
          />
          <CodeRow
            label={tr("Claude Desktop / Cursor (mcp-remote)")}
            code={`{
  "mcpServers": {
    "${mcpName}": {
      "command": "npx",
      "args": ["mcp-remote", "${origin}/mcp",
               "--header", "Authorization: Bearer ${keyPlaceholder}"]
    }
  }
}`}
          />
          <div className="space-y-2 pt-1">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">{tr("Available tools")}</p>
            <div className="flex flex-wrap gap-1.5">
              {MCP_TOOLS.map((t) => (
                <span
                  key={t.name}
                  className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2 py-1 font-mono text-[11px]"
                >
                  <span className={`size-1.5 rounded-full ${KIND_DOT[t.kind]}`} />
                  {t.name}
                </span>
              ))}
            </div>
            <p className="flex items-center gap-3 text-[11px] text-muted-foreground">
              <span className="inline-flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-emerald-500" />{" "}{tr("read")}</span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-sky-500" />{" "}{tr("write")}</span>
              <span className="inline-flex items-center gap-1.5">
                <span className="size-1.5 rounded-full bg-red-500" />{" "}{tr("destructive")}</span>
            </p>
          </div>
        </CardContent>
      </Card>

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr("New API key")}</DialogTitle>
            <DialogDescription>{tr("Name it after what will use it — you can revoke it any time.")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={create} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="key-name">{tr("Name")}</Label>
              <Input
                id="key-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={tr("Zapier integration")}
                maxLength={40}
                required
                autoFocus
              />
            </div>
            <Button type="submit" className="w-full" disabled={creating || !name.trim()}>
              {creating && <Loader2 className="animate-spin" />}{tr("Create key")}</Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
