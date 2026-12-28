import { lazy, Suspense, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Fingerprint, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth, type TwoFactorTicket } from "@/lib/auth";
import { placeAfterLogin } from "@/lib/afterLogin";
import { useConfig } from "@/lib/config";
import { api, ApiError } from "@/lib/api";
import { passkeysSupported, signInWithPasskey, wasCancelled } from "@/lib/passkey";
import type { UserDTO } from "@shared/types";
import type { HumanPayload } from "@/components/HumanCheck";
// Lazy: keep the whole captcha (8 games + 11 themes + recorder + PoW) out of the
// login critical-path bundle; it streams in while the user reads the form.
const HumanCheck = lazy(() =>
  import("@/components/HumanCheck").then((m) => ({ default: m.HumanCheck })),
);
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { tr } from "@/i18n";
import { Logo } from "@/components/Logo";

export function Login() {
  const { user, loading, login, setSignedIn } = useAuth();
  const [second, setSecond] = useState<TwoFactorTicket | null>(null);
  const [code, setCode] = useState("");
  const { config } = useConfig();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  // Honeypot — invisible to humans; bots that fill it are rejected.
  const [website, setWebsite] = useState("");
  // Human check (invisible / game, per admin setting).
  const checkOn = config.challengeMode !== "disabled";
  const [human, setHuman] = useState<HumanPayload | null>(null);
  const [hcNonce, setHcNonce] = useState(0);

  if (!loading && user) return <Navigate to={placeAfterLogin()} replace />;

  const canSubmit = !submitting && (!checkOn || human !== null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      const next = await login(email, password, { ...(human ?? {}), website });
      if (next) {
        setCode("");
        setSecond(next);
        return;
      }
      toast.success(tr("Welcome back"));
      navigate(placeAfterLogin());
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 403 &&
        /verification/i.test(err.raw)
      ) {
        // Challenge expired or was already used — mint a fresh one quietly.
        toast.error(tr("Please try that check once more"));
        setHuman(null);
        setHcNonce((n) => n + 1);
      } else {
        toast.error(err instanceof ApiError ? err.message : tr("Sign in failed"));
      }
    } finally {
      setSubmitting(false);
    }
  }

  function startOver() {
    setSecond(null);
    setHuman(null);
    setHcNonce((n) => n + 1); // the check was used up by the password step
  }

  async function onCode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      const { user: u } = await api.post<{ user: UserDTO }>("/auth/login/2fa", { ...second, code });
      setSignedIn(u);
      navigate(placeAfterLogin());
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Sign in failed"));
      if (err instanceof ApiError && /password again/.test(err.raw)) startOver();
    } finally {
      setSubmitting(false);
    }
  }

  async function onPasskey() {
    setSubmitting(true);
    try {
      setSignedIn(await signInWithPasskey());
      navigate(placeAfterLogin());
    } catch (err) {
      if (!wasCancelled(err)) toast.error(err instanceof ApiError ? err.message : tr("Sign in failed"));
    } finally {
      setSubmitting(false);
    }
  }

  if (second) {
    return (
      <div className="mx-auto max-w-sm py-8">
        <div className="mb-6 flex justify-center">
          <Logo />
        </div>
        <Card>
          <CardHeader>
            <CardTitle className="display text-2xl">{tr("Enter your code")}</CardTitle>
            <CardDescription>{tr("Open your authenticator app, or use one of your recovery codes.")}</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onCode} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="code">{tr("Code")}</Label>
                <Input id="code" autoFocus required autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />
              </div>
              <Button type="submit" className="w-full" disabled={submitting || code.trim().length < 6}>
                {submitting && <Loader2 className="animate-spin" />}{tr("Sign in")}</Button>
              <Button type="button" variant="ghost" className="w-full" onClick={startOver}>{tr("Use a different account")}</Button>
            </form>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-sm py-8">
      <div className="mb-6 flex justify-center">
        <Logo />
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="display text-2xl">{tr("Sign in")}</CardTitle>
          <CardDescription>{tr("Welcome back. Enter your details.")}</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="space-y-4">
            {/* Honeypot: hidden from humans (and screen readers); bots fill it. */}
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
              <Input
                id="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">{tr("Password")}</Label>
                {config.passwordResetEnabled && (
                  <Link to="/forgot" className="text-sm text-primary hover:underline">{tr("Forgot password?")}</Link>
                )}
              </div>
              <Input
                id="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            {checkOn && (
              <Suspense fallback={<div className="h-24 animate-pulse rounded-xl border bg-muted/30" />}>
                <HumanCheck action="login" nonce={hcNonce} onChange={setHuman} />
              </Suspense>
            )}

            <Button type="submit" className="w-full" disabled={!canSubmit}>
              {submitting && <Loader2 className="animate-spin" />}{tr("Sign in")}</Button>
          </form>
          {passkeysSupported() && (
            <Button variant="outline" className="mt-3 w-full" disabled={submitting} onClick={onPasskey}>
              <Fingerprint />{" "}{tr("Sign in with a passkey")}</Button>
          )}
        </CardContent>
      </Card>
      <p className="mt-4 text-center text-sm text-muted-foreground">{tr("No account?")}{" "}
        <Link to="/register" className="font-medium text-primary hover:underline">{tr("Create one")}</Link>
      </p>
    </div>
  );
}
