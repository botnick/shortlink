import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { ArrowDown, ArrowUp, Loader2, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { compressImage } from "@/lib/image";
import { useConfig, useShortHost } from "@/lib/config";
import { useProjects } from "@/lib/useProjects";
import { isHttpUrl } from "@/lib/linkForm";
import { bioPageHtml } from "@shared/bioPage";
import { MAX_PAGE_ITEMS, type DomainListDTO, type LinkDTO, type LinkPage, type PageItem } from "@shared/types";
import { BackLink } from "@/components/BackLink";
import { ColorPicker } from "@/components/ColorPicker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { tr } from "@/i18n";

const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => (b % 36).toString(36)).join("");
const blank = (): PageItem => ({ id: newId(), label: "", url: "" });
/** People paste "instagram.com/me"; the server wants a full address. */
const fullUrl = (v: string) => {
  const s = v.trim();
  return !s || /^[a-z][a-z0-9+.-]*:/i.test(s) ? s : `https://${s}`;
};
const THEMES: { value: LinkPage["theme"]; label: string }[] = [
  { value: "auto", label: tr("Match phone") },
  { value: "light", label: tr("Light") },
  { value: "dark", label: tr("Dark") },
];
const selectClass =
  "h-11 w-full rounded-md border border-input bg-background px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm";

/** Create or edit a link page: one short address that opens a list of buttons. */
export function PageEditor() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { config } = useConfig();
  const shortHost = useShortHost();
  const { selected, selectedId } = useProjects();
  const [link, setLink] = useState<LinkDTO | null>(null);
  const [slug, setSlug] = useState("");
  const [domainId, setDomainId] = useState<string | null>(null);
  const [domains, setDomains] = useState<DomainListDTO["domains"]>([]);
  const [image, setImage] = useState("");
  const [page, setPage] = useState<LinkPage>(() => ({
    title: "",
    bio: "",
    theme: "auto",
    color: config.brandColor,
    items: [blank(), blank()],
  }));
  const [saving, setSaving] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const projectId = link?.projectId ?? selectedId;

  useEffect(() => {
    if (!id) return;
    let active = true;
    api
      .get<{ link: LinkDTO }>(`/links/${id}`)
      .then(({ link: l }) => {
        if (!active) return;
        if (!l.page) return navigate(`/dashboard/links/${id}/edit`, { replace: true });
        setLink(l);
        setSlug(l.slug);
        setDomainId(l.domainId);
        setImage(l.ogImage ?? "");
        setPage(l.page);
      })
      .catch(() => {
        toast.error(tr("Couldn't load that link"));
        navigate("/dashboard");
      });
    return () => {
      active = false;
    };
  }, [id, navigate]);

  useEffect(() => {
    if (!projectId) return;
    let active = true;
    api
      .get<DomainListDTO>(`/domains?projectId=${projectId}`)
      .then((r) => active && setDomains(r.domains.filter((d) => d.status === "verified" || d.status === "active")))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [projectId]);

  // A new page starts with its project's color and domain.
  const seeded = useRef(false);
  useEffect(() => {
    if (id || seeded.current || !selected) return;
    seeded.current = true;
    if (selected.color) setPage((p) => ({ ...p, color: selected.color! }));
    setDomainId(selected.defaultDomainId);
  }, [id, selected]);

  const set = (patch: Partial<LinkPage>) => setPage((p) => ({ ...p, ...patch }));
  const setItem = (i: number, patch: Partial<PageItem>) =>
    set({ items: page.items.map((x, n) => (n === i ? { ...x, ...patch } : x)) });
  function move(i: number, by: number) {
    const items = [...page.items];
    [items[i], items[i + by]] = [items[i + by], items[i]];
    set({ items });
  }
  function add() {
    set({ items: [...page.items, blank()] });
    requestAnimationFrame(() =>
      list.current?.querySelector<HTMLInputElement>("li:last-child input")?.focus(),
    );
  }

  const filled = page.items.filter((i) => i.label.trim() || i.url.trim());
  const itemOk = (i: PageItem) => i.label.trim() !== "" && isHttpUrl(fullUrl(i.url));
  const slugOk = slug.trim() === "" ? !id : /^[a-zA-Z0-9_-]{3,32}$/.test(slug.trim());
  const problem = !page.title.trim()
    ? tr("Give the page a name")
    : !slugOk
      ? tr("Back-half: 3–32 characters — letters, numbers, - or _")
      : filled.length === 0
        ? tr("Add at least one button")
        : filled.some((i) => !itemOk(i))
          ? tr("Every button needs a name and a full web address")
          : "";

  const html = useMemo(
    () =>
      bioPageHtml(
        {
          ...page,
          title: page.title || tr("Page name"),
          items: page.items.map((i) => ({ ...i, label: i.label || tr("Button name") })),
        },
        { url: "", image: image || null, appName: config.appName, href: () => "#" },
      ),
    [page, image, config.appName],
  );

  async function pickImage(file: File | undefined) {
    if (!file) return;
    if (file.type === "image/svg+xml") return void toast.error(tr("Use a PNG, JPEG or WebP picture"));
    try {
      setImage(await compressImage(file, 400, 0.88));
    } catch {
      toast.error(tr("Couldn't read that image"));
    }
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    if (problem) {
      setShowErrors(true);
      toast.error(problem);
      return;
    }
    setSaving(true);
    const body = {
      page: { ...page, items: filled.map((i) => ({ ...i, url: fullUrl(i.url) })) },
      domainId,
      ogImage: image || null,
      ...(slug.trim() ? { slug: slug.trim() } : {}),
    };
    try {
      const { link: saved } = link
        ? await api.patch<{ link: LinkDTO }>(`/links/${link.id}`, body)
        : await api.post<{ link: LinkDTO }>("/links", { ...body, projectId: selectedId ?? undefined });
      toast.success(link ? tr("Changes saved") : tr("Page created"));
      navigate(link ? "/dashboard" : `/links/${saved.id}`);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Something went wrong"));
    } finally {
      setSaving(false);
    }
  }

  if (id && !link) return <Skeleton className="h-96 w-full rounded-2xl" />;
  const host = domains.find((d) => d.id === domainId)?.hostname ?? ((link?.domainId === domainId && link?.domain) || shortHost);

  return (
    <form onSubmit={save}>
      <header className="mb-6">
        <BackLink to="/dashboard" />
        <h1 className="mt-3 text-xl font-semibold tracking-tight">{id ? tr("Edit link page") : tr("New link page")}</h1>
        <p className="text-sm text-muted-foreground">{tr("One short address that opens a page of buttons, for a bio or a printed QR.")}</p>
      </header>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-6">
          <section className="space-y-4 rounded-2xl border bg-card p-4 sm:p-5">
            <div className="flex items-center gap-4">
              {image ? (
                <img src={image} alt="" className="size-16 shrink-0 rounded-full border object-cover" />
              ) : (
                <div className="size-16 shrink-0 rounded-full border border-dashed" />
              )}
              <div className="flex flex-wrap items-center gap-2">
                <label className="flex min-h-11 cursor-pointer items-center rounded-lg border bg-background px-3 text-sm font-medium focus-within:ring-2 focus-within:ring-ring hover:bg-accent">
                  {image ? tr("Change picture") : tr("Add a picture")}
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => void pickImage(e.target.files?.[0])} />
                </label>
                {image && <Button type="button" variant="ghost" className="min-h-11" onClick={() => setImage("")}>{tr("Remove")}</Button>}
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="p-title">{tr("Page name")}</Label>
              <Input id="p-title" value={page.title} maxLength={80} aria-invalid={showErrors && !page.title.trim()} onChange={(e) => set({ title: e.target.value })} placeholder={tr("Your name or shop")} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="p-bio">{tr("About")}{" "}<span className="font-normal text-muted-foreground">{tr("(optional)")}</span></Label>
              <textarea id="p-bio" rows={2} maxLength={300} value={page.bio} onChange={(e) => set({ bio: e.target.value })} className="w-full rounded-lg border bg-transparent px-3 py-2 text-base shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm" />
            </div>
            <div className="space-y-2">
              <Label htmlFor="p-slug">{tr("Address")}</Label>
              <div className="flex flex-col gap-2 sm:flex-row">
                {domains.length > 0 ? (
                  <select aria-label={tr("Choose a domain")} value={domainId ?? ""} onChange={(e) => setDomainId(e.target.value || null)} className={`${selectClass} sm:w-auto`}>
                    <option value="">{shortHost}</option>
                    {domains.map((d) => <option key={d.id} value={d.id}>{d.hostname}</option>)}
                  </select>
                ) : (
                  <span className="flex min-h-9 items-center truncate text-sm text-muted-foreground">{host}/</span>
                )}
                <Input id="p-slug" value={slug} maxLength={32} autoCapitalize="none" spellCheck={false} aria-invalid={showErrors && !slugOk} onChange={(e) => setSlug(e.target.value)} placeholder={id ? "" : tr("Leave blank for a random one")} className="min-w-0 flex-1" />
              </div>
            </div>
          </section>

          <section className="rounded-2xl border bg-card p-4 sm:p-5">
            <h2 className="text-sm font-medium">{tr("Buttons")}</h2>
            <ul ref={list} className="mt-3 space-y-3">
              {page.items.map((item, i) => {
                const touched = Boolean(item.label.trim() || item.url.trim());
                return (
                  <li key={item.id} className="flex gap-2 rounded-xl border p-2.5">
                    <div className="min-w-0 flex-1 space-y-2">
                      <Input aria-label={tr("Name of button {0}", { 0: i + 1 })} value={item.label} maxLength={80} aria-invalid={showErrors && touched && !item.label.trim()} onChange={(e) => setItem(i, { label: e.target.value })} placeholder={tr("Button name")} />
                      <Input aria-label={tr("Address of button {0}", { 0: i + 1 })} type="text" inputMode="url" autoCapitalize="none" spellCheck={false} value={item.url} aria-invalid={showErrors && touched && !isHttpUrl(fullUrl(item.url))} onChange={(e) => setItem(i, { url: e.target.value })} onBlur={() => setItem(i, { url: fullUrl(item.url) })} placeholder="instagram.com/…" />
                    </div>
                    <div className="grid grid-cols-1 content-between sm:grid-cols-3 sm:content-center">
                      <Button type="button" variant="ghost" size="icon" disabled={i === 0} onClick={() => move(i, -1)} title={tr("Move up")} aria-label={tr("Move button {0} up", { 0: i + 1 })}><ArrowUp /></Button>
                      <Button type="button" variant="ghost" size="icon" disabled={i === page.items.length - 1} onClick={() => move(i, 1)} title={tr("Move down")} aria-label={tr("Move button {0} down", { 0: i + 1 })}><ArrowDown /></Button>
                      <Button type="button" variant="ghost" size="icon" disabled={page.items.length === 1} onClick={() => set({ items: page.items.filter((x) => x.id !== item.id) })} title={tr("Remove")} aria-label={tr("Remove button {0}", { 0: i + 1 })}><Trash2 /></Button>
                    </div>
                  </li>
                );
              })}
            </ul>
            {page.items.length < MAX_PAGE_ITEMS && (
              <Button type="button" variant="outline" className="mt-3 min-h-11 w-full" onClick={add}><Plus />{tr("Add button")}</Button>
            )}
          </section>

          <section className="flex flex-wrap items-end gap-x-8 gap-y-4 rounded-2xl border bg-card p-4 sm:p-5">
            <div className="space-y-2">
              <Label>{tr("Button color")}</Label>
              <ColorPicker value={page.color} onChange={(color) => set({ color })} />
            </div>
            <fieldset className="min-w-0">
              <legend className="mb-2 text-sm font-medium">{tr("Background")}</legend>
              <div className="flex gap-1 rounded-lg bg-muted p-1">
                {THEMES.map((t) => (
                  <label key={t.value} className="flex min-h-9 cursor-pointer items-center rounded-md px-3 text-sm font-medium text-muted-foreground has-[:checked]:bg-card has-[:checked]:text-foreground has-[:checked]:shadow-sm has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
                    <input type="radio" name="theme" className="sr-only" checked={page.theme === t.value} onChange={() => set({ theme: t.value })} />
                    {t.label}
                  </label>
                ))}
              </div>
            </fieldset>
          </section>

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" className="min-h-11" onClick={() => navigate("/dashboard")}>{tr("Cancel")}</Button>
            <Button type="submit" className="min-h-11" disabled={saving}>
              {saving && <Loader2 className="animate-spin" />}
              {id ? tr("Save changes") : tr("Create page")}
            </Button>
          </div>
        </div>

        <aside className="lg:sticky lg:top-20 lg:self-start">
          <p className="mb-2 text-sm font-medium">{tr("Preview")}</p>
          <iframe title={tr("Preview")} srcDoc={html} sandbox="" tabIndex={-1} className="h-[560px] w-full rounded-2xl border bg-background" />
        </aside>
      </div>
    </form>
  );
}
