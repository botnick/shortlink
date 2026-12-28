import { Link, Outlet, useNavigate } from "react-router-dom";
import { ChevronDown, Download, Globe, KeyRound, LayoutDashboard, LogOut, Shield, User } from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/lib/auth";
import { useInstall } from "@/lib/install";
import { useConfig } from "@/lib/config";
import { Logo } from "@/components/Logo";
import { LanguageToggle } from "@/components/LanguageToggle";
import { ThemeToggle } from "@/components/ThemeToggle";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { tr } from "@/i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export function Layout() {
  const { user, logout } = useAuth();
  const { config } = useConfig();
  const navigate = useNavigate();
  const { way, install } = useInstall();

  async function handleLogout() {
    try {
      await logout();
      toast.success(tr("Signed out"));
      navigate("/login");
    } catch {
      toast.error(tr("Couldn't sign out"));
    }
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
          <Link to={user ? "/dashboard" : "/"} className="rounded-md">
            <Logo />
          </Link>
          <div className="flex items-center gap-1">
            <LanguageToggle />
            <ThemeToggle />
            {user ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="sm" className="gap-2 px-2">
                    <span className="flex size-7 items-center justify-center rounded-full border bg-card">
                      <User className="size-3.5 text-muted-foreground" />
                    </span>
                    <span className="hidden max-w-[18ch] truncate text-sm sm:inline">
                      {user.email}
                    </span>
                    <ChevronDown className="size-4 text-muted-foreground" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-56">
                  <DropdownMenuLabel className="flex flex-col gap-1">
                    <span className="truncate font-normal text-muted-foreground">
                      {user.email}
                    </span>
                    {user.role === "admin" && (
                      <Badge variant="default" className="w-fit">{tr("Admin")}</Badge>
                    )}
                  </DropdownMenuLabel>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem asChild>
                    <Link to="/dashboard">
                      <LayoutDashboard />{tr("Dashboard")}</Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link to="/domains">
                      <Globe />{tr("Domains")}</Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link to="/apikeys">
                      <KeyRound />{tr("API keys")}</Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <Link to="/account">
                      <User />{tr("Account")}</Link>
                  </DropdownMenuItem>
                  {user.role === "admin" && (
                    <DropdownMenuItem asChild>
                      <Link to="/admin">
                        <Shield />{tr("Admin")}</Link>
                    </DropdownMenuItem>
                  )}
                  {way && (
                    <DropdownMenuItem
                      onClick={() =>
                        way === "prompt"
                          ? install()
                          : toast.message(tr("On iPhone: tap Share, then “Add to Home Screen”."), { duration: 10_000 })
                      }
                    >
                      <Download />
                      {tr("Install app")}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onClick={handleLogout}>
                    <LogOut />{tr("Sign out")}</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              <Button asChild size="sm">
                <Link to="/login">{tr("Sign in")}</Link>
              </Button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        <Outlet />
      </main>

      <footer className="border-t py-6">
        <div className="mx-auto flex max-w-5xl flex-col items-center gap-2 px-4 text-center text-xs text-muted-foreground sm:flex-row sm:justify-between">
          <span>{tr("{0} — a fast, clean URL shortener.", { 0: config.appName })}</span>
          <span className="flex items-center gap-3">
            <Link to="/terms" className="hover:text-foreground">{tr("Terms")}</Link>
            <Link to="/privacy" className="hover:text-foreground">{tr("Privacy")}</Link>
          </span>
        </div>
      </footer>
    </div>
  );
}
