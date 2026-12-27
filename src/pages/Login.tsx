import { lazy, Suspense, useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Fingerprint, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useAuth, type TwoFactorTicket } from "@/lib/auth";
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

  if (!loading && user) return <Navigate to="/dashboard" replace />;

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
      toast.success("Welcome back");
      navigate("/dashboard");
    } catch (err) {
      if (
        err instanceof ApiError &&
        err.status === 403 &&
        /verification/i.test(err.message)
      ) {
        // Challenge expired or was already used — mint a fresh one quietly.
        toast.error("Please try that check once more");
        setHuman(null);
        setHcNonce((n) => n + 1);
      } else {
        toast.error(err instanceof ApiError ? err.message : "Sign in failed");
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
      navigate("/dashboard");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Sign in failed");
      if (err instanceof ApiError && /password again/.test(err.message)) startOver();
    } finally {
      setSubmitting(false);
    }
  }

  async function onPasskey() {
    setSubmitting(true);
    try {
      setSignedIn(await signInWithPasskey());
      navigate("/dashboard");
    } catch (err) {
      if (!wasCancelled(err)) toast.error(err instanceof ApiError ? err.message : "Sign in failed");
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
            <CardTitle className="display text-2xl">Enter your code</CardTitle>
            <CardDescription>
              Open your authenticator app, or use one of your recovery codes.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={onCode} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="code">Code</Label>
                <Input id="code" autoFocus required autoComplete="one-time-code" autoCapitalize="none" spellCheck={false} maxLength={20} value={code} onChange={(e) => setCode(e.target.value)} />
              </div>
              <Button type="submit" className="w-full" disabled={submitting || code.trim().length < 6}>
                {submitting && <Loader2 className="animate-spin" />}
                Sign in
              </Button>
              <Button type="button" variant="ghost" className="w-full" onClick={startOver}>
                Use a different account
              </Button>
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
          <CardTitle className="display text-2xl">Sign in</CardTitle>
          <CardDescription>Welcome back. Enter your details.</CardDescription>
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
              <Label htmlFor="email">Email</Label>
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
              <Label htmlFor="password">Password</Label>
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
              {submitting && <Loader2 className="animate-spin" />}
              Sign in
            </Button>
          </form>
          {passkeysSupported() && (
            <Button variant="outline" className="mt-3 w-full" disabled={submitting} onClick={onPasskey}>
              <Fingerprint /> Sign in with a passkey
            </Button>
          )}
        </CardContent>
      </Card>
      <p className="mt-4 text-center text-sm text-muted-foreground">
        No account?{" "}
        <Link to="/register" className="font-medium text-primary hover:underline">
          Create one
        </Link>
      </p>
    </div>
  );
}
