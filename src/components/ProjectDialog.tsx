import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, Loader2, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { compressImage } from "@/lib/image";
import { useConfig } from "@/lib/config";
import type { DomainDTO, DomainListDTO, ProjectDTO } from "@shared/types";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { tr } from "@/i18n";
import { ProjectTeam } from "@/components/ProjectTeam";
import { ColorPicker } from "@/components/ColorPicker";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Present = edit mode. */
  project?: ProjectDTO | null;
  /** All of the user's projects (for choosing a move target on delete). */
  projects: ProjectDTO[];
  onSaved: (project: ProjectDTO) => void;
  onDeleted?: (id: string) => void;
}

export function ProjectDialog({
  open,
  onOpenChange,
  project,
  projects,
  onSaved,
  onDeleted,
}: Props) {
  const isEdit = Boolean(project);
  const { config } = useConfig();
  const [name, setName] = useState("");
  const [color, setColor] = useState("");
  const [logo, setLogo] = useState("");
  const [defaultDomainId, setDefaultDomainId] = useState<string | null>(null);
  const [domains, setDomains] = useState<DomainDTO[]>([]);
  const [submitting, setSubmitting] = useState(false);

  // Delete sub-view (no native confirm): choose to move links or delete them.
  const others = projects.filter((p) => p.id !== project?.id && p.role === "owner");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteMode, setDeleteMode] = useState<"move" | "delete">("move");
  const [moveTo, setMoveTo] = useState("");

  useEffect(() => {
    if (open) {
      setName(project?.name ?? "");
      setColor(project?.color ?? "");
      setLogo(project?.logo ?? "");
      setDefaultDomainId(project?.defaultDomainId ?? null);
      setConfirmDelete(false);
      setDeleteMode("move");
      setMoveTo(projects.find((p) => p.id !== project?.id && p.role === "owner")?.id ?? "");
    }
  }, [open, project, projects]);

  // Usable custom domains to offer as the project's default.
  useEffect(() => {
    if (!open) return;
    let active = true;
    api
      .get<DomainListDTO>("/domains")
      .then((r) => {
        if (active)
          setDomains(
            r.domains.filter((d) => d.status === "verified" || d.status === "active"),
          );
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open]);

  async function pickLogo(file: File | undefined) {
    if (!file) return;
    if (file.size > 5_000_000) {
      toast.error(tr("Image is too large (max ~5MB)"));
      return;
    }
    try {
      setLogo(await compressImage(file, 512, 0.9));
    } catch {
      toast.error(tr("Couldn't read that image"));
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    try {
      const body = {
        name: name.trim(),
        color: color || "",
        logo: logo || null,
        defaultDomainId,
      };
      const { project: saved } = isEdit
        ? await api.patch<{ project: ProjectDTO }>(`/projects/${project!.id}`, body)
        : await api.post<{ project: ProjectDTO }>("/projects", body);
      onSaved(saved);
      toast.success(isEdit ? tr("Project updated") : tr("Project created"));
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Something went wrong"));
    } finally {
      setSubmitting(false);
    }
  }

  async function doDelete() {
    if (!project) return;
    setSubmitting(true);
    try {
      const qs =
        deleteMode === "move"
          ? `?action=move&to=${encodeURIComponent(moveTo)}`
          : "?action=delete";
      await api.delete(`/projects/${project.id}${qs}`);
      onDeleted?.(project.id);
      toast.success(tr("Project deleted"));
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Delete failed"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {confirmDelete && project ? (
          <>
            <DialogHeader>
              <DialogTitle>{tr("Delete “{0}”?", { 0: project.name })}</DialogTitle>
              <DialogDescription>
                {project.linkCount > 0
                  ? tr("This project has {0} {1}. Choose what happens to them.", { 0: project.linkCount, 1: project.linkCount === 1 ? tr("link") : tr("links") })
                  : tr("This project has no links.")}
              </DialogDescription>
            </DialogHeader>

            {project.linkCount > 0 && (
              <div className="space-y-3">
                {/* A wrapper <div>, not <label>: this row holds two form controls
                    (radio + select), and a <label> may be associated with only
                    one — nesting both makes clicks ambiguous. The radio is
                    labelled explicitly via htmlFor instead. */}
                <div className="flex items-start gap-3 rounded-lg border p-3 has-[:checked]:border-primary">
                  <input
                    id="del-move"
                    type="radio"
                    name="del"
                    checked={deleteMode === "move"}
                    onChange={() => setDeleteMode("move")}
                    className="mt-1 accent-primary"
                  />
                  <span className="min-w-0 flex-1 space-y-2">
                    <label htmlFor="del-move" className="block text-sm font-medium">{tr("Move the links to another project")}</label>
                    <select
                      value={moveTo}
                      onChange={(e) => setMoveTo(e.target.value)}
                      onClick={() => setDeleteMode("move")}
                      className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {others.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </span>
                </div>
                <label className="flex items-start gap-3 rounded-lg border p-3 has-[:checked]:border-destructive">
                  <input
                    type="radio"
                    name="del"
                    checked={deleteMode === "delete"}
                    onChange={() => setDeleteMode("delete")}
                    className="mt-1 accent-destructive"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium text-destructive">{tr("Delete the links too")}</span>
                    <span className="block text-xs text-muted-foreground">{tr("Permanently removes the {0} links and their analytics.", { 0: project.linkCount })}</span>
                  </span>
                </label>
              </div>
            )}

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setConfirmDelete(false)}
                disabled={submitting}
              >
                <ArrowLeft />{" "}{tr("Back")}</Button>
              <Button type="button" variant="destructive" onClick={doDelete} disabled={submitting}>
                {submitting && <Loader2 className="animate-spin" />}{tr("Delete project")}</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{isEdit ? tr("Edit project") : tr("New project")}</DialogTitle>
              <DialogDescription>
                {isEdit
                  ? tr("Rename or rebrand this project.")
                  : tr("Group links under a project with its own brand presets.")}
              </DialogDescription>
            </DialogHeader>

            <form onSubmit={submit} className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="pname">{tr("Name")}</Label>
                <Input
                  id="pname"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={tr("Marketing")}
                  autoFocus
                  maxLength={60}
                />
              </div>

              <div className="space-y-2">
                <Label>{tr("Brand color")}{" "}
                  <span className="font-normal text-muted-foreground">{tr("(optional)")}</span>
                </Label>
                <div className="flex items-center gap-2">
                  <ColorPicker value={color || config.brandColor} onChange={setColor} />
                  {color && (
                    <button
                      type="button"
                      onClick={() => setColor("")}
                      className="text-xs text-muted-foreground hover:text-foreground"
                    >{tr("Inherit")}</button>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <Label>{tr("Logo")}{" "}<span className="font-normal text-muted-foreground">{tr("(optional)")}</span>
                </Label>
                <div className="flex items-center gap-3">
                  {logo ? (
                    <img src={logo} alt="" className="size-11 rounded-lg border object-cover" />
                  ) : (
                    <div className="flex size-11 items-center justify-center rounded-lg border bg-muted text-xs text-muted-foreground">
                      —
                    </div>
                  )}
                  <label className="cursor-pointer rounded-lg border bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent">
                    {logo ? tr("Replace") : tr("Upload")}
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) => void pickLogo(e.target.files?.[0])}
                    />
                  </label>
                  {logo && (
                    <button
                      type="button"
                      onClick={() => setLogo("")}
                      className="text-sm text-muted-foreground hover:text-foreground"
                    >{tr("Remove")}</button>
                  )}
                </div>
              </div>

              {domains.length > 0 && (
                <div className="space-y-2">
                  <Label htmlFor="proj-domain">{tr("Default domain")}{" "}
                    <span className="font-normal text-muted-foreground">{tr("(optional)")}</span>
                  </Label>
                  <select
                    id="proj-domain"
                    value={defaultDomainId ?? ""}
                    onChange={(e) => setDefaultDomainId(e.target.value || null)}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <option value="">{tr("Default short link host")}</option>
                    {domains.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.hostname}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-muted-foreground">{tr("New links in this project start on this domain.")}</p>
                </div>
              )}

              <DialogFooter className="sm:justify-between">
                {isEdit && others.length > 0 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="text-destructive hover:text-destructive"
                    onClick={() => setConfirmDelete(true)}
                    disabled={submitting}
                  >
                    <Trash2 />{" "}{tr("Delete")}</Button>
                ) : (
                  <span />
                )}
                <div className="flex gap-2">
                  <DialogClose asChild>
                    <Button type="button" variant="outline">{tr("Cancel")}</Button>
                  </DialogClose>
                  <Button type="submit" disabled={submitting}>
                    {submitting && <Loader2 className="animate-spin" />}
                    {isEdit ? tr("Save") : tr("Create")}
                  </Button>
                </div>
              </DialogFooter>
            </form>
            {project && <ProjectTeam projectId={project.id} />}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
