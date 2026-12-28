import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SettingsCard } from "./SettingsCard";
import type { SettingsDTO } from "@shared/types";
import { tr } from "@/i18n";
import type { SettingsPatch } from "./useSettingsData";

export function EmailCard({
  settings,
  loading,
  patch,
}: {
  settings: SettingsDTO | null;
  loading: boolean;
  patch: SettingsPatch;
}) {
  const [from, setFrom] = useState("");
  const [key, setKey] = useState("");
  const [limit, setLimit] = useState(90);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!settings) return;
    setFrom(settings.emailFrom);
    setLimit(settings.emailDailyLimit);
  }, [settings]);

  async function save(body: Parameters<SettingsPatch>[0]) {
    setSaving(true);
    try {
      await patch(body, { refreshConfig: true });
      setKey("");
      toast.success(tr("Email settings saved"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Update failed"));
    } finally {
      setSaving(false);
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    void save({
      emailFrom: from.trim(),
      emailDailyLimit: Math.max(0, Math.floor(limit) || 0),
      ...(key.trim() ? { emailApiKey: key.trim() } : {}),
    });
  }
  const on = Boolean(settings?.emailKeySet && settings.emailFrom && settings.emailDailyLimit > 0);

  return (
    <SettingsCard
      title={tr("Password reset by email")}
      description={tr("Optional. Uses Resend, whose free plan sends 100 emails a day. Until this is filled in, “Forgot password” stays hidden and you can hand out reset links from the Team tab.")}
      loading={loading}
    >
      <form onSubmit={submit} className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {on ? tr("On. People can reset their own password.") : tr("Off. “Forgot password” is hidden.")}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="email-from">{tr("Send from")}</Label>
            <Input id="email-from" type="email" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="no-reply@example.com" />
            <p className="text-xs text-muted-foreground">{tr("On a domain you verified in Resend.")}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="email-limit">{tr("Emails per day at most")}</Label>
            <Input id="email-limit" type="number" min={0} value={limit} onChange={(e) => setLimit(Number(e.target.value))} />
          </div>
        </div>
        <div className="space-y-2">
          <Label htmlFor="email-key">{tr("Resend API key")}</Label>
          <Input id="email-key" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} placeholder={settings?.emailKeySet ? tr("•••••••• (leave blank to keep)") : "re_…"} />
          <p className="text-xs text-muted-foreground">{tr("Stored encrypted. A key with sending access only is enough.")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={saving}>{tr("Save changes")}</Button>
          {settings?.emailKeySet && (
            <Button type="button" variant="outline" disabled={saving} onClick={() => void save({ emailApiKey: "" })}>{tr("Remove key")}</Button>
          )}
        </div>
      </form>
    </SettingsCard>
  );
}
