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
import { tr } from "@/i18n";
import { Switch } from "@/components/ui/switch";

const EVENT_LABEL: Record<(typeof WEBHOOK_EVENTS)[number], string> = {
  "link.created": tr("Link created"),
  "link.updated": tr("Link edited"),
  "link.deleted": tr("Link deleted"),
  "link.clicked": tr("Every click"),
  "link.limit_reached": tr("Click limit reached"),
  "link.dead": tr("Destination stopped responding"),
  "link.recovered": tr("Destination is back"),
  "summary.weekly": tr("Weekly summary, every Monday"),
};
const DEFAULT_EVENTS = ["link.limit_reached", "link.dead", "link.recovered", "summary.weekly"];
const say = (e: unknown, fallback: string) => toast.error(e instanceof ApiError ? e.message : fallback);

function state(w: WebhookDTO): string {
  if (!w.isActive) return w.failCount > 0 ? tr("Turned off after repeated failures") : tr("Paused");
  if (w.failCount > 0) return w.lastStatus ? tr("Last delivery failed (HTTP {0})", { 0: w.lastStatus }) : tr("Last delivery got no answer");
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
      .catch(() => toast.error(tr("Couldn't load webhooks")));
  useEffect(() => void load(), []);

  async function create(e: FormEvent) {
    e.preventDefault();
    setBusy("create");
    try {
      const r = await api.post<{ secret: string }>("/webhooks", { url: url.trim(), events });
      setSecret(r.secret);
      void load();
    } catch (err) {
      say(err, tr("Couldn't add the webhook"));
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
      if (r.ok) toast.success(tr("Test delivered"));
      else toast.error(r.status ? tr("The endpoint answered HTTP {0}", { 0: r.status }) : tr("The endpoint didn’t answer"));
    } catch (err) {
      say(err, tr("Couldn't send the test"));
    } finally {
      setBusy("");
    }
  }
  async function toggle(w: WebhookDTO, isActive: boolean) {
    try {
      await api.patch(`/webhooks/${w.id}`, { isActive });
      void load();
    } catch (err) {
      say(err, tr("Update failed"));
    }
  }
  async function remove(w: WebhookDTO) {
    const ok = await confirm({ title: tr("Delete this webhook?"), description: tr("{0} will stop receiving events.", { 0: w.url }), confirmLabel: tr("Delete webhook") });
    if (!ok) return;
    try {
      await api.delete(`/webhooks/${w.id}`);
      void load();
    } catch (err) {
      say(err, tr("Couldn't delete it"));
    }
  }

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-48 flex-1">
            <CardTitle className="flex items-center gap-2 text-base">
              <Webhook className="size-4 text-muted-foreground" />{" "}{tr("Webhooks")}</CardTitle>
            <CardDescription>{tr("Send link events to Discord or to your own server.")}</CardDescription>
          </div>
          <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={() => setOpen(true)} disabled={!enabled}>
            <Plus />{" "}{tr("Add webhook")}</Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {!enabled && (
          <p className="rounded-lg border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">{tr("Webhooks are turned off by an administrator.")}</p>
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
                  {busy === w.id && <Loader2 className="animate-spin" />}{" "}{tr("Send test")}</Button>
                <Switch checked={w.isActive} onCheckedChange={(v) => toggle(w, v)} aria-label={tr("{0} active", { 0: w.url })} />
                <Button variant="ghost" size="icon" className="size-11" title={tr("Delete webhook")} aria-label={tr("Delete webhook")} onClick={() => remove(w)}>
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
            <DialogTitle>{secret ? tr("Webhook added") : tr("Add a webhook")}</DialogTitle>
            <DialogDescription>
              {secret
                ? tr("Your server uses this secret to check that events really come from here. It won’t be shown again. Discord doesn’t need it.")
                : tr("Paste a Discord webhook address, or any https address that accepts JSON.")}
            </DialogDescription>
          </DialogHeader>
          {secret ? (
            <div className="space-y-4">
              <div className="flex items-center gap-2 rounded-lg border bg-muted/40 p-2">
                <code className="min-w-0 flex-1 break-all pl-1 text-xs">{secret}</code>
                <CopyButton value={secret} label={tr("Copy secret")} variant="secondary" />
              </div>
              <Button className="min-h-11 w-full" onClick={close}>{tr("Done")}</Button>
            </div>
          ) : (
            <form onSubmit={create} className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="hook-url">{tr("Address")}</Label>
                <Input id="hook-url" type="url" required placeholder="https://discord.com/api/webhooks/…" value={url} onChange={(e) => setUrl(e.target.value)} />
              </div>
              <fieldset>
                <legend className="mb-1 text-sm font-medium">{tr("Events")}</legend>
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
                {busy === "create" && <Loader2 className="animate-spin" />}{" "}{tr("Add webhook")}</Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
