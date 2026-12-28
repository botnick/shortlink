import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { Copy, KeyRound, Link2, MoreHorizontal, Plus, Search, ShieldCheck, ShieldOff, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDate } from "@/lib/format";
import { useSearchList } from "@/lib/useSearchList";
import { useConfirm } from "@/components/ConfirmProvider";
import type { AdminUserDTO, AdminUserListDTO, Role } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { tr, trx } from "@/i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function AdminTeam() {
  const confirm = useConfirm();
  const navigate = useNavigate();
  const { user: me } = useAuth();
  const list = useSearchList<AdminUserDTO>(async ({ q, cursor }) => {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (cursor) params.set("cursor", cursor);
    const r = await api.get<AdminUserListDTO>(`/admin/users?${params}`);
    return { items: r.users, nextCursor: r.nextCursor, total: r.total };
  });

  const [addOpen, setAddOpen] = useState(false);
  const [resetLink, setResetLink] = useState("");
  const [resetUser, setResetUser] = useState<AdminUserDTO | null>(null);

  async function setRole(u: AdminUserDTO, role: Role) {
    try {
      await api.patch(`/admin/users/${u.id}`, { role });
      list.patchItem((x) => x.id === u.id, (x) => ({ ...x, role }));
      toast.success(role === "admin" ? tr("{0} is now an admin", { 0: u.email }) : tr("{0} is no longer an admin", { 0: u.email }));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Update failed"));
    }
  }

  // Lets someone back in without the admin ever knowing the new password.
  async function copyResetLink(u: AdminUserDTO) {
    try {
      const { url } = await api.post<{ url: string }>(`/admin/users/${u.id}/reset-link`);
      try {
        await navigator.clipboard.writeText(url);
        toast.success(tr("Reset link copied. Send it to {0}; it works once, for 24 hours.", { 0: u.email }));
      } catch {
        setResetLink(url); // clipboard refused: show it to copy by hand
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Something went wrong"));
    }
  }

  async function removeUser(u: AdminUserDTO) {
    if (
      !(await confirm({
        title: tr("Delete {0}?", { 0: u.email }),
        description: tr("This removes their account and links."),
        confirmLabel: tr("Delete"),
        destructive: true,
      }))
    )
      return;
    try {
      await api.delete(`/admin/users/${u.id}`);
      list.removeItem((x) => x.id === u.id);
      toast.success(tr("User deleted"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Delete failed"));
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            value={list.query}
            onChange={(e) => list.setQuery(e.target.value)}
            placeholder={tr("Search by email…")}
            className="h-10 w-full rounded-lg border bg-background pl-9 pr-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <Button onClick={() => setAddOpen(true)}><Plus />{" "}{tr("Add member")}</Button>
      </div>

      {list.loading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-16 w-full" />)}
        </div>
      ) : list.items.length === 0 ? (
        <p className="rounded-xl border border-dashed py-12 text-center text-sm text-muted-foreground">{tr("No members found.")}</p>
      ) : (
        <ul className="space-y-2">
          {list.items.map((u) => {
            const isSelf = u.id === me?.id;
            return (
              <li key={u.id} className="flex items-center gap-3 rounded-lg border bg-card p-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{u.email}</div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                    <Badge variant={u.role === "admin" ? "default" : "muted"}>{tr(u.role)}</Badge>
                    {u.isPrimary && <Badge variant="secondary">{tr("Primary")}</Badge>}
                    {isSelf && <span>{tr("you")}</span>}
                    <span>{tr("{0} link{1}", { 0: u.linkCount, 1: u.linkCount === 1 ? "" : "s" })}</span>
                    <span>{tr("· joined {0}", { 0: formatDate(u.createdAt) })}</span>
                  </div>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon" aria-label={tr("User actions")} title={tr("More actions")}><MoreHorizontal /></Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    {u.linkCount > 0 && (
                      <DropdownMenuItem
                        onClick={() =>
                          navigate(
                            `/admin/links?user=${u.id}&email=${encodeURIComponent(u.email)}`,
                          )
                        }
                      >
                        <Link2 />{" "}{tr("View links")}</DropdownMenuItem>
                    )}
                    <DropdownMenuItem onClick={() => setResetUser(u)}><KeyRound />{" "}{tr("Reset password")}</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => void copyResetLink(u)}><Copy />{" "}{tr("Copy reset link")}</DropdownMenuItem>
                    {!u.isPrimary && !isSelf && (
                      <>
                        {u.role === "user" ? (
                          <DropdownMenuItem onClick={() => setRole(u, "admin")}><ShieldCheck />{" "}{tr("Make admin")}</DropdownMenuItem>
                        ) : (
                          <DropdownMenuItem onClick={() => setRole(u, "user")}><ShieldOff />{" "}{tr("Remove admin")}</DropdownMenuItem>
                        )}
                        <DropdownMenuSeparator />
                        <DropdownMenuItem variant="destructive" onClick={() => removeUser(u)}><Trash2 />{" "}{tr("Delete user")}</DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            );
          })}
        </ul>
      )}

      {list.hasMore && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={list.loadMore} disabled={list.loadingMore}>
            {list.loadingMore ? tr("Loading…") : tr("Load more")}
          </Button>
        </div>
      )}

      <AddMemberDialog open={addOpen} onOpenChange={setAddOpen} onAdded={(u) => list.addItem(u)} />
      <Dialog open={resetLink !== ""} onOpenChange={(o) => !o && setResetLink("")}>
        <DialogContent>
          <DialogHeader><DialogTitle>{tr("Copy reset link")}</DialogTitle></DialogHeader>
          <Input readOnly value={resetLink} aria-label={tr("Copy reset link")} onFocus={(e) => e.target.select()} />
        </DialogContent>
      </Dialog>
      <ResetPasswordDialog user={resetUser} onOpenChange={(o) => !o && setResetUser(null)} />
    </div>
  );
}

function AddMemberDialog({
  open,
  onOpenChange,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onAdded: (u: AdminUserDTO) => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const { user } = await api.post<{ user: AdminUserDTO }>("/admin/users", { email, password, role });
      toast.success(tr("{0} added", { 0: user.email }));
      setEmail(""); setPassword(""); setRole("user");
      onOpenChange(false);
      onAdded(user);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Couldn't add member"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>{tr("Add member")}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="m-email">{tr("Email")}</Label>
            <Input id="m-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="m-pass">{tr("Password")}</Label>
            <Input id="m-pass" type="text" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={tr("At least 8 characters")} />
          </div>
          <div className="space-y-2">
            <Label>{tr("Role")}</Label>
            <div className="flex gap-1 rounded-lg bg-muted p-1">
              {(["user", "admin"] as Role[]).map((r) => (
                <button key={r} type="button" onClick={() => setRole(r)}
                  className={role === r ? "flex-1 rounded-md bg-card px-3 py-1.5 text-sm font-medium shadow-sm" : "flex-1 rounded-md px-3 py-1.5 text-sm font-medium text-muted-foreground"}>
                  {tr(r)}
                </button>
              ))}
            </div>
          </div>
          <Button type="submit" className="w-full" disabled={saving}>{saving ? tr("Adding…") : tr("Add member")}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ResetPasswordDialog({
  user,
  onOpenChange,
}: {
  user: AdminUserDTO | null;
  onOpenChange: (o: boolean) => void;
}) {
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    try {
      await api.post(`/admin/users/${user.id}/password`, { password });
      toast.success(tr("Password reset — {0} was signed out", { 0: user.email }));
      setPassword("");
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Reset failed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={user !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader><DialogTitle>{tr("Reset password")}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <p className="text-sm text-muted-foreground">{trx("Set a new password for {0}. They’ll be signed out of all sessions.", { 0: <span className="font-medium">{user?.email}</span> })}</p>
          <div className="space-y-2">
            <Label htmlFor="r-pass">{tr("New password")}</Label>
            <Input id="r-pass" type="text" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={tr("At least 8 characters")} />
          </div>
          <Button type="submit" className="w-full" disabled={saving}>{saving ? tr("Saving…") : tr("Reset password")}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
