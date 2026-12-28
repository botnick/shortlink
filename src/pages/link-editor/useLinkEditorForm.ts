import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { compressUpload, ogToJpeg, ogToPng, renderOg, renderPhotoOg } from "@/lib/ogTemplates";
import { loadOgFont } from "@/lib/ogFonts";
import { useConfig, useShortHost } from "@/lib/config";
import { useProjects } from "@/lib/useProjects";
import {
  applyUtm,
  EMPTY_UTM,
  fromLocalInput,
  isHttpUrl,
  parseUtm,
  randomSlug,
  SLUG_OPTIONS,
  slugWords,
  suggestSource,
  toLocalInput,
  toSlug,
  type SlugKind,
  type Utm,
  type UtmKey,
} from "@/lib/linkForm";
import { cleanRules, rulesError } from "@/components/link-editor/RulesEditor";
import { tr } from "@/i18n";
import type {
  DomainDTO,
  DomainListDTO,
  GeoRule,
  LinkAliasDTO,
  LinkAliasListDTO,
  LinkDTO,
  LinkRule,
  LinkVariant,
  PreviewMode,
  UrlMetaDTO,
} from "@shared/types";

/** All of the link editor's state, effects, derived values and handlers. Pulled
 *  out of the (formerly 1500-line) component so the view is just JSX wiring.
 *  Kept as a hook rather than a reducer because the fields interdepend
 *  (destination ↔ UTM, slug ↔ domain availability) and this preserves the exact
 *  original behaviour. */
export function useLinkEditorForm() {
  const { id } = useParams();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const shortHost = useShortHost();
  const { config } = useConfig();
  // Links are created into the project already selected on the dashboard
  // (persisted in localStorage) — no need to pick it again here.
  const { selectedId, selected } = useProjects();

  const projectDomainApplied = useRef(false);
  const [loaded, setLoaded] = useState(!isEdit && !new URLSearchParams(window.location.search).get("from"));
  const [link, setLink] = useState<LinkDTO | null>(null);
  // Prefilled when another app shares a link into the installed app. Many apps
  // put the address inside the text instead of the url field.
  const [destination, setDestination] = useState(() => {
    if (isEdit) return "";
    const q = new URLSearchParams(window.location.search);
    const shared = [q.get("url"), q.get("text"), q.get("title")].join(" ");
    return /https?:\/\/[^\s<>"]+/i.exec(shared)?.[0] ?? "";
  });
  const [utm, setUtm] = useState<Utm>(EMPTY_UTM);
  const [alias, setAlias] = useState("");
  // The custom domain the back-half lives on (null = the default short host).
  const [domainId, setDomainId] = useState<string | null>(null);
  const [domains, setDomains] = useState<DomainDTO[]>([]);
  // Retired back-halves that still redirect here (edit history).
  const [aliases, setAliases] = useState<LinkAliasDTO[]>([]);
  const [isActive, setIsActive] = useState(true);
  const [tags, setTags] = useState<string[]>([]);
  const [tagInput, setTagInput] = useState("");
  const [iosUrl, setIosUrl] = useState("");
  const [androidUrl, setAndroidUrl] = useState("");
  const [desktopUrl, setDesktopUrl] = useState("");
  const [geoRules, setGeoRules] = useState<GeoRule[]>([]);
  const [variants, setVariants] = useState<LinkVariant[]>([]);
  const [rules, setRules] = useState<LinkRule[]>([]);
  const [forwardQuery, setForwardQuery] = useState(false);
  const [publicStats, setPublicStats] = useState(false);
  const [note, setNote] = useState("");
  // datetime-local values (the browser's own time zone); "" = not set.
  const [startsAt, setStartsAt] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [maxClicks, setMaxClicks] = useState("");
  const [fallbackUrl, setFallbackUrl] = useState("");
  const [previewMode, setPreviewMode] = useState<PreviewMode>("off");
  const [ogTitle, setOgTitle] = useState("");
  const [ogDescription, setOgDescription] = useState("");
  const [ogImage, setOgImage] = useState("");
  const [ogSource, setOgSource] = useState<"generate" | "upload">("generate");
  const [genDataUrl, setGenDataUrl] = useState(""); // live snapshot of the generated card
  const [submitting, setSubmitting] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  // Synchronous re-entry guard: the `submitting` state disables the button a
  // render late, so an Enter-key repeat or double-click could fire two saves.
  const submittingRef = useRef(false);
  const [showAdvanced, setShowAdvanced] = useState(isEdit); // create starts simple
  const [slugStrategy, setSlugStrategy] = useState(""); // last "Optimize" label used
  const [slugStatus, setSlugStatus] = useState<
    "idle" | "checking" | "available" | "taken" | "reserved"
  >("idle");
  const [passwordOn, setPasswordOn] = useState(false);
  const [password, setPassword] = useState("");
  const [destMeta, setDestMeta] = useState<UrlMetaDTO | null>(null);
  const [destLoading, setDestLoading] = useState(false);
  const [brandLogo, setBrandLogo] = useState<HTMLImageElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const ogAutoRef = useRef({ title: "", description: "" });
  const ogTemplate = config.ogTemplate;

  // "Duplicate" opens a new link filled in from an existing one.
  const copyOf = isEdit ? null : new URLSearchParams(window.location.search).get("from");
  useEffect(() => {
    const source = id ?? copyOf;
    if (!source) return;
    let active = true;
    api
      .get<{ link: LinkDTO }>(`/links/${source}`)
      .then(({ link: l }) => {
        if (!active) return;
        if (l.page) return navigate(`/dashboard/pages/${source}/edit`, { replace: true });
        if (isEdit) setLink(l);
        else setShowAdvanced(true);
        setDestination(l.destination);
        setUtm(parseUtm(l.destination));
        if (isEdit) {
          setAlias(l.slug);
          setIsActive(l.isActive);
          setPasswordOn(l.hasPassword);
        }
        projectDomainApplied.current = true;
        setDomainId(l.domainId);
        setRules(l.rules);
        setForwardQuery(l.forwardQuery);
        setPublicStats(l.publicStats);
        setNote(l.note ?? "");
        setTags(l.tags ?? []);
        setIosUrl(l.iosUrl ?? "");
        setAndroidUrl(l.androidUrl ?? "");
        setDesktopUrl(l.desktopUrl ?? "");
        setGeoRules(l.geoRules ?? []);
        setVariants(l.variants ?? []);
        setStartsAt(toLocalInput(l.startsAt));
        setExpiresAt(toLocalInput(l.expiresAt));
        setMaxClicks(l.maxClicks ? String(l.maxClicks) : "");
        setFallbackUrl(l.fallbackUrl ?? "");
        setPreviewMode(l.previewMode);
        setOgTitle(l.ogTitle ?? "");
        setOgDescription(l.ogDescription ?? "");
        // A stored picture belongs to its own link; a copy draws a new one.
        const picture = isEdit || l.ogImage?.startsWith("http") ? l.ogImage : null;
        setOgImage(picture ?? "");
        setOgSource(picture ? "upload" : "generate");
        setLoaded(true);
      })
      .catch(() => {
        toast.error(tr("Couldn't load that link"));
        navigate("/dashboard");
      });
    return () => {
      active = false;
    };
  }, [isEdit, id, copyOf, navigate]);

  // Domains the user can host a back-half on (ownership confirmed → usable).
  const projectId = link?.projectId ?? selectedId;
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    api
      .get<DomainListDTO>(`/domains?projectId=${projectId}`)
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
  }, [projectId]);

  // On create, start new links on the selected project's default domain.
  useEffect(() => {
    if (isEdit || projectDomainApplied.current || !selected) return;
    projectDomainApplied.current = true;
    if (selected.defaultDomainId) setDomainId(selected.defaultDomainId);
  }, [isEdit, selected]);

  // Retired back-halves (history). Refetched after a back-half change saves.
  function loadAliases() {
    if (!isEdit || !id) return;
    api
      .get<LinkAliasListDTO>(`/links/${id}/aliases`)
      .then((r) => setAliases(r.aliases))
      .catch(() => {});
  }
  useEffect(() => {
    if (!isEdit || !id) return;
    let active = true;
    api
      .get<LinkAliasListDTO>(`/links/${id}/aliases`)
      .then((r) => active && setAliases(r.aliases))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isEdit, id]);

  const destValid = isHttpUrl(destination);
  const previewDomain = (() => {
    try {
      return new URL(destination).hostname.replace(/^www\./, "");
    } catch {
      return shortHost;
    }
  })();
  // The host the short link lives on: the chosen custom domain, or the default.
  const selectedDomain = domains.find((d) => d.id === domainId) ?? null;
  const selectedHost = selectedDomain?.hostname ?? shortHost;
  const aliasOrSlug = alias.trim() || link?.slug || "";
  const shortUrlText = `${selectedHost}/${aliasOrSlug || "your-link"}`;
  const ogCardUrl = `${selectedHost}/${aliasOrSlug || "your-link"}`;

  const utmCount = Object.values(utm).filter((v) => v.trim()).length;
  const deepCount = [iosUrl, androidUrl, desktopUrl].filter((v) => v.trim()).length;
  // "Suggested" slugs need real words from the destination (its page title if we
  // pulled it, else its host + path); without them only the random options apply.
  const slugSource = suggestSource(destination, destMeta?.title || undefined);
  const hasSlugSource = slugWords(slugSource).length > 0;

  // Compact "Link preview" shown in the rail — mirrors how the link unfurls.
  const pvTitle =
    previewMode === "custom"
      ? ogTitle.trim() || destMeta?.title || ""
      : previewMode === "destination"
        ? destMeta?.title || ""
        : "";
  const pvDesc =
    previewMode === "custom"
      ? ogDescription.trim()
      : previewMode === "destination"
        ? destMeta?.description || ""
        : "";
  const pvImage =
    previewMode === "custom"
      ? ogSource === "upload"
        ? ogImage
        : genDataUrl
      : previewMode === "destination"
        ? destMeta?.image || genDataUrl // fall back to our branded card
        : "";

  function setAllUtm(next: Utm) {
    setUtm(next);
    setDestination(applyUtm(destination, next));
  }
  function setUtmField(key: UtmKey, value: string) {
    const next = { ...utm, [key]: value };
    setUtm(next);
    const applied = applyUtm(destination, next);
    if (applied !== destination) setDestination(applied);
  }
  function onDestinationChange(value: string) {
    setDestination(value);
    setUtm(parseUtm(value));
  }
  // Friendly: when the user pastes a bare domain, add https:// for them on blur.
  function normalizeDestination() {
    const v = destination.trim();
    if (v && !/^https?:\/\//i.test(v) && /^[\w-]+(\.[\w-]+)+/.test(v)) {
      onDestinationChange(`https://${v}`);
    }
  }
  // Random lengths follow the admin-configured default (config.slugLength).
  const shortLen = Math.min(32, Math.max(3, config.slugLength));
  const longLen = Math.min(32, shortLen + 2);
  function optimizeSlug(kind: SlugKind) {
    setSlugStrategy(SLUG_OPTIONS.find((o) => o.kind === kind)?.label ?? "");
    if (kind === "shortest") return setAlias(randomSlug(shortLen));
    if (kind === "random") return setAlias(randomSlug(longLen));
    const s = toSlug(slugSource, kind);
    setAlias(s.length >= 3 ? s : (s + randomSlug(4)).slice(0, 32));
  }

  // AI assistant: ask the server for slug + social-card suggestions from the
  // destination page. Applies the first slug + OG title/description; on any
  // fallback (disabled / capped / unavailable) it runs the offline optimizer so
  // the button always does something useful.
  async function aiAssist() {
    const dest = destination.trim();
    if (!dest) {
      toast.error(tr("Enter a destination first"));
      return;
    }
    setAiLoading(true);
    try {
      const r = await api.post<{
        slugs: string[];
        ogTitle: string | null;
        ogDescription: string | null;
        source: "ai" | "fallback";
        reason?: string;
      }>("/links/assist", { destination: dest });
      let applied = false;
      if (r.source === "ai" && r.slugs?.[0]) {
        setAlias(r.slugs[0]);
        setSlugStrategy("AI");
        applied = true;
      }
      if (r.ogTitle) {
        setPreviewMode((m) => (m === "off" ? "custom" : m));
        setOgTitle(r.ogTitle);
        applied = true;
      }
      if (r.ogDescription) {
        setOgDescription(r.ogDescription);
        applied = true;
      }
      if (r.source === "ai" && applied) {
        toast.success(tr("AI suggestions applied"));
      } else {
        optimizeSlug("dash");
        toast.message(
          r.reason ? tr("AI unavailable ({0}) — used the optimizer", { 0: r.reason }) : tr("AI unavailable — used the optimizer"),
        );
      }
    } catch {
      optimizeSlug("dash");
      toast.message(tr("AI unavailable — used the offline optimizer"));
    } finally {
      setAiLoading(false);
    }
  }

  // --- Social card rendering (same pipeline as before) ----------------------
  useEffect(() => {
    // Render our branded card for Custom→Generate (to the visible canvas) and,
    // as a fallback, for From-page (offscreen) — used when the destination has
    // no image of its own. Either way the snapshot lands in genDataUrl.
    const wantCard =
      (previewMode === "custom" && ogSource === "generate") || previewMode === "destination";
    if (!wantCard) return;
    let cancelled = false;
    void loadOgFont(config.ogFont).then((family) => {
      if (cancelled) return;
      const visible = previewMode === "custom" && ogSource === "generate";
      const canvas = visible ? canvasRef.current : document.createElement("canvas");
      if (!canvas) return;
      renderOg(canvas, {
        template: ogTemplate,
        font: family,
        title: ogTitle.trim() || destMeta?.title?.trim() || config.ogTitle,
        description: ogDescription.trim() || destMeta?.description?.trim() || config.ogTagline,
        appName: config.ogLabel,
        brandColor: config.ogAccent,
        url: ogCardUrl,
        logo: brandLogo,
      });
      setGenDataUrl(canvas.toDataURL("image/png"));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewMode, ogSource, ogTemplate, config.ogFont, config.ogLabel, config.ogTitle, config.ogTagline, config.ogAccent, ogTitle, ogDescription, ogCardUrl, destMeta, brandLogo]);

  useEffect(() => {
    const wantMeta =
      previewMode === "destination" || (previewMode === "custom" && ogSource === "generate");
    if (!wantMeta || !isHttpUrl(destination)) {
      setDestMeta(null);
      return;
    }
    let active = true;
    setDestLoading(true);
    const t = setTimeout(async () => {
      try {
        const { meta } = await api.get<{ meta: UrlMetaDTO }>(
          `/links/meta?url=${encodeURIComponent(destination.trim())}`,
        );
        if (!active) return;
        setDestMeta(meta);
        if (previewMode === "custom" && ogSource === "generate") {
          setOgTitle((cur) => {
            if (cur.trim() && cur !== ogAutoRef.current.title) return cur;
            const next = (meta.title ?? "").trim().slice(0, 120);
            ogAutoRef.current.title = next;
            return next;
          });
          setOgDescription((cur) => {
            if (cur.trim() && cur !== ogAutoRef.current.description) return cur;
            const next = (meta.description ?? "").trim().slice(0, 300);
            ogAutoRef.current.description = next;
            return next;
          });
        }
      } catch {
        if (active) setDestMeta(null);
      } finally {
        if (active) setDestLoading(false);
      }
    }, 600);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [previewMode, ogSource, destination]);

  useEffect(() => {
    const src = config.logoUrl?.trim();
    if (!src) {
      setBrandLogo(null);
      return;
    }
    let active = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => active && setBrandLogo(img);
    img.onerror = () => active && setBrandLogo(null);
    img.src = src;
    return () => {
      active = false;
    };
  }, [config.logoUrl]);

  // Live back-half availability, scoped to the chosen domain. The link's own
  // current (slug, domain) is always available to itself, so skip that case.
  useEffect(() => {
    const s = alias.trim();
    if (isEdit && link && s === link.slug && domainId === link.domainId) {
      setSlugStatus("idle");
      return;
    }
    if (!s || !/^[a-zA-Z0-9_-]{3,32}$/.test(s)) {
      setSlugStatus("idle");
      return;
    }
    let active = true;
    setSlugStatus("checking");
    const t = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ slug: s });
        if (domainId) params.set("domainId", domainId);
        if (projectId) params.set("projectId", projectId);
        const r = await api.get<{ available: boolean; reason?: string }>(
          `/links/slug-check?${params}`,
        );
        if (!active) return;
        setSlugStatus(r.available ? "available" : r.reason === "reserved" ? "reserved" : "taken");
      } catch {
        if (active) setSlugStatus("idle");
      }
    }, 400);
    return () => {
      active = false;
      clearTimeout(t);
    };
  }, [alias, domainId, isEdit, link]);

  function previewPayload() {
    let image: string | null = null;
    let pTitle = previewMode === "custom" ? ogTitle.trim() || null : null;
    let pDesc = previewMode === "custom" ? ogDescription.trim() || null : null;
    if (previewMode === "custom") {
      if (ogSource === "generate" && canvasRef.current) {
        image = ogToPng(canvasRef.current);
        pTitle = pTitle || destMeta?.title?.trim() || null;
        pDesc = pDesc || destMeta?.description?.trim() || null;
      } else {
        image = ogImage.trim() || null;
      }
    } else if (previewMode === "destination") {
      // From-page: if the destination has its own image the worker pulls it live
      // (null here); if it has none, store our branded card as the fallback so
      // the shared card still looks designed, not bare.
      image = destMeta?.image ? null : genDataUrl || null;
    }
    return { previewMode, ogTitle: pTitle, ogDescription: pDesc, ogImage: image };
  }

  async function brandUpload(rawDataUrl: string): Promise<string> {
    const [photo, family] = await Promise.all([
      new Promise<HTMLImageElement>((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = reject;
        img.src = rawDataUrl;
      }),
      loadOgFont(config.ogFont),
    ]);
    const c = document.createElement("canvas");
    renderPhotoOg(c, {
      photo,
      font: family,
      appName: config.ogLabel,
      brandColor: config.ogAccent,
      logo: brandLogo,
    });
    return ogToJpeg(c);
  }
  async function pickOgImage(file: File | undefined) {
    if (!file) return;
    if (file.size > 10_000_000) {
      toast.error(tr("Image is too large (max ~10MB)"));
      return;
    }
    try {
      setOgImage(await brandUpload(await compressUpload(file)));
    } catch {
      toast.error(tr("Couldn't read that image"));
    }
  }

  function deepLinks() {
    return {
      iosUrl: iosUrl.trim() || null,
      androidUrl: androidUrl.trim() || null,
      desktopUrl: desktopUrl.trim() || null,
      geoRules: geoRules
        .map((r) => ({ country: r.country.trim().toUpperCase(), url: r.url.trim() }))
        .filter((r) => r.country && r.url),
    };
  }
  function limits() {
    return {
      rules: cleanRules(rules),
      forwardQuery,
      publicStats,
      note: note.trim() || null,
      variants: variants.map((v) => ({ ...v, url: v.url.trim() })).filter((v) => v.url),
      startsAt: fromLocalInput(startsAt, link?.startsAt),
      expiresAt: fromLocalInput(expiresAt, link?.expiresAt),
      maxClicks: maxClicks.trim() ? Number(maxClicks) : null,
      fallbackUrl: fallbackUrl.trim() || null,
    };
  }
  /** What's wrong with the schedule, limit or split, or null when it can be saved. */
  function limitsError(): string | null {
    const l = limits();
    const rule = rulesError(l.rules);
    if (rule) return rule;
    if (l.variants.some((v) => !isHttpUrl(v.url))) return tr("Every A/B destination must be a valid http(s) URL");
    if (l.variants.some((v) => !Number.isInteger(v.weight) || v.weight < 1)) return tr("Each A/B share must be a whole number, at least 1%");
    if (l.variants.reduce((n, v) => n + v.weight, 0) > 100) return tr("A/B shares add up to more than 100%");
    if (l.startsAt && l.expiresAt && l.startsAt >= l.expiresAt) return tr("The link has to open before it expires");
    if (l.maxClicks !== null && !(Number.isInteger(l.maxClicks) && l.maxClicks > 0)) return tr("Click limit must be a whole number above 0");
    if (l.fallbackUrl && !isHttpUrl(l.fallbackUrl)) return tr("The fallback page must be a valid http(s) URL");
    return null;
  }
  function passwordField() {
    // On: set the typed password, else (edit) keep the existing one. Off: clear
    // an existing password, else there's nothing to send.
    if (passwordOn) return password.trim() ? { password } : {};
    return link?.hasPassword ? { password: null } : {};
  }

  /** Create accepts no nulls for expiry, so only send what was filled in. */
  function newLinkLimits() {
    return Object.fromEntries(Object.entries(limits()).filter(([, v]) => v !== null));
  }

  function addTag(raw: string) {
    const t = raw.trim().slice(0, 40);
    if (!t) return;
    setTags((prev) => (prev.includes(t) || prev.length >= 20 ? prev : [...prev, t]));
    setTagInput("");
  }
  function commitPendingTag() {
    if (tagInput.trim()) addTag(tagInput);
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (submittingRef.current) return; // a save is already in flight
    if (!destValid) {
      toast.error(tr("Enter a valid http(s) destination URL"));
      return;
    }
    for (const [label, v] of [
      ["iOS", iosUrl],
      ["Android", androidUrl],
      ["Desktop", desktopUrl],
    ] as const) {
      if (v.trim() && !isHttpUrl(v)) {
        toast.error(tr("{0} deep link must be a valid http(s) URL", { 0: label }));
        return;
      }
    }
    const problem = limitsError();
    if (problem) {
      toast.error(problem);
      return;
    }
    if (passwordOn && !password.trim() && !(isEdit && link?.hasPassword)) {
      toast.error(tr("Enter a password, or turn off password protection"));
      return;
    }
    const aliasTrim = alias.trim();
    if (isEdit && !aliasTrim) {
      toast.error(tr("The back-half can’t be empty"));
      return;
    }
    if (aliasTrim && !/^[a-zA-Z0-9_-]{3,32}$/.test(aliasTrim)) {
      toast.error(tr("Back-half: 3–32 characters — letters, numbers, - or _"));
      return;
    }
    if (slugStatus === "taken" || slugStatus === "reserved") {
      toast.error(tr("That back-half isn’t available — try another"));
      return;
    }
    // Don't save against an unresolved availability check.
    if (slugStatus === "checking") {
      toast.error(tr("Hold on — still checking that back-half"));
      return;
    }
    // Fold a typed-but-not-committed tag into the set being saved.
    const effectiveTags = tagInput.trim()
      ? Array.from(new Set([...tags, tagInput.trim().slice(0, 40)])).slice(0, 20)
      : tags;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      if (isEdit && link) {
        // Diff against what's saved and PATCH only the fields that changed —
        // no point re-sending an unchanged destination or a heavy social image.
        const candidate: Record<string, unknown> = {
          destination,
          slug: aliasTrim,
          domainId,
          isActive,
          ...deepLinks(),
          ...limits(),
          ...previewPayload(),
        };
        const patch: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(candidate)) {
          const saved = (link as unknown as Record<string, unknown>)[k] ?? null;
          // Routing rules and variants are arrays: compare what's in them.
          if (JSON.stringify(v) !== JSON.stringify(saved)) patch[k] = v;
        }
        // Tags are an array — compare by value, not reference.
        if (JSON.stringify(effectiveTags) !== JSON.stringify(link.tags ?? []))
          patch.tags = effectiveTags;
        Object.assign(patch, passwordField()); // already only set when changed
        if (Object.keys(patch).length === 0) {
          toast.success(tr("No changes to save"));
          return;
        }
        const { link: updated } = await api.patch<{ link: LinkDTO }>(
          `/links/${link.id}`,
          patch,
        );
        // Stay on the page; refresh the baseline so the next save diffs cleanly.
        setLink(updated);
        setIsActive(updated.isActive);
        loadAliases(); // a back-half change may have added to the history
        toast.success(tr("Changes saved"));
      } else {
        const { link: created } = await api.post<{ link: LinkDTO }>("/links", {
          destination,
          slug: aliasTrim || undefined,
          domainId: domainId ?? undefined,
          projectId: selectedId ?? undefined,
          tags: effectiveTags,
          ...deepLinks(),
          ...newLinkLimits(),
          ...passwordField(),
          ...previewPayload(),
        });
        toast.success(tr("Short link created"));
        // Drop into the new link's editor (QR, stats, more edits) instead of
        // bouncing back to the dashboard.
        navigate(`/dashboard/links/${created.id}/edit`);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Something went wrong"));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return {
    // routing / context
    isEdit,
    navigate,
    shortHost,
    config,
    selected,
    // primitives + setters
    loaded,
    link,
    destination,
    utm,
    alias,
    setAlias,
    domainId,
    setDomainId,
    domains,
    aliases,
    isActive,
    setIsActive,
    tags,
    setTags,
    tagInput,
    setTagInput,
    iosUrl,
    setIosUrl,
    androidUrl,
    setAndroidUrl,
    desktopUrl,
    setDesktopUrl,
    geoRules,
    setGeoRules,
    variants,
    setVariants,
    rules,
    setRules,
    forwardQuery,
    setForwardQuery,
    publicStats,
    setPublicStats,
    note,
    setNote,
    setAllUtm,
    startsAt,
    setStartsAt,
    expiresAt,
    setExpiresAt,
    maxClicks,
    setMaxClicks,
    fallbackUrl,
    setFallbackUrl,
    previewMode,
    setPreviewMode,
    ogTitle,
    setOgTitle,
    ogDescription,
    setOgDescription,
    ogImage,
    setOgImage,
    ogSource,
    setOgSource,
    submitting,
    showAdvanced,
    setShowAdvanced,
    slugStrategy,
    setSlugStrategy,
    slugStatus,
    passwordOn,
    setPasswordOn,
    password,
    setPassword,
    destMeta,
    destLoading,
    canvasRef,
    // derived
    destValid,
    previewDomain,
    selectedHost,
    aliasOrSlug,
    shortUrlText,
    utmCount,
    deepCount,
    hasSlugSource,
    genDataUrl,
    pvTitle,
    pvDesc,
    pvImage,
    shortLen,
    longLen,
    // handlers
    setUtmField,
    onDestinationChange,
    normalizeDestination,
    optimizeSlug,
    aiAssist,
    aiLoading,
    pickOgImage,
    addTag,
    commitPendingTag,
    handleSubmit,
  };
}

export type LinkEditorForm = ReturnType<typeof useLinkEditorForm>;
