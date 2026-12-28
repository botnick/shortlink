import { useState, type FormEvent } from "react";
import { Archive, ArchiveRestore, ChevronDown, FolderInput, Loader2, Power, PowerOff, Tag, Tags, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import type { LinkDTO, ProjectDTO } from "@shared/types";
import { api, ApiError } from "@/lib/api";
import { tr } from "@/i18n";
import { useConfirm } from "@/components/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type Action = "pause" | "activate" | "archive" | "restore" | "delete" | "tag" | "untag" | "move";
const BATCH = 100;

/** What to do with the links ticked on the dashboard. */
export function BulkBar({ links, projects, archivedView, onClear, onDone }: {
  links: LinkDTO[];
  projects: ProjectDTO[];
  archivedView: boolean;
  onClear: () => void;
  onDone: () => void;
}) {
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<"tag" | "untag" | "move" | null>(null);
  const [value, setValue] = useState("");
  const n = links.length;
  const tags = [...new Set(links.flatMap((l) => l.tags))].sort();
  const targets = projects.filter((p) => p.role === "owner");

  async function run(action: Action, more: { tag?: string; projectId?: string } = {}) {
    setBusy(true);
    try {
      let done = 0;
      for (let i = 0; i < n; i += BATCH) {
        const r = await api.post<{ count: number }>("/links/bulk", { ids: links.slice(i, i + BATCH).map((l) => l.id), action, ...more });
        done += r.count;
      }
      toast.success(tr("{0} links updated", { 0: done }));
      setAsking(null);
      onDone();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Update failed"));
    } finally {
      setBusy(false);
    }
  }
  function ask(kind: "tag" | "untag" | "move") {
    setValue(kind === "untag" ? (tags[0] ?? "") : kind === "move" ? (targets[0]?.id ?? "") : "");
    setAsking(kind);
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!asking || !value.trim()) return;
    void run(asking, asking === "move" ? { projectId: value } : { tag: value.trim() });
  }
  async function remove() {
    const ok = await confirm({
      title: tr("Delete {0} links?", { 0: n }),
      description: tr("Their short addresses stop working and their clicks are deleted. This can't be undone."),
      confirmLabel: tr("Delete"),
      destructive: true,
    });
    if (ok) await run("delete");
  }

  const select = "h-11 w-full rounded-md border border-input bg-background px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm";
  return (
    <>
      <div className="sticky bottom-4 z-20 mx-auto flex w-fit max-w-full items-center gap-1 rounded-xl border bg-popover p-1.5 pl-4 text-popover-foreground shadow-lg">
        <span className="mr-2 whitespace-nowrap text-sm font-medium tabular-nums" aria-live="polite">{tr("{0} selected", { 0: n })}</span>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button className="min-h-11" disabled={busy}>{busy && <Loader2 className="animate-spin" />}{tr("Actions")}<ChevronDown className="size-4 opacity-70" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="center" side="top">
            <DropdownMenuItem className="py-2.5" onClick={() => ask("tag")}><Tag />{tr("Add a tag")}</DropdownMenuItem>
            {tags.length > 0 && <DropdownMenuItem className="py-2.5" onClick={() => ask("untag")}><Tags />{tr("Remove a tag")}</DropdownMenuItem>}
            {targets.length > 1 && <DropdownMenuItem className="py-2.5" onClick={() => ask("move")}><FolderInput />{tr("Move to a project")}</DropdownMenuItem>}
            <DropdownMenuSeparator />
            {archivedView
              ? <DropdownMenuItem className="py-2.5" onClick={() => void run("restore")}><ArchiveRestore />{tr("Take out of the archive")}</DropdownMenuItem>
              : <DropdownMenuItem className="py-2.5" onClick={() => void run("archive")}><Archive />{tr("Archive")}</DropdownMenuItem>}
            {links.some((l) => !l.isActive) && <DropdownMenuItem className="py-2.5" onClick={() => void run("activate")}><Power />{tr("Turn on")}</DropdownMenuItem>}
            {links.some((l) => l.isActive) && <DropdownMenuItem className="py-2.5" onClick={() => void run("pause")}><PowerOff />{tr("Turn off")}</DropdownMenuItem>}
            <DropdownMenuSeparator />
            <DropdownMenuItem className="py-2.5" variant="destructive" onClick={() => void remove()}><Trash2 />{tr("Delete")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon" className="size-11" onClick={onClear} title={tr("Clear selection")} aria-label={tr("Clear selection")}><X /></Button>
      </div>

      <Dialog open={asking !== null} onOpenChange={(o) => !o && setAsking(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{asking === "move" ? tr("Move to a project") : asking === "untag" ? tr("Remove a tag") : tr("Add a tag")}</DialogTitle>
            <DialogDescription>{tr("Applies to {0} links.", { 0: n })}</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="bulk-value">{asking === "move" ? tr("Project") : tr("Tag")}</Label>
              {asking === "tag" ? (
                <Input id="bulk-value" autoFocus maxLength={40} value={value} onChange={(e) => setValue(e.target.value)} />
              ) : (
                <select id="bulk-value" value={value} onChange={(e) => setValue(e.target.value)} className={select}>
                  {asking === "move"
                    ? targets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)
                    : tags.map((t) => <option key={t}>{t}</option>)}
                </select>
              )}
            </div>
            <Button type="submit" className="min-h-11 w-full" disabled={busy || !value.trim()}>{busy && <Loader2 className="animate-spin" />}{tr("Apply")}</Button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
