import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { selectProject } from "@/lib/useProjects";
import { AuthCard } from "@/components/AuthCard";
import { PageLoader } from "@/components/PageLoader";
import { Button } from "@/components/ui/button";
import type { ProjectRole } from "@shared/types";
import { tr } from "@/i18n";

interface Invite {
  projectName: string;
  ownerEmail: string;
  role: ProjectRole;
}

export function JoinProject() {
  const navigate = useNavigate();
  const [token] = useState(() => location.hash.slice(1));
  const [invite, setInvite] = useState<Invite | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .post<Invite>("/projects/invite", { token })
      .then((r) => active && setInvite(r))
      .catch((e) => active && setError(e instanceof ApiError ? e.message : tr("Something went wrong")));
    return () => {
      active = false;
    };
  }, [token]);

  async function join() {
    setBusy(true);
    try {
      const { projectId } = await api.post<{ projectId: string }>("/projects/join", { token });
      selectProject(projectId);
      toast.success(tr("You’re in"));
      navigate("/dashboard", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : tr("Something went wrong"));
    } finally {
      setBusy(false);
    }
  }

  if (error) {
    return (
      <AuthCard title={tr("This invitation doesn’t work")} description={error}>
        <Button asChild variant="outline" className="w-full"><Link to="/dashboard">{tr("Back to dashboard")}</Link></Button>
      </AuthCard>
    );
  }
  if (!invite) return <PageLoader />;
  return (
    <AuthCard
      title={tr("Join “{0}”", { 0: invite.projectName })}
      description={
        invite.role === "editor"
          ? tr("{0} invited you to add and edit links in this project.", { 0: invite.ownerEmail })
          : tr("{0} invited you to see the links and stats in this project.", { 0: invite.ownerEmail })
      }
    >
      <div className="flex flex-col gap-2">
        <Button onClick={join} disabled={busy}>{busy && <Loader2 className="animate-spin" />}{tr("Join project")}</Button>
        <Button asChild variant="ghost"><Link to="/dashboard">{tr("Not now")}</Link></Button>
      </div>
    </AuthCard>
  );
}
