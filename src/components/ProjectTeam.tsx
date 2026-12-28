import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Loader2, X } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { formatDate } from "@/lib/format";
import type { ProjectMemberDTO, ProjectTeamDTO } from "@shared/types";
import { Button } from "@/components/ui/button";
import { tr } from "@/i18n";

type Role = ProjectMemberDTO["role"];
const roleName = (r: Role) => (r === "editor" ? tr("Can edit") : tr("Can view"));
const fail = (e: unknown) => toast.error(e instanceof ApiError ? e.message : tr("Something went wrong"));
const selectClass =
  "h-11 rounded-md border border-input bg-background px-2 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9 sm:text-sm";

function RoleSelect({ value, onChange, label }: { value: Role; onChange: (r: Role) => void; label: string }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as Role)} className={selectClass}>
      <option value="editor">{roleName("editor")}</option>
      <option value="viewer">{roleName("viewer")}</option>
    </select>
  );
}

/** Who else can use a project. Inviting makes a link to pass on in any chat, so
 *  it needs no mail service and never reveals who has an account. */
export function ProjectTeam({ projectId }: { projectId: string }) {
  const [team, setTeam] = useState<ProjectTeamDTO | null>(null);
  const [role, setRole] = useState<Role>("editor");
  const [url, setUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const base = `/projects/${projectId}`;

  const load = useCallback(
    () => api.get<ProjectTeamDTO>(`${base}/team`).then(setTeam).catch(() => {}),
    [base],
  );
  useEffect(() => void load(), [load]);

  async function run(work: Promise<unknown>) {
    setBusy(true);
    await work.catch(fail);
    await load();
    setBusy(false);
  }
  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error(tr("Couldn't copy")); // the link stays on screen to copy by hand
    }
  }
  const invite = () =>
    run(
      api.post<{ url: string }>(`${base}/invites`, { role }).then(async (r) => {
        setUrl(r.url);
        await copy(r.url);
      }),
    );

  if (!team || (team.limit === 0 && team.members.length === 0)) return null;
  const full = team.members.length + team.invites.length >= team.limit;

  return (
    <section className="space-y-3 border-t pt-4">
      <div>
        <h3 className="text-sm font-medium">{tr("Shared with")}</h3>
        <p className="text-xs text-muted-foreground">{tr("Send an invitation link in any chat. It works once, for 7 days.")}</p>
      </div>

      {(team.members.length > 0 || team.invites.length > 0) && (
        <ul className="divide-y rounded-lg border">
          {team.members.map((m) => (
            <li key={m.userId} className="flex items-center gap-2 py-1.5 pl-3 pr-1.5">
              <span className="min-w-0 flex-1 truncate text-sm" title={m.email}>{m.email}</span>
              <RoleSelect label={tr("What {0} can do", { 0: m.email })} value={m.role} onChange={(r) => void run(api.patch(`${base}/members/${m.userId}`, { role: r }))} />
              <Button type="button" variant="ghost" size="icon" className="size-11 sm:size-9" disabled={busy} title={tr("Remove")} aria-label={tr("Remove {0}", { 0: m.email })} onClick={() => void run(api.delete(`${base}/members/${m.userId}`))}>
                <X />
              </Button>
            </li>
          ))}
          {team.invites.map((i) => (
            <li key={i.id} className="flex items-center gap-2 py-1.5 pl-3 pr-1.5 text-sm text-muted-foreground">
              <span className="min-w-0 flex-1">
                {tr("Waiting for someone · {0} · until {1}", { 0: roleName(i.role), 1: formatDate(i.expiresAt) })}
              </span>
              <Button type="button" variant="ghost" size="icon" className="size-11 sm:size-9" disabled={busy} title={tr("Cancel invitation")} aria-label={tr("Cancel invitation")} onClick={() => { setUrl(""); void run(api.delete(`${base}/invites/${i.id}`)); }}>
                <X />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {url && (
        <div className="flex items-center gap-2">
          <input readOnly value={url} aria-label={tr("Invitation link")} onFocus={(e) => e.target.select()} className="h-11 min-w-0 flex-1 rounded-md border bg-muted/40 px-3 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring sm:h-9" />
          <Button type="button" variant="outline" size="icon" className="size-11 sm:size-9" title={tr("Copy")} aria-label={tr("Copy")} onClick={() => void copy(url)}>
            {copied ? <Check /> : <Copy />}
          </Button>
        </div>
      )}
      {full ? (
        <p className="text-xs text-muted-foreground">{tr("A project can be shared with up to {0} people", { 0: team.limit })}</p>
      ) : (
        <div className="flex gap-2">
          <RoleSelect label={tr("What they can do")} value={role} onChange={setRole} />
          <Button type="button" variant="outline" className="min-h-11 flex-1 sm:min-h-9" disabled={busy} onClick={() => void invite()}>
            {busy && <Loader2 className="animate-spin" />}
            {copied ? tr("Link copied") : tr("Create invitation link")}
          </Button>
        </div>
      )}
    </section>
  );
}
