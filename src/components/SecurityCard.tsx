import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Fingerprint, Loader2, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { SecurityDTO } from "@shared/types";
import { api, ApiError } from "@/lib/api";
import { useConfig } from "@/lib/config";
import { formatDate, timeAgo } from "@/lib/format";
import { addPasskey, passkeysSupported, wasCancelled } from "@/lib/passkey";
import { makeDefault, renderQrSvg, svgDataUrl } from "@/lib/qr";
import { CopyButton } from "@/components/CopyButton";
import { useConfirm } from "@/components/ConfirmProvider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { tr } from "@/i18n";
import { Skeleton } from "@/components/ui/skeleton";

type Step = "add-passkey" | "totp-on" | "totp-off" | "scan" | "codes";
const say = (e: unknown, fallback: string) => toast.error(e instanceof ApiError ? e.message : fallback);

/** Passkeys and two-step sign-in. */
export function SecurityCard({ email }: { email: string }) {
  const { config } = useConfig();
  const confirm = useConfirm();
  const [info, setInfo] = useState<SecurityDTO | null>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [secret, setSecret] = useState("");
  const [qr, setQr] = useState("");
  const [codes, setCodes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const load = () =>
    api.get<SecurityDTO>("/account/security").then(setInfo).catch(() => toast.error(tr("Couldn't load your sign-in settings")));
  useEffect(() => void load(), []);

  function open(next: Step) {
    setPassword("");
    setCode("");
    setName("");
    setStep(next);
  }
  function close() {
    setStep(null);
    setPassword("");
    setSecret("");
    setQr("");
    setCodes([]);
    void load();
  }

  async function submitPassword(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      if (step === "add-passkey") {
        await addPasskey({ password, name: name.trim() || tr("Passkey"), email, appName: config.appName });
        toast.success(tr("Passkey added"));
        close();
      } else if (step === "totp-off") {
        await api.delete("/account/security/totp", { password });
        toast.success(tr("Two-step sign-in is off"));
        close();
      } else {
        const r = await api.post<{ secret: string }>("/account/security/totp", { password });
        const label = encodeURIComponent(`${config.appName}:${email}`);
        const uri = `otpauth://totp/${label}?secret=${r.secret}&issuer=${encodeURIComponent(config.appName)}`;
        setSecret(r.secret);
        setPassword("");
        setQr(svgDataUrl(await renderQrSvg(makeDefault("#000000"), uri)));
        setStep("scan");
      }
    } catch (err) {
      if (!wasCancelled(err)) say(err, tr("That didn't work. Please try again"));
    } finally {
      setBusy(false);
    }
  }

  async function submitCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await api.post<{ recoveryCodes: string[] }>("/account/security/totp/confirm", { code });
      setCodes(r.recoveryCodes);
      setStep("codes");
    } catch (err) {
      say(err, tr("Couldn't check that code"));
    } finally {
      setBusy(false);
    }
  }

  async function removePasskey(id: string, label: string) {
    const ok = await confirm({
      title: tr("Remove “{0}”?", { 0: label }),
      description: tr("You won’t be able to sign in with it any more. Your password keeps working."),
      confirmLabel: tr("Remove passkey"),
    });
    if (!ok) return;
    try {
      await api.delete(`/account/security/passkeys/${id}`);
      void load();
    } catch (err) {
      say(err, tr("Couldn't remove it"));
    }
  }

  const TITLES: Record<Step, [string, ReactNode]> = {
    "add-passkey": [tr("Add a passkey"), tr("Sign in with your fingerprint, face or screen lock instead of a password.")],
    "totp-on": [tr("Turn on two-step sign-in"), tr("You’ll need an authenticator app such as Google Authenticator or 1Password.")],
    "totp-off": [tr("Turn off two-step sign-in?"), tr("Your password alone will be enough to sign in.")],
    scan: [tr("Scan this with your authenticator app"), tr("Then enter the 6-digit code it shows.")],
    codes: [tr("Save your recovery codes"), tr("Each one signs you in once if you lose your phone. They won’t be shown again.")],
  };

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">
          <ShieldCheck className="size-4 text-muted-foreground" />{" "}{tr("Sign-in security")}</CardTitle>
        <CardDescription>{tr("Protect the account with more than a password.")}</CardDescription>
      </CardHeader>
      <CardContent>
        {info === null ? (
          <Skeleton className="h-24 w-full" />
        ) : (
          <div className="divide-y">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 pb-4">
              <div className="min-w-48 flex-1">
                <p className="flex items-center gap-2 text-sm font-medium">{tr("Two-step sign-in")}{" "}{info.totpEnabled && <Badge variant="success">{tr("On")}</Badge>}
                </p>
                <p className="text-xs text-muted-foreground">
                  {info.totpEnabled
                    ? tr("A code from your authenticator app is needed after the password. {0} recovery codes left.", { 0: info.recoveryCodesLeft })
                    : tr("Ask for a code from your phone after the password.")}
                </p>
              </div>
              <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={() => open(info.totpEnabled ? "totp-off" : "totp-on")}>
                {info.totpEnabled ? tr("Turn off") : tr("Turn on")}
              </Button>
            </div>
            <div className="space-y-2 pt-4">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <div className="min-w-48 flex-1">
                  <p className="text-sm font-medium">{tr("Passkeys")}</p>
                  <p className="text-xs text-muted-foreground">{tr("Work on {0} only, and skip the code and human check.", { 0: window.location.hostname })}</p>
                </div>
                {passkeysSupported() && (
                  <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={() => open("add-passkey")}>
                    <Plus />{" "}{tr("Add passkey")}</Button>
                )}
              </div>
              {info.passkeys.map((k) => (
                <div key={k.id} className="flex items-center gap-3 rounded-lg border py-1 pl-3 pr-1">
                  <Fingerprint className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{k.name}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {k.lastUsedAt ? tr("Used {0}", { 0: timeAgo(k.lastUsedAt) }) : tr("Added {0}", { 0: formatDate(k.createdAt) })}
                    </p>
                  </div>
                  <Button variant="ghost" size="icon" className="size-11" title={tr("Remove passkey")} aria-label={tr("Remove {0}", { 0: k.name })} onClick={() => removePasskey(k.id, k.name)}>
                    <Trash2 />
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>

      <Dialog open={step !== null} onOpenChange={(o) => !o && close()}>
        <DialogContent className="max-h-[calc(100dvh-1.5rem)] overflow-y-auto">
          {step && (
            <>
              <DialogHeader>
                <DialogTitle>{TITLES[step][0]}</DialogTitle>
                <DialogDescription>{TITLES[step][1]}</DialogDescription>
              </DialogHeader>
              {(step === "add-passkey" || step === "totp-on" || step === "totp-off") && (
                <form onSubmit={submitPassword} className="space-y-4">
                  {step === "add-passkey" && (
                    <div className="space-y-1.5">
                      <Label htmlFor="pk-name">{tr("Name")}</Label>
                      <Input id="pk-name" value={name} maxLength={40} placeholder={tr("My phone")} onChange={(e) => setName(e.target.value)} />
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="sec-pw">{tr("Your password")}</Label>
                    <Input id="sec-pw" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
                  </div>
                  <Button type="submit" className="min-h-11 w-full" variant={step === "totp-off" ? "destructive" : "default"} disabled={busy || !password}>
                    {busy && <Loader2 className="animate-spin" />}
                    {step === "totp-off" ? tr("Turn off") : step === "totp-on" ? tr("Continue") : tr("Create passkey")}
                  </Button>
                </form>
              )}
              {step === "scan" && (
                <form onSubmit={submitCode} className="space-y-4">
                  {qr && <img src={qr} alt={tr("QR code for your authenticator app")} className="mx-auto size-44 rounded-lg bg-white p-2" />}
                  <div className="flex items-center gap-2 rounded-lg border bg-muted/40 p-2">
                    <code className="min-w-0 flex-1 break-all pl-1 text-xs">{secret}</code>
                    <CopyButton value={secret} label={tr("Copy key")} variant="secondary" />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="totp-code">{tr("6-digit code")}</Label>
                    <Input id="totp-code" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} required value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} className="tabular-nums" />
                  </div>
                  <Button type="submit" className="min-h-11 w-full" disabled={busy || code.length !== 6}>
                    {busy && <Loader2 className="animate-spin" />}{" "}{tr("Turn on")}</Button>
                </form>
              )}
              {step === "codes" && (
                <div className="space-y-4">
                  <ul className="grid grid-cols-2 gap-x-4 gap-y-1 rounded-lg border bg-muted/40 p-3 font-mono text-sm">
                    {codes.map((x) => <li key={x}>{x}</li>)}
                  </ul>
                  <div className="flex flex-wrap gap-2">
                    <CopyButton value={codes.join("\n")} label={tr("Copy codes")} variant="secondary" />
                    <Button className="ml-auto" onClick={close}>{tr("I’ve saved them")}</Button>
                  </div>
                </div>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
