import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link as RouterLink, useNavigate } from "react-router-dom";
import {
  Archive,
  ArchiveRestore,
  BarChart3,
  Check,
  CopyPlus,
  Download,
  ListFilter,
  ExternalLink,
  LayoutList,
  Link2,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Power,
  PowerOff,
  QrCode,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { formatNumber, timeAgo } from "@/lib/format";
import type { LinkDTO, LinkListDTO, ProjectDTO } from "@shared/types";
import { useProjects } from "@/lib/useProjects";
import { isHttpUrl } from "@/lib/linkForm";
import { useAuth } from "@/lib/auth";
import { ProjectSwitcher } from "@/components/ProjectSwitcher";
import { ProjectDialog } from "@/components/ProjectDialog";
import { BulkImportDialog } from "@/components/BulkImportDialog";
import { useConfirm } from "@/components/ConfirmProvider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Hint } from "@/components/ui/tooltip";
import { CopyButton } from "@/components/CopyButton";
import { BulkBar } from "@/components/BulkBar";
import { Checkbox } from "@/components/ui/checkbox";
import { tr } from "@/i18n";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

type Filter = "" | "active" | "paused" | "expired" | "dead" | "page" | "archived";
const FILTERS: { value: Filter; label: string }[] = [
  { value: "", label: tr("All links") },
  { value: "active", label: tr("Working") },
  { value: "paused", label: tr("Turned off") },
  { value: "expired", label: tr("Expired") },
  { value: "dead", label: tr("Destination not working") },
  { value: "page", label: tr("Link pages") },
  { value: "archived", label: tr("Archived") },
];

export function Dashboard() {
  const [links, setLinks] = useState<LinkDTO[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  const [activeTag, setActiveTag] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("");
  const [sort, setSort] = useState<"" | "clicks">("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [selecting, setSelecting] = useState(false);
  // The link you already have for the address just typed into quick create.
  const [existing, setExisting] = useState<LinkDTO | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [quickUrl, setQuickUrl] = useState("");
  const [quickSubmitting, setQuickSubmitting] = useState(false);
  const reqId = useRef(0);
  const loadingMoreRef = useRef(false);
  const navigate = useNavigate();

  const { user } = useAuth();
  const confirm = useConfirm();
  const { projects, selected, selectedId, setSelectedId, refresh: refreshProjects } =
    useProjects();
  const [projectDialog, setProjectDialog] = useState<{
    open: boolean;
    project: ProjectDTO | null;
  }>({ open: false, project: null });

  const fetchPage = useCallback(
    async (q: string, cur: string | null, pid: string | null, tag: string | null) => {
      const params = new URLSearchParams();
      if (q) params.set("q", q);
      if (cur) params.set("cursor", cur);
      if (pid) params.set("projectId", pid);
      if (tag) params.set("tag", tag);
      if (filter) params.set("filter", filter);
      if (sort) params.set("sort", sort);
      return api.get<LinkListDTO>(`/links?${params}`);
    },
    [filter, sort],
  );

  // "/" searches and "c" creates, unless you're typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.ctrlKey || e.metaKey || e.altKey || el.closest("input, textarea, select, [contenteditable], [role=dialog], [role=menu]")) return;
      if (e.key === "/") {
        e.preventDefault();
        searchBox.current?.focus();
      } else if (e.key === "c") navigate("/dashboard/links/new");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navigate]);

  // Debounce the search box.
  useEffect(() => {
    const t = setTimeout(() => setSearch(query.trim()), 250);
    return () => clearTimeout(t);
  }, [query]);

  // Reload from scratch whenever the (debounced) search changes.
  useEffect(() => {
    const id = ++reqId.current;
    setLoading(true);
    setPicked(new Set());
    fetchPage(search, null, selectedId, activeTag)
      .then((data) => {
        if (id !== reqId.current) return;
        setLinks(data.links);
        setCursor(data.nextCursor);
      })
      .catch(() => {
        if (id === reqId.current) toast.error(tr("Couldn't load your links"));
      })
      .finally(() => {
        if (id === reqId.current) setLoading(false);
      });
  }, [search, selectedId, activeTag, nonce, fetchPage]);

  async function loadMore() {
    // Synchronous guard: a state-only check updates a render late, so a rapid
    // second call could append the same cursor page twice.
    if (!cursor || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    const id = reqId.current;
    setLoadingMore(true);
    try {
      const data = await fetchPage(search, cursor, selectedId, activeTag);
      // A search/filter change reset the list while this was in flight — drop it.
      if (id !== reqId.current) return;
      setLinks((prev) => [...prev, ...data.links]);
      setCursor(data.nextCursor);
    } catch {
      if (id === reqId.current) toast.error(tr("Couldn't load more"));
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }

  function upsert(link: LinkDTO) {
    setLinks((prev) => {
      const exists = prev.some((l) => l.id === link.id);
      return exists
        ? prev.map((l) => (l.id === link.id ? link : l))
        : [link, ...prev];
    });
  }

  // Quick create: paste a long link, hit Shorten, and the server picks the
  // back-half. A bare domain gets https:// added, like the full editor does.
  const quickDestination = quickUrl.trim()
    ? isHttpUrl(quickUrl.trim())
      ? quickUrl.trim()
      : `https://${quickUrl.trim()}`
    : "";
  const quickValid = isHttpUrl(quickDestination);

  async function quickCreate(e: FormEvent) {
    e.preventDefault();
    if (!quickValid || quickSubmitting) return;
    setQuickSubmitting(true);
    try {
      // Pressing it again after the hint makes a second link on purpose.
      if (existing?.destination !== quickDestination) {
        const q = new URLSearchParams({ destination: quickDestination, ...(selectedId ? { projectId: selectedId } : {}) });
        const { links: same } = await api.get<LinkListDTO>(`/links?${q}`);
        if (same[0]) return setExisting(same[0]);
      }
      const { link } = await api.post<{ link: LinkDTO }>("/links", {
        destination: quickDestination,
        projectId: selectedId ?? undefined,
      });
      upsert(link);
      setExisting(null);
      setQuickUrl("");
      void refreshProjects();
      toast.success(tr("Short link created"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Couldn't create link"));
    } finally {
      setQuickSubmitting(false);
    }
  }

  async function toggleActive(link: LinkDTO) {
    try {
      const { link: updated } = await api.patch<{ link: LinkDTO }>(
        `/links/${link.id}`,
        { isActive: !link.isActive },
      );
      upsert(updated);
      toast.success(updated.isActive ? tr("Link activated") : tr("Link deactivated"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Update failed"));
    }
  }

  async function setArchived(link: LinkDTO, archived: boolean) {
    try {
      await api.patch(`/links/${link.id}`, { archived });
      setLinks((prev) => prev.filter((l) => l.id !== link.id));
      toast.success(archived ? tr("Archived. The short link still works.") : tr("Back in your links"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Update failed"));
    }
  }
  const pick = (id: string, on: boolean) =>
    setPicked((s) => {
      const next = new Set(s);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const editable = links.filter((l) => l.canEdit);
  const chosen = links.filter((l) => picked.has(l.id));
  const picking = selecting || picked.size > 0;

  const canAdd = !selected || selected.role !== "viewer";
  const editPath = (l: LinkDTO) =>
    l.page ? `/dashboard/pages/${l.id}/edit` : `/dashboard/links/${l.id}/edit`;

  async function manageProject() {
    if (!selected) return;
    if (selected.role === "owner") return setProjectDialog({ open: true, project: selected });
    const ok = await confirm({
      title: tr("Leave “{0}”?", { 0: selected.name }),
      description: tr("You won’t see its links any more. The links themselves keep working."),
      confirmLabel: tr("Leave"),
      destructive: true,
    });
    if (!ok || !user) return;
    try {
      await api.delete(`/projects/${selected.id}/members/${user.id}`);
      await refreshProjects();
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Something went wrong"));
    }
  }

  async function remove(link: LinkDTO) {
    const ok = await confirm({
      title: tr("Delete /{0}?", { 0: link.slug }),
      description: tr("This can't be undone."),
      confirmLabel: tr("Delete"),
      destructive: true,
    });
    if (!ok) return;
    try {
      await api.delete(`/links/${link.id}`);
      setLinks((prev) => prev.filter((l) => l.id !== link.id));
      void refreshProjects();
      toast.success(tr("Link deleted"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Delete failed"));
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <ProjectSwitcher
            projects={projects}
            selected={selected}
            onSelect={setSelectedId}
            onNew={() => setProjectDialog({ open: true, project: null })}
            onManage={() => void manageProject()}
          />
          {selected && (
            <span className="hidden whitespace-nowrap text-sm text-muted-foreground sm:inline">
              {formatNumber(selected.linkCount)} {selected.linkCount === 1 ? tr("link") : tr("links")}
            </span>
          )}
        </div>
        {canAdd && (
          <div className="flex shrink-0 items-center gap-2">
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" aria-label={tr("Import or export")} title={tr("Import or export")}>
                  <Upload /> <span className="hidden sm:inline">{tr("Import")}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem className="py-2.5" onClick={() => setImportOpen(true)}>
                  <Upload /> {tr("Import links")}
                </DropdownMenuItem>
                <DropdownMenuItem className="py-2.5" asChild>
                  <a href={`/api/links/export.csv${selectedId ? `?projectId=${selectedId}` : ""}`} download>
                    <Download /> {tr("Export links (CSV)")}
                  </a>
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button aria-label={tr("Create new")} title={tr("Create new")}>
                  <Plus /> <span className="hidden sm:inline">{tr("Create new")}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem className="py-2.5" onClick={() => navigate("/dashboard/links/new")}>
                  <Link2 /> {tr("Short link")}
                </DropdownMenuItem>
                <DropdownMenuItem className="py-2.5" onClick={() => navigate("/dashboard/pages/new")}>
                  <LayoutList /> {tr("Link page")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>

      {/* Quick create — paste a link and shorten it instantly (the server picks
          the back-half). The full editor ("New link") stays for tracking/options. */}
      {canAdd && <div className="space-y-1.5">
        <form
          onSubmit={quickCreate}
          className="flex flex-col gap-2 rounded-xl border bg-card p-3 sm:flex-row sm:items-center sm:gap-3 sm:p-4"
        >
          <div className="relative flex-1">
            <Link2 className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="url"
              inputMode="url"
              value={quickUrl}
              onChange={(e) => setQuickUrl(e.target.value)}
              placeholder={tr("Paste a long link to shorten…")}
              aria-label={tr("Paste a link to shorten")}
              className="h-11 w-full rounded-lg border bg-background pl-9 pr-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <Button
            type="submit"
            disabled={!quickValid || quickSubmitting}
            className="min-h-11 shrink-0"
          >
            {quickSubmitting ? <Loader2 className="animate-spin" /> : <Plus />}{tr("Shorten")}</Button>
        </form>
        {existing && existing.destination === quickDestination && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-4 py-3 text-sm" role="status">
            <span className="min-w-0 flex-1 basis-56">
              {tr("You already have a link to this page:")}{" "}
              <a href={existing.shortUrl} target="_blank" rel="noreferrer" className="break-all font-medium text-primary hover:underline">{existing.shortUrl}</a>
            </span>
            <span className="flex gap-2">
              <CopyButton value={existing.shortUrl} label={tr("Copy")} variant="secondary" className="min-h-11" />
              <Button variant="ghost" className="min-h-11" disabled={quickSubmitting} onClick={(e) => void quickCreate(e as unknown as FormEvent)}>{tr("Make another")}</Button>
            </span>
          </div>
        )}
        {quickUrl.trim() && !quickValid && (
          <p className="px-1 text-xs text-amber-600">{tr("Enter a valid link, e.g. example.com — we’ll add https:// for you.")}</p>
        )}
      </div>}

      <div className="flex gap-2">
      <div className="relative min-w-0 flex-1">
        <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <input
          ref={searchBox}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={tr("Search your links…")}
          aria-label={tr("Search your links")}
          className="h-11 w-full rounded-lg border bg-background pl-9 pr-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
        />
      </div>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="outline" className={cn("h-11 shrink-0", (filter || sort) && "border-primary text-primary")} aria-label={tr("Filter and sort")} title={tr("Filter and sort")}>
              <ListFilter />
              <span className="hidden sm:inline">{filter ? FILTERS.find((f) => f.value === filter)!.label : sort ? tr("Most clicked") : tr("Filter")}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {FILTERS.map((f) => (
              <DropdownMenuItem key={f.value} className="py-2.5" onClick={() => setFilter(f.value)}>
                <Check className={filter === f.value ? "" : "invisible"} />{f.label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem className="py-2.5" onClick={() => setSort("")}><Check className={sort ? "invisible" : ""} />{tr("Newest first")}</DropdownMenuItem>
            <DropdownMenuItem className="py-2.5" onClick={() => setSort("clicks")}><Check className={sort ? "" : "invisible"} />{tr("Most clicked first")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        {editable.length > 0 && (
          <Button
            variant="outline"
            className="h-11 shrink-0"
            onClick={() => {
              setSelecting(!picking);
              setPicked(new Set());
            }}
          >
            {picking ? tr("Cancel") : tr("Select")}
          </Button>
        )}
      </div>

      {picking && editable.length > 0 && (
        <label className="flex w-fit cursor-pointer items-center gap-3 px-1 text-sm">
          <Checkbox
            checked={chosen.length === editable.length}
            indeterminate={chosen.length > 0 && chosen.length < editable.length}
            onCheckedChange={(on) => setPicked(new Set(on ? editable.map((l) => l.id) : []))}
            aria-label={tr("Select all shown")}
          />
          {tr("Select all shown")}
        </label>
      )}

      {activeTag && (
        <div className="flex items-center gap-2 text-sm">
          <span className="text-muted-foreground">{tr("Filtered by tag")}</span>
          <button
            type="button"
            onClick={() => setActiveTag(null)}
            className="inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-medium text-primary hover:bg-primary/20"
          >
            {activeTag} <X className="size-3" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-[68px] w-full" />
          ))}
        </div>
      ) : links.length === 0 ? (
        filter && !search ? (
          <p className="rounded-xl border border-dashed py-16 text-center text-sm text-muted-foreground">{tr("Nothing here.")}</p>
        ) : search ? (
          <p className="rounded-xl border border-dashed py-16 text-center text-sm text-muted-foreground">{tr("No links match “{0}”.", { 0: search })}</p>
        ) : (
          <EmptyState onCreate={canAdd ? () => navigate("/dashboard/links/new") : undefined} />
        )
      ) : (
        <ul className="space-y-3">
          {links.map((link) => (
            <li
              key={link.id}
              className="flex items-center gap-3 rounded-lg border bg-card p-4"
            >
              {picking && link.canEdit ? (
                <Checkbox
                  checked={picked.has(link.id)}
                  onCheckedChange={(on) => pick(link.id, on)}
                  aria-label={tr("Select /{0}", { 0: link.slug })}
                  // The tick is small, its touch area isn't.
                  className="relative mx-[9px] after:absolute after:-inset-3 after:content-['']"
                />
              ) : <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                {link.page ? <LayoutList className="size-4" /> : <Link2 className="size-4" />}
              </div>}

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <a
                    href={link.shortUrl}
                    target="_blank"
                    rel="noreferrer"
                    className={cn(
                      "truncate font-medium text-primary hover:underline",
                      !link.isActive && "text-muted-foreground line-through",
                    )}
                  >
                    /{link.slug}
                  </a>
                  {!link.isActive && <Badge variant="muted">{tr("Inactive")}</Badge>}
                  {link.health?.dead && (
                    <Badge
                      variant="destructive"
                      title={link.health.status ? tr("The destination answered HTTP {0}", { 0: link.health.status }) : tr("The destination didn’t answer")}
                    >{tr("Page not working")}</Badge>
                  )}
                </div>
                <div className="truncate text-sm text-muted-foreground">
                  {link.page
                    ? tr("{0} · {1} buttons", { 0: link.page.title, 1: link.page.items.filter((i) => !i.kind).length })
                    : link.destination}
                </div>
                {link.note && <div className="truncate text-xs text-muted-foreground" title={link.note}>{link.note}</div>}
                {link.tags.length > 0 && (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {link.tags.map((t) => (
                      <button
                        key={t}
                        type="button"
                        onClick={() => setActiveTag(t)}
                        className={cn(
                          "rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground",
                          activeTag === t && "bg-primary/10 text-primary",
                        )}
                      >
                        {t}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="hidden flex-col items-end text-xs text-muted-foreground sm:flex">
                <span className="font-semibold text-foreground">
                  {tr("{0} clicks", { 0: formatNumber(link.clickCount) })}</span>
                <span>{timeAgo(link.createdAt)}</span>
              </div>

              {/* Copy is the primary action — labelled and prominent so it's the
                  obvious, large tap target (≥44px). */}
              <CopyButton
                value={link.shortUrl}
                label={tr("Copy")}
                variant="secondary"
                // On a phone the icon alone, so the address stays readable.
                className="min-h-11 max-sm:size-11 max-sm:gap-0 max-sm:px-0 max-sm:text-[0px]"
              />

              {link.canEdit && <Hint label={tr("Edit")}>
                <Button
                  variant="ghost"
                  aria-label={tr("Edit link")}
                  // On a phone it moves into the menu, or the link's name has no room.
                  className="hidden min-h-11 sm:inline-flex"
                  onClick={() => navigate(editPath(link))}
                >
                  <Pencil /> <span className="hidden sm:inline">{tr("Edit")}</span>
                </Button>
              </Hint>}

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11"
                    aria-label={tr("Link actions")}
                    title={tr("More actions")}
                  >
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  {/* Activate/Deactivate lives in the menu (not an inline switch)
                      so it can't be toggled by an accidental tap. */}
{link.canEdit && <>
                  <DropdownMenuItem className="sm:hidden" onClick={() => navigate(editPath(link))}>
                    <Pencil />{" "}{tr("Edit")}</DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => toggleActive(link)}
                    className={link.isActive ? "text-amber-600 focus:text-amber-600" : undefined}
                  >
                    {link.isActive ? <PowerOff /> : <Power />}
                    {link.isActive ? tr("Deactivate link") : tr("Activate link")}
                  </DropdownMenuItem>
                  {!link.page && (
                    <DropdownMenuItem onClick={() => navigate(`/dashboard/links/new?from=${link.id}`)}>
                      <CopyPlus />{tr("Duplicate")}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem onClick={() => void setArchived(link, !link.archived)}>
                    {link.archived ? <ArchiveRestore /> : <Archive />}
                    {link.archived ? tr("Take out of the archive") : tr("Archive")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  </>}
                  <DropdownMenuItem asChild>
                    <RouterLink to={`/links/${link.id}`}>
                      <BarChart3 />{" "}{tr("Analytics")}</RouterLink>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <RouterLink to={`/links/${link.id}/qr`}>
                      <QrCode />{" "}{tr("QR code")}</RouterLink>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    <a href={link.shortUrl} target="_blank" rel="noreferrer">
                      <ExternalLink />{" "}{tr("Open link")}</a>
                  </DropdownMenuItem>
{link.canEdit && <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => remove(link)}
                  >
                    <Trash2 />{" "}{tr("Delete")}</DropdownMenuItem>
                  </>}
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
        </ul>
      )}

      {cursor && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={loadMore} disabled={loadingMore}>
            {loadingMore ? tr("Loading…") : tr("Load more")}
          </Button>
        </div>
      )}

      {chosen.length > 0 && (
        <BulkBar
          links={chosen}
          projects={projects}
          archivedView={filter === "archived"}
          onClear={() => {
            setPicked(new Set());
            setSelecting(false);
          }}
          onDone={() => {
            setSelecting(false);
            setNonce((n) => n + 1);
            void refreshProjects();
          }}
        />
      )}

      <BulkImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        projectId={selectedId}
        onImported={() => {
          setNonce((n) => n + 1);
          void refreshProjects();
        }}
      />

      <ProjectDialog
        open={projectDialog.open}
        onOpenChange={(o) => setProjectDialog((s) => ({ ...s, open: o }))}
        project={projectDialog.project}
        projects={projects}
        onSaved={(p) => {
          void refreshProjects();
          if (!projectDialog.project) setSelectedId(p.id);
        }}
        onDeleted={() => void refreshProjects()}
      />
    </div>
  );
}

function EmptyState({ onCreate }: { onCreate?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed py-16 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-primary/10 text-primary">
        <Link2 className="size-6" />
      </div>
      <h3 className="mt-4 font-semibold">{tr("No links yet")}</h3>
      {onCreate && (
        <>
          <p className="mt-1 max-w-xs text-sm text-muted-foreground">{tr("Create your first short link and start tracking clicks.")}</p>
          <Button className="mt-6" onClick={onCreate}>
            <Plus />{" "}{tr("New link")}</Button>
        </>
      )}
    </div>
  );
}
