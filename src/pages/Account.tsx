import { useEffect, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import {
  KeyRound,
  Loader2,
  LogOut,
  Monitor,
  ShieldAlert,
  Smartphone,
  Tablet,
  Trash2,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { SessionDTO, SessionListDTO } from "@shared/types";
import { formatDate, timeAgo } from "@/lib/format";
import { Hint } from "@/components/ui/tooltip";
import { SecurityCard } from "@/components/SecurityCard";
import { useConfirm } from "@/components/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { tr } from "@/i18n";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

interface AccountDTO {
  email: string;
  role: string;
  createdAt: string;
  activeSessions: number;
}

export function Account() {
  const { logout } = useAuth();
  const confirm = useConfirm();
  const navigate = useNavigate();

  const [info, setInfo] = useState<AccountDTO | null>(null);
  const [sessions, setSessions] = useState<SessionDTO[] | null>(null);

  // Change password
  const [curPw, setCurPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [savingPw, setSavingPw] = useState(false);

  // Delete account
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePw, setDeletePw] = useState("");
  const [deleting, setDeleting] = useState(false);

  function load() {
    api
      .get<AccountDTO>("/account")
      .then(setInfo)
      .catch(() => toast.error(tr("Couldn't load your account")));
    api
      .get<SessionListDTO>("/account/sessions")
      .then((r) => setSessions(r.sessions))
      .catch(() => {});
  }
  useEffect(load, []);

  async function revokeSession(s: SessionDTO) {
    const ok = await confirm({
      title: tr("Sign out this device?"),
      description: tr("{0} on {1} will need to sign in again.", { 0: s.browser ?? tr("Unknown browser"), 1: s.os ?? "unknown OS" }),
      confirmLabel: tr("Sign out device"),
    });
    if (!ok) return;
    try {
      await api.delete(`/account/sessions/${s.id}`);
      load();
      toast.success(tr("Device signed out"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Couldn't sign it out"));
    }
  }

  async function changePassword(e: FormEvent) {
    e.preventDefault();
    setSavingPw(true);
    try {
      await api.patch("/account/password", {
        currentPassword: curPw,
        newPassword: newPw,
      });
      setCurPw("");
      setNewPw("");
      load();
      toast.success(tr("Password changed — other devices were signed out"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Couldn't change the password"));
    } finally {
      setSavingPw(false);
    }
  }

  async function signOutOthers() {
    const ok = await confirm({
      title: tr("Sign out everywhere else?"),
      description: tr("All other devices and browsers will need to sign in again."),
      confirmLabel: tr("Sign out others"),
    });
    if (!ok) return;
    try {
      const r = await api.post<{ revoked: number }>("/account/sessions/revoke-others");
      load();
      toast.success(
        r.revoked > 0
          ? tr("Signed out {0} other session{1}", { 0: r.revoked, 1: r.revoked === 1 ? "" : "s" })
          : tr("No other sessions were active"),
      );
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Couldn't sign out others"));
    }
  }

  async function deleteAccount(e: FormEvent) {
    e.preventDefault();
    setDeleting(true);
    try {
      await api.delete("/account", { currentPassword: deletePw });
      toast.success(tr("Account deleted"));
      await logout().catch(() => {});
      navigate("/");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Couldn't delete the account"));
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="display text-3xl">{tr("Account")}</h1>
        <p className="max-w-prose text-sm text-muted-foreground">{tr("Your sign-in details and active sessions.")}</p>
      </div>

      {/* Summary */}
      {info === null ? (
        <Skeleton className="h-[72px] w-full" />
      ) : (
        <div className="flex items-center gap-3 rounded-lg border bg-card p-3">
          <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
            <User className="size-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="truncate font-medium">{info.email}</span>
              {info.role === "admin" && <Badge>{tr("Admin")}</Badge>}
            </div>
            <div className="truncate text-xs text-muted-foreground">{tr("Joined {0}", { 0: formatDate(info.createdAt) })}
            </div>
          </div>
        </div>
      )}

      {/* Active sessions */}
      <Card>
        <CardHeader className="pb-2">
          <div className="flex items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Monitor className="size-4 text-muted-foreground" />{" "}{tr("Active sessions")}</CardTitle>
              <CardDescription>{tr("Everywhere this account is signed in right now.")}</CardDescription>
            </div>
            {sessions !== null && sessions.length > 1 && (
              <Button variant="outline" size="sm" onClick={signOutOthers}>
                <LogOut />{" "}{tr("Sign out others")}</Button>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {sessions === null ? (
            <div className="space-y-2">
              {Array.from({ length: 2 }).map((_, i) => (
                <Skeleton key={i} className="h-14 w-full" />
              ))}
            </div>
          ) : (
            <ul className="divide-y">
              {sessions.map((s) => {
                const DeviceIcon =
                  s.deviceType === "mobile"
                    ? Smartphone
                    : s.deviceType === "tablet"
                      ? Tablet
                      : Monitor;
                return (
                  <li key={s.id} className="flex items-center gap-3 py-2.5">
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground">
                      <DeviceIcon className="size-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-sm font-medium">
                        <span className="truncate">
                          {[s.browser, s.os].filter(Boolean).join(" · ") ||
                            tr("Unknown device")}
                        </span>
                        {s.current && (
                          <Badge variant="success" className="shrink-0">{tr("This device")}</Badge>
                        )}
                      </div>
                      <div className="truncate text-xs text-muted-foreground">
                        {tr("{0}Active {1} · signed in", { 0: s.country ? `${s.country} · ` : "", 1: timeAgo(s.lastActiveAt) })}{" "}
                        {formatDate(s.createdAt)}
                      </div>
                    </div>
                    {!s.current && (
                      <Hint label={tr("Sign out this device")} align="end">
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={tr("Sign out this device")}
                          onClick={() => revokeSession(s)}
                        >
                          <Trash2 />
                        </Button>
                      </Hint>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {info && <SecurityCard email={info.email} />}

      {/* Change password */}
      <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <KeyRound className="size-4 text-muted-foreground" />{" "}{tr("Change password")}</CardTitle>
            <CardDescription>{tr("Changing it signs out every other device.")}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={changePassword} className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="cur-pw">{tr("Current password")}</Label>
                <Input
                  id="cur-pw"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={curPw}
                  onChange={(e) => setCurPw(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="new-pw">{tr("New password")}</Label>
                <Input
                  id="new-pw"
                  type="password"
                  autoComplete="new-password"
                  required
                  minLength={8}
                  placeholder={tr("At least 8 characters")}
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={savingPw || !curPw || newPw.length < 8}>
                {savingPw && <Loader2 className="animate-spin" />}{tr("Change password")}</Button>
            </form>
          </CardContent>
        </Card>

      {/* Danger zone */}
      <Card className="border-destructive/30">
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldAlert className="size-4 text-destructive" />{" "}{tr("Danger zone")}</CardTitle>
          <CardDescription>{tr("Deleting your account removes every link, domain and API key — permanently.")}</CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" className="text-destructive" onClick={() => setDeleteOpen(true)}>{tr("Delete account…")}</Button>
        </CardContent>
      </Card>

      <Dialog open={deleteOpen} onOpenChange={(o) => { setDeleteOpen(o); if (!o) setDeletePw(""); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tr("Delete your account?")}</DialogTitle>
            <DialogDescription>{tr("Every short link stops working immediately. This cannot be undone.")}</DialogDescription>
          </DialogHeader>
          <form onSubmit={deleteAccount} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="del-pw">{tr("Confirm with your password")}</Label>
              <Input
                id="del-pw"
                type="password"
                autoComplete="current-password"
                required
                value={deletePw}
                onChange={(e) => setDeletePw(e.target.value)}
              />
            </div>
            <Button
              type="submit"
              variant="destructive"
              className="w-full"
              disabled={deleting || !deletePw}
            >
              {deleting && <Loader2 className="animate-spin" />}{tr("Delete my account")}</Button>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
