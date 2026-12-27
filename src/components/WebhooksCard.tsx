import { useEffect, useState, type FormEvent } from "react";
import { Loader2, Plus, Trash2, Webhook } from "lucide-react";
import { toast } from "sonner";
import { WEBHOOK_EVENTS, type WebhookDTO } from "@shared/types";
import { api, ApiError } from "@/lib/api";
import { CopyButton } from "@/components/CopyButton";
import { useConfirm } from "@/components/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";

const EVENT_LABEL: Record<(typeof WEBHOOK_EVENTS)[number], string> = {
  "link.created": "Link created",
  "link.updated": "Link edited",
  "link.deleted": "Link deleted",
  "link.clicked": "Every click",
  "link.limit_reached": "Click limit reached",
  "link.dead": "Destination stopped responding",
  "link.recovered": "Destination is back",
};
const DEFAULT_EVENTS = ["link.limit_reached", "link.dead", "link.recovered"];
const say = (e: unknown, fallback: string) => toast.error(e instanceof ApiError ? e.message : fallback);

function state(w: WebhookDTO): string {
  if (!w.isActive) return w.failCount > 0 ? "Turned off after repeated failures" : "Paused";
  if (w.failCount > 0) return w.lastStatus ? `Last delivery failed (HTTP ${w.lastStatus})` : "Last delivery got no answer";
  return `${w.events.length} event${w.events.length === 1 ? "" : "s"}`;
}

/** Webhook endpoints: tell Discord or your own server when something happens. */
export function WebhooksCard() {
  const confirm = useConfirm();
  const [list, setList] = useState<WebhookDTO[] | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<string[]>(DEFAULT_EVENTS);
  const [secret, setSecret] = useState("");
  const [busy, setBusy] = useState("");

  const load = () =>
    api
      .get<{ webhooks: WebhookDTO[]; enabled: boolean }>("/webhooks")
      .then((r) => {
        setList(r.webhooks);
        setEnabled(r.enabled);
      })
      .catch(() => toast.error("Couldn't load webhooks"));
  useEffect(() => void load(), []);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy("create");
    try {
      const r = await api.post<{ secret: string }>("/webhooks", { url: url.trim(), events });
      setSecret(r.secret);
      void load();
    } catch (err) {
      say(err, "Couldn't add the webhook");
    } finally {
      setBusy("");
    }
  }
  function close() {
    setOpen(false);
    setSecret("");
    setUrl("");
    setEvents(DEFAULT_EVENTS);
  }
  async function test(w: WebhookDTO) {
    setBusy(w.id);
    try {
      const r = await api.post<{ ok: boolean; status: number }>(`/webhooks/${w.id}/test`);
      if (r.ok) toast.success("Test delivered");
      else toast.error(r.status ? `The endpoint answered HTTP ${r.status}` : "The endpoint didn’t answer");
    } catch (err) {
      say(err, "Couldn't send the test");
    } finally {
      setBusy("");
    }
  }
  async function toggle(w: WebhookDTO, isActive: boolean) {
    try {
      await api.patch(`/webhooks/${w.id}`, { isActive });
      void load();
    } catch (err) {
      say(err, "Update failed");
    }
  }
  async function remove(w: WebhookDTO) {
    const ok = await confirm({ title: "Delete this webhook?", description: `${w.url} will stop receiving events.`, confirmLabel: "Delete webhook" });
    if (!ok) return;
    try {
      await api.delete(`/webhooks/${w.id}`);
      void load();
    } catch (err) {
      say(err, "Couldn't delete it");
    }
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-48 flex-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <Webhook className="size-4 text-muted-foreground" /> Webhooks
            </CardTitle>
            <CardDescription>Send link events to Discord or to your own server.</CardDescription>
          </div>
          <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setOpen(true)} disabled={!enabled}>
            <Plus /> Add webhook
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {!enabled && (
          <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            Webhooks are turned off by an administrator.
          </p>
        )}
        {list === null ? (
          <Skeleton className="h-14 w-full" />
        ) : (
          list.map((w) => (
            <div key={w.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border p-3">
              <div className="min-w-48 flex-1">
                <p className="truncate text-sm font-medium" title={w.url}>{w.url.replace(/^https:\/\//, "")}</p>
                <p className={`text-xs ${w.failCount > 0 ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}`}>{state(w)}</p>
              </div>
              <div className="ml-auto flex items-center gap-1">
                <Button variant="ghost" className="min-h-11" disabled={busy === w.id} onClick={() => test(w)}>
                  {busy === w.id && <Loader2 className="animate-spin" />} Send test
                </Button>
                <Switch checked={w.isActive} onCheckedChange={(v) => toggle(w, v)} aria-label={`${w.url} active`} />
                <Button variant="ghost" size="icon" className="size-11" title="Delete webhook" aria-label="Delete webhook" onClick={() => remove(w)}>
                  <Trash2 />
                </Button>
              </div>
            </div>
          ))
        )}
      </CardContent>
      <Dialog open={open} onOpenChange={(o) => !o && close()}>
        <DialogContent className="max-h-[calc(100dvh-1.5rem)] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{secret ? "Webhook added" : "Add a webhook"}</DialogTitle>
            <DialogDescription>
              {secret
                ? "Your server uses this secret to check that events really come from here. It won’t be shown again. Discord doesn’t need it."
                : "Paste a Discord webhook address, or any https address that accepts JSON."}
            </DialogDescription>
          </DialogHeader>
          {secret ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-lg border bg-muted/40 p-2">
                <code className="min-w-0 flex-1 break-all pl-1 text-xs">{secret}</code>
                <CopyButton value={secret} label="Copy secret" variant="secondary" />
              </div>
              <Button className="min-h-11 w-full" onClick={close}>Done</Button>
            </div>
          ) : (
            <form onSubmit={create} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="hook-url">Address</Label>
                <Input id="hook-url" type="url" required placeholder="https://discord.com/api/webhooks/…" value={url} onChange={(e) => setUrl(e.target.value)} />
              </div>
              <fieldset>
                <legend className="mb-1 text-sm font-medium">Events</legend>
                {WEBHOOK_EVENTS.map((ev) => (
                  <label key={ev} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm sm:min-h-9">
                    <Checkbox
                      checked={events.includes(ev)}
                      onCheckedChange={(v) => setEvents((p) => (v ? [...p, ev] : p.filter((x) => x !== ev)))}
                    />
                    {EVENT_LABEL[ev]}
                  </label>
                ))}
              </fieldset>
              <Button type="submit" className="min-h-11 w-full" disabled={busy === "create" || !url.trim() || events.length === 0}>
                {busy === "create" && <Loader2 className="animate-spin" />} Add webhook
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
