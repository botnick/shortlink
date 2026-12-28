import { CalendarClock, Check, Globe, Link2, Megaphone, Monitor, Plus, Share2, Smartphone, Split, Trash2, Waypoints } from "lucide-react";
import { cn } from "@/lib/utils";
import { isHttpUrl, UTM_KEYS } from "@/lib/linkForm";
import type { PreviewMode } from "@shared/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AppleLogo, AndroidLogo } from "@/components/icons";
import { Collapsible } from "@/components/link-editor/Collapsible";
import { DestinationPreview } from "@/components/link-editor/DestinationPreview";
import { RulesEditor } from "@/components/link-editor/RulesEditor";
import { UtmTemplates } from "@/components/link-editor/UtmTemplates";
import { Switch } from "@/components/ui/switch";
import { tr, trx } from "@/i18n";
import type { LinkEditorForm } from "./useLinkEditorForm";

/** The progressive-disclosure advanced sections (UTM tracking, device routing,
 *  social preview) — collapsed behind a single "Add …" button on create. */
export function AdvancedSections({ form }: { form: LinkEditorForm }) {
  const {
    showAdvanced,
    setShowAdvanced,
    utmCount,
    destValid,
    utm,
    setUtmField,
    deepCount,
    iosUrl,
    setIosUrl,
    androidUrl,
    setAndroidUrl,
    desktopUrl,
    setDesktopUrl,
    geoRules,
    setGeoRules,
    destination,
    variants,
    setVariants,
    rules,
    setRules,
    forwardQuery,
    setForwardQuery,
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
    destMeta,
    destLoading,
    previewDomain,
    genDataUrl,
    shortHost,
    ogTitle,
    setOgTitle,
    ogDescription,
    setOgDescription,
    ogSource,
    setOgSource,
    canvasRef,
    ogImage,
    setOgImage,
    pickOgImage,
    config,
  } = form;

  const mainShare = 100 - variants.reduce((n, v) => n + (v.weight || 0), 0);
  const limitCount = [startsAt, expiresAt, maxClicks].filter(Boolean).length;
  const setVariant = (i: number, patch: Partial<(typeof variants)[number]>) =>
    setVariants(variants.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  const addVariant = () => {
    // An even split is what people expect from a new test.
    const share = Math.floor(100 / (variants.length + 2));
    const id = Math.random().toString(36).slice(2, 8).padEnd(6, "0");
    setVariants([...variants, { id, url: "", weight: share }].map((v) => ({ ...v, weight: share })));
  };

  return (
    <div className="order-last min-w-0 space-y-4 lg:order-none lg:col-start-1 lg:row-start-2">
      {showAdvanced ? (
        <>
          {/* Campaign tracking (UTM) */}
          <Collapsible
            icon={Megaphone}
            title={tr("Campaign tracking (UTM)")}
            summary={
              utmCount > 0
                ? tr("{0} parameter{1} set", { 0: utmCount, 1: utmCount > 1 ? "s" : "" })
                : tr("Tag traffic so your analytics tools attribute it")
            }
            defaultOpen={utmCount > 0 || forwardQuery}
          >
            {!destValid && (
              <p className="text-[11px] text-muted-foreground">{tr("Enter a valid URL above first.")}</p>
            )}
            <UtmTemplates utm={utm} disabled={!destValid} onApply={setAllUtm} />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {UTM_KEYS.map((k) => (
                <div key={k} className="space-y-1">
                  <Label htmlFor={`utm_${k}`} className="text-[11px] text-muted-foreground">{tr("utm_{0}", { 0: k })}
                  </Label>
                  <Input
                    id={`utm_${k}`}
                    disabled={!destValid}
                    placeholder={
                      k === "source"
                        ? tr("newsletter")
                        : k === "medium"
                          ? tr("email")
                          : k === "campaign"
                            ? "spring_sale"
                            : ""
                    }
                    value={utm[k]}
                    onChange={(e) => setUtmField(k, e.target.value)}
                    className="h-9"
                  />
                </div>
              ))}
            </div>
            <label className="flex cursor-pointer items-center justify-between gap-3 border-t pt-4">
              <span>
                <span className="block text-sm font-medium">{tr("Pass parameters along")}</span>
                <span className="block text-xs text-muted-foreground">{tr("Whatever is added after ? on the short link reaches the destination too. Yours are never replaced.")}</span>
              </span>
              <Switch checked={forwardQuery} onCheckedChange={setForwardQuery} />
            </label>
          </Collapsible>

          {/* Rules */}
          <Collapsible
            icon={Waypoints}
            title={tr("Smart rules")}
            summary={
              rules.length > 0
                ? tr("{0} rules, checked first", { 0: rules.length })
                : tr("Send people elsewhere by language, time or parameter")
            }
            defaultOpen={rules.length > 0}
          >
            <RulesEditor rules={rules} onChange={setRules} />
          </Collapsible>

          {/* Device targeting (deep links) */}
          <Collapsible
            icon={Smartphone}
            title={tr("Device targeting")}
            summary={
              deepCount > 0
                ? tr("{0} platform{1} routed", { 0: deepCount, 1: deepCount > 1 ? "s" : "" })
                : tr("Open apps on mobile, web on desktop")
            }
            defaultOpen={deepCount > 0}
          >
            {(
              [
                {
                  label: tr("iOS"),
                  sub: tr("iPhone & iPad"),
                  Icon: AppleLogo,
                  chip: "bg-foreground/5 text-foreground",
                  value: iosUrl,
                  set: setIosUrl,
                  ph: "https://apps.apple.com/app/…",
                },
                {
                  label: tr("Android"),
                  sub: tr("Phones & tablets"),
                  Icon: AndroidLogo,
                  chip: "bg-emerald-500/10 text-emerald-600",
                  value: androidUrl,
                  set: setAndroidUrl,
                  ph: "https://play.google.com/store/apps/…",
                },
                {
                  label: tr("Desktop"),
                  sub: tr("Windows · macOS · Linux"),
                  Icon: Monitor,
                  chip: "bg-sky-500/10 text-sky-600",
                  value: desktopUrl,
                  set: setDesktopUrl,
                  ph: "https://example.com/desktop",
                },
              ] as const
            ).map((p) => {
              const routed = Boolean(p.value.trim());
              return (
                <div
                  key={p.label}
                  className={cn(
                    "rounded-xl border bg-background p-3 transition-colors",
                    routed && "border-foreground/15 ring-1 ring-foreground/5",
                  )}
                >
                  <div className="mb-2 flex items-center gap-2.5">
                    <span className={cn("flex size-8 items-center justify-center rounded-lg", p.chip)}>
                      <p.Icon className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1 leading-tight">
                      <div className="text-sm font-medium">{p.label}</div>
                      <div className="text-[11px] text-muted-foreground">{p.sub}</div>
                    </div>
                    {routed ? (
                      <span className="flex shrink-0 items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-600">
                        <Check className="size-3" />{" "}{tr("Routed")}</span>
                    ) : (
                      <span className="shrink-0 text-[10px] text-muted-foreground">{tr("Uses default")}</span>
                    )}
                  </div>
                  <Input
                    type="url"
                    placeholder={p.ph}
                    value={p.value}
                    onChange={(e) => p.set(e.target.value)}
                    className="h-9"
                    aria-label={tr("{0} deep link URL", { 0: p.label })}
                    aria-invalid={Boolean(p.value.trim() && !isHttpUrl(p.value))}
                  />
                  {p.value.trim() && !isHttpUrl(p.value) && (
                    <p className="mt-1.5 text-[11px] text-red-600">{tr("Must be a valid http(s) URL.")}</p>
                  )}
                </div>
              );
            })}
            <div className="flex items-start gap-2 rounded-lg bg-muted/50 px-3 py-2 text-[11px] text-muted-foreground">
              <Link2 className="mt-0.5 size-3.5 shrink-0" />
              <span>{tr("Everyone else (and any platform left blank) goes to your destination above.")}</span>
            </div>
          </Collapsible>

          {/* Country routing */}
          <Collapsible
            icon={Globe}
            title={tr("Country routing")}
            summary={
              geoRules.length > 0
                ? tr("{0} countr{1} routed", { 0: geoRules.length, 1: geoRules.length > 1 ? "ies" : "y" })
                : tr("Send visitors to a different URL by country")
            }
            defaultOpen={geoRules.length > 0}
          >
            <div className="space-y-2">
              {geoRules.map((rule, i) => {
                const badUrl = Boolean(rule.url.trim() && !isHttpUrl(rule.url));
                return (
                  <div key={i} className="flex items-start gap-2">
                    <Input
                      value={rule.country}
                      onChange={(e) =>
                        setGeoRules(
                          geoRules.map((r, j) =>
                            j === i
                              ? { ...r, country: e.target.value.toUpperCase().slice(0, 2) }
                              : r,
                          ),
                        )
                      }
                      placeholder={tr("TH")}
                      maxLength={2}
                      className="h-9 w-16 uppercase"
                      aria-label={tr("Country code for rule {0}", { 0: i + 1 })}
                    />
                    <div className="min-w-0 flex-1">
                      <Input
                        type="url"
                        value={rule.url}
                        onChange={(e) =>
                          setGeoRules(
                            geoRules.map((r, j) => (j === i ? { ...r, url: e.target.value } : r)),
                          )
                        }
                        placeholder="https://example.com/th"
                        className="h-9"
                        aria-label={tr("Destination for rule {0}", { 0: i + 1 })}
                        aria-invalid={badUrl}
                      />
                      {badUrl && (
                        <p className="mt-1 text-[11px] text-red-600">{tr("Must be a valid http(s) URL.")}</p>
                      )}
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-9 shrink-0 text-muted-foreground"
                      onClick={() => setGeoRules(geoRules.filter((_, j) => j !== i))}
                      aria-label={tr("Remove rule {0}", { 0: i + 1 })}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                );
              })}
              {geoRules.length < 20 && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setGeoRules([...geoRules, { country: "", url: "" }])}
                >
                  <Plus className="size-4" />{" "}{tr("Add country")}</Button>
              )}
            </div>
            <div className="flex items-start gap-2 rounded-lg bg-muted/50 px-3 py-2 text-[11px] text-muted-foreground">
              <Globe className="mt-0.5 size-3.5 shrink-0" />
              <span>{tr("Use 2-letter country codes (ISO-3166, e.g. TH, US, JP). A matching country wins over device routing; everyone else uses the targets above.")}</span>
            </div>
          </Collapsible>

          {/* A/B split */}
          <Collapsible
            icon={Split}
            title={tr("A/B test")}
            summary={
              variants.length > 0
                ? tr("{0} destinations share the traffic", { 0: variants.length + 1 })
                : tr("Split visitors between destinations and compare")
            }
            defaultOpen={variants.length > 0}
          >
            {variants.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 truncate rounded-md border bg-muted/40 px-3 py-2 text-muted-foreground">
                    {destination || tr("Your destination")}
                  </span>
                  <span
                    className={cn(
                      "w-20 shrink-0 text-right tabular-nums",
                      mainShare < 0 ? "text-red-600" : "text-muted-foreground",
                    )}
                  >
                    {mainShare}%
                  </span>
                  <span className="size-9 shrink-0" />
                </div>
                {variants.map((v, i) => {
                  const badUrl = Boolean(v.url.trim() && !isHttpUrl(v.url));
                  return (
                    <div key={v.id}>
                      <div className="flex items-center gap-2">
                        <Input
                          type="url"
                          value={v.url}
                          onChange={(e) => setVariant(i, { url: e.target.value })}
                          placeholder="https://example.com/other-page"
                          className="h-9 min-w-0 flex-1"
                          aria-label={tr("A/B destination {0}", { 0: i + 2 })}
                          aria-invalid={badUrl}
                        />
                        <div className="relative w-20 shrink-0">
                          <Input
                            type="number"
                            min={1}
                            max={100}
                            value={v.weight || ""}
                            onChange={(e) => setVariant(i, { weight: Math.floor(Number(e.target.value)) })}
                            className="h-9 pr-7 text-right tabular-nums"
                            aria-label={tr("Share of visitors for destination {0}, percent", { 0: i + 2 })}
                          />
                          <span className="pointer-events-none absolute inset-y-0 right-2.5 flex items-center text-xs text-muted-foreground">
                            %
                          </span>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="size-9 shrink-0 text-muted-foreground"
                          onClick={() => setVariants(variants.filter((_, j) => j !== i))}
                          aria-label={tr("Remove destination {0}", { 0: i + 2 })}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      </div>
                      {badUrl && (
                        <p className="mt-1 text-[11px] text-red-600">{tr("Must be a valid http(s) URL.")}</p>
                      )}
                    </div>
                  );
                })}
                {mainShare < 0 && (
                  <p className="text-[11px] text-red-600">{tr("Shares add up to more than 100%.")}</p>
                )}
              </div>
            )}
            {variants.length < 4 && (
              <Button type="button" variant="outline" size="sm" onClick={addVariant}>
                <Plus className="size-4" />{" "}{tr("Add destination")}</Button>
            )}
            <p className="text-[11px] text-muted-foreground">{tr("The same visitor keeps getting the same page, without a cookie. Visitors matched by a country or device rule stay out of the test. Compare results on the link’s stats page.")}</p>
          </Collapsible>

          {/* Schedule and limits */}
          <Collapsible
            icon={CalendarClock}
            title={tr("Schedule and limits")}
            summary={
              limitCount > 0
                ? tr("Set: {0}", {
                    0: [startsAt && tr("opening time"), expiresAt && tr("expiry"), maxClicks && tr("click limit")]
                      .filter(Boolean)
                      .join(", "),
                  })
                : tr("Open later, expire, or stop after a number of clicks")
            }
            defaultOpen={limitCount > 0 || Boolean(fallbackUrl)}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="startsAt" className="text-xs">{tr("Opens")}</Label>
                <Input id="startsAt" type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className="h-9" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="expiresAt" className="text-xs">{tr("Expires")}</Label>
                <Input id="expiresAt" type="datetime-local" value={expiresAt} min={startsAt || undefined} onChange={(e) => setExpiresAt(e.target.value)} className="h-9" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="maxClicks" className="text-xs">{tr("Click limit")}</Label>
                <Input id="maxClicks" type="number" min={1} step={1} placeholder={tr("Unlimited")} value={maxClicks} onChange={(e) => setMaxClicks(e.target.value)} className="h-9" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="fallbackUrl" className="text-xs">{tr("When it ends, send visitors to")}</Label>
                <Input id="fallbackUrl" type="url" placeholder={tr("“Link expired” page")} value={fallbackUrl} onChange={(e) => setFallbackUrl(e.target.value)} className="h-9" aria-invalid={Boolean(fallbackUrl.trim() && !isHttpUrl(fallbackUrl))} />
              </div>
            </div>
            <p className="text-[11px] text-muted-foreground">{tr("Times use your device’s time zone. The limit counts every human click since the link was created.")}</p>
          </Collapsible>

          {/* Social preview */}
          <Collapsible
            icon={Share2}
            title={tr("Social preview")}
            summary={
              previewMode === "off"
                ? tr("No card — shares as a plain link")
                : previewMode === "destination"
                  ? tr("Pulled from the destination page")
                  : tr("Custom branded card")
            }
            defaultOpen={previewMode !== "off"}
          >
            <div className="flex gap-1 rounded-lg bg-muted p-1">
              {(
                [
                  ["off", tr("Off")],
                  ["destination", tr("From page")],
                  ["custom", tr("Custom")],
                ] as [PreviewMode, string][]
              ).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setPreviewMode(m)}
                  className={
                    previewMode === m
                      ? "flex-1 rounded-md bg-card px-2.5 py-1.5 text-xs font-medium shadow-sm"
                      : "flex-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground"
                  }
                >
                  {label}
                </button>
              ))}
            </div>

            {previewMode === "destination" && (
              <div className="space-y-2">
                <DestinationPreview
                  meta={destMeta}
                  loading={destLoading}
                  fallbackDomain={previewDomain}
                  fallbackImage={genDataUrl}
                />
                <p className="text-[11px] text-muted-foreground">
                  {destMeta && !destMeta.image ? (
                    <>{trx("No image on {0} — we use your branded card instead, shared under", { 0: <span className="font-medium">{previewDomain}</span> })}{" "}
                      <span className="font-medium">{shortHost}</span>.
                    </>
                  ) : (
                    <>{trx("Auto-pulled from {0} but shared under {1} — your brand stays on the card.", { 0: <span className="font-medium">{previewDomain}</span>, 1: <span className="font-medium">{shortHost}</span> })}</>
                  )}
                </p>
              </div>
            )}

            {previewMode === "custom" && (
              <div className="space-y-3">
                <Input
                  placeholder={tr("Preview title")}
                  value={ogTitle}
                  onChange={(e) => setOgTitle(e.target.value)}
                  maxLength={120}
                />
                <textarea
                  placeholder={tr("Preview description")}
                  value={ogDescription}
                  onChange={(e) => setOgDescription(e.target.value)}
                  rows={2}
                  maxLength={300}
                  className="w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <div className="flex gap-1 rounded-lg bg-muted p-1">
                  {(["generate", "upload"] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setOgSource(s)}
                      className={cn(
                        "flex-1 rounded-md px-2.5 py-1 text-xs font-medium capitalize",
                        ogSource === s ? "bg-card shadow-sm" : "text-muted-foreground",
                      )}
                    >
                      {s === "generate" ? tr("Generate image") : tr("Upload image")}
                    </button>
                  ))}
                </div>
                {ogSource === "generate" ? (
                  <canvas ref={canvasRef} className="aspect-[1.91/1] w-full rounded-lg border" />
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center gap-3">
                      <label className="cursor-pointer rounded-lg border bg-background px-3 py-1.5 text-sm font-medium hover:bg-accent">
                        {ogImage ? tr("Replace image") : tr("Upload image")}
                        <input
                          type="file"
                          accept="image/*"
                          className="sr-only"
                          onChange={(e) => void pickOgImage(e.target.files?.[0])}
                        />
                      </label>
                      {ogImage && (
                        <button
                          type="button"
                          onClick={() => setOgImage("")}
                          className="text-sm text-muted-foreground hover:text-foreground"
                        >{tr("Remove")}</button>
                      )}
                    </div>
                    {ogImage ? (
                      <img src={ogImage} alt="" className="aspect-[1.91/1] w-full rounded-lg border object-cover" />
                    ) : (
                      <div className="flex aspect-[1.91/1] w-full items-center justify-center rounded-lg border bg-muted text-xs text-muted-foreground">{tr("Recommended 1200×630")}</div>
                    )}
                  </div>
                )}
                <p className="text-[11px] text-muted-foreground">
                  {ogSource === "generate" ? (
                    <>{trx("Auto-built from {0} and badged with {1} — type above to override.", { 0: <span className="font-medium">{previewDomain}</span>, 1: config.ogLabel })}</>
                  ) : (
                    <>{trx("Badged with {0} and shared under", { 0: <span className="font-medium">{config.ogLabel}</span> })}{" "}
                      <span className="font-medium">{shortHost}</span>.
                    </>
                  )}
                </p>
              </div>
            )}
          </Collapsible>
        </>
      ) : (
        <button
          type="button"
          onClick={() => setShowAdvanced(true)}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed p-3.5 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
        >
          <Plus className="size-4" />{" "}{tr("Add UTM, routing, A/B test, schedule & social card")}</button>
      )}
    </div>
  );
}
