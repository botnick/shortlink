import { lazy, Suspense, useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { useConfig } from "@/lib/config";
import { AuthCard } from "@/components/AuthCard";
import type { HumanPayload } from "@/components/HumanCheck";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { lang, tr } from "@/i18n";

const HumanCheck = lazy(() =>
  import("@/components/HumanCheck").then((m) => ({ default: m.HumanCheck })),
);

export function ForgotPassword() {
  const { config } = useConfig();
  const [email, setEmail] = useState("");
  const [website, setWebsite] = useState("");
  const [human, setHuman] = useState<HumanPayload | null>(null);
  const [nonce, setNonce] = useState(0);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const checkOn = config.challengeMode !== "disabled";

  if (!config.passwordResetEnabled) return <Navigate to="/login" replace />;

  const back = (
    <Link to="/login" className="font-medium text-primary hover:underline">{tr("Back to sign in")}</Link>
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await api.post("/auth/forgot", { email, lang, website, ...(human ?? {}) });
      setSent(true);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Something went wrong"));
      setHuman(null);
      setNonce((n) => n + 1);
    } finally {
      setBusy(false);
    }
  }

  if (sent) {
    return (
      <AuthCard
        title={tr("Check your email")}
        description={tr("If {0} has an account here, a reset link is on its way. It works for 1 hour. Look in spam too.", { 0: email })}
        footer={back}
      />
    );
  }
  return (
    <AuthCard
      title={tr("Forgot your password?")}
      description={tr("Enter your email and we’ll send a link to set a new one.")}
      footer={back}
    >
      <form onSubmit={submit} className="space-y-4">
        <input
          type="text"
          name="website"
          value={website}
          onChange={(e) => setWebsite(e.target.value)}
          className="hidden"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
        />
        <div className="space-y-2">
          <Label htmlFor="email">{tr("Email")}</Label>
          <Input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {checkOn && (
          <Suspense fallback={<div className="h-24 animate-pulse rounded-xl border bg-muted/30" />}>
            <HumanCheck action="reset" nonce={nonce} onChange={setHuman} />
          </Suspense>
        )}
        <Button type="submit" className="w-full" disabled={busy || (checkOn && !human)}>
          {busy && <Loader2 className="animate-spin" />}
          {tr("Send reset link")}
        </Button>
      </form>
    </AuthCard>
  );
}
