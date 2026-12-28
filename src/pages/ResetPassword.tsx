import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { AuthCard } from "@/components/AuthCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { tr } from "@/i18n";

export function ResetPassword() {
  const navigate = useNavigate();
  const { refresh } = useAuth();
  const [token] = useState(() => location.hash.slice(1));
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mismatch = again !== "" && again !== password;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || password !== again) return;
    setBusy(true);
    setError("");
    try {
      await api.post("/auth/reset", { token, password });
      await refresh(); // every session was closed, including one open here
      toast.success(tr("Password changed. Sign in with the new one."));
      navigate("/login", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tr("Something went wrong"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthCard
      title={tr("Set a new password")}
      description={tr("You’ll be signed out everywhere else.")}
      footer={<Link to="/login" className="font-medium text-primary hover:underline">{tr("Back to sign in")}</Link>}
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="new">{tr("New password")}</Label>
          <Input id="new" type="password" autoComplete="new-password" required minLength={8} placeholder={tr("At least 8 characters")} value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="again">{tr("Confirm password")}</Label>
          <Input id="again" type="password" autoComplete="new-password" required value={again} aria-invalid={mismatch} onChange={(e) => setAgain(e.target.value)} />
          {mismatch && <p className="text-sm text-destructive">{tr("Passwords don’t match.")}</p>}
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={busy || mismatch}>
          {busy && <Loader2 className="animate-spin" />}
          {tr("Save new password")}
        </Button>
      </form>
    </AuthCard>
  );
}
