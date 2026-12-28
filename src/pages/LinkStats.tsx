import { useEffect, useState, type ReactNode } from "react";
import { Link as RouterLink, useParams } from "react-router-dom";
import {
  Area,
  AreaChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  Download,
  ExternalLink,
  FileJson,
  MousePointerClick,
  QrCode,
  Share2,
  Sheet,
  Users,
} from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { api, ApiError } from "@/lib/api";
import { formatDate, formatNumber, timeAgo } from "@/lib/format";
import type { ActivityDTO, ActivityItemDTO, LinkDTO, LinkPage, NameCount, StatsDTO } from "@shared/types";
import { CONTACT_ITEM, MAIN_VARIANT } from "@shared/types";
import { Button } from "@/components/ui/button";
import { BackLink } from "@/components/BackLink";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { tr } from "@/i18n";
import { CopyButton } from "@/components/CopyButton";
import { ClickHeatmap } from "@/components/ClickHeatmap";
import { LinkHistory } from "@/components/LinkHistory";
import { useConfirm } from "@/components/ConfirmProvider";

const BRAND = "var(--color-primary)";
type Range = "24h" | "7d" | "30d" | "90d" | "all";
type Tab = "overview" | "location" | "sources" | "share";
const RANGES: { value: Range; label: string }[] = [
  { value: "24h", label: tr("24h") },
  { value: "7d", label: tr("7d") },
  { value: "30d", label: tr("30d") },
  { value: "90d", label: tr("90d") },
  { value: "all", label: tr("All") },
];
const TABS: { value: Tab; label: string }[] = [
  { value: "overview", label: tr("Overview") },
  { value: "location", label: tr("Location") },
  { value: "sources", label: tr("Sources") },
  { value: "share", label: tr("Share") },
];

function Flag({ code }: { code: string }) {
  if (!/^[A-Za-z]{2}$/.test(code)) {
    return <span className="inline-block h-[15px] w-5 rounded-[2px] bg-muted" />;
  }
  const cc = code.toLowerCase();
  return (
    <img
      src={`https://flagcdn.com/20x15/${cc}.png`}
      srcSet={`https://flagcdn.com/40x30/${cc}.png 2x`}
      width={20}
      height={15}
      alt={code}
      loading="lazy"
      className="rounded-[2px]"
    />
  );
}

export function LinkStats() {
  const { id } = useParams<{ id: string }>();
  const [link, setLink] = useState<LinkDTO | null>(null);
  const [stats, setStats] = useState<StatsDTO | null>(null);
  const [range, setRange] = useState<Range>("7d");
  const [tab, setTab] = useState<Tab>("overview");
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [activity, setActivity] = useState<ActivityItemDTO[] | null>(null);

  useEffect(() => {
    let active = true;
    setNotFound(false);
    api
      .get<{ link: LinkDTO }>(`/links/${id}`)
      .then((r) => active && setLink(r.link))
      .catch(() => active && setNotFound(true));
    // Drop a stale response if `id` changed before it resolved.
    return () => {
      active = false;
    };
  }, [id]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .get<StatsDTO>(`/links/${id}/stats?range=${range}`)
      .then((s) => active && setStats(s))
      .catch(() => active && toast.error(tr("Couldn't load analytics")))
      .finally(() => {
        if (active) setLoading(false);
      });
    // Guard against out-of-order resolution on fast id/range switches.
    return () => {
      active = false;
    };
  }, [id, range]);

  // Live activity feed: poll every 30s while the Overview tab is visible.
  // (Kept off background tabs and at a 30s cadence so an open dashboard doesn't
  // quietly burn the Worker request budget — see the redirect-scale notes.)
  useEffect(() => {
    if (tab !== "overview") return;
    let active = true;
    const load = () => {
      if (document.hidden) return;
      api
        .get<ActivityDTO>(`/links/${id}/activity`)
        .then((r) => active && setActivity(r.items))
        .catch(() => {});
    };
    load();
    const t = setInterval(load, 30_000);
    return () => {
      active = false;
      clearInterval(t);
    };
  }, [id, tab]);

  // Summary export is built client-side from the stats already in memory — no
  // extra request. (Raw clicks go through the capped CSV endpoint instead.)
  function downloadSummary() {
    if (!stats || !link) return;
    const blob = new Blob([JSON.stringify(stats, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `stats-${link.slug}-${range}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  if (notFound) {
    return (
      <div className="py-16 text-center">
        <p className="text-muted-foreground">{tr("Link not found.")}</p>
        <Button asChild variant="outline" className="mt-4">
          <RouterLink to="/dashboard">{tr("Back to dashboard")}</RouterLink>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <BackLink to="/dashboard" />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="display truncate text-2xl sm:text-3xl">
            {link ? `/${link.slug}` : tr("Analytics")}
          </h1>
          {link && (
            <a
              href={link.page ? link.shortUrl : link.destination}
              target="_blank"
              rel="noreferrer"
              className="truncate text-sm text-muted-foreground hover:text-foreground"
            >
              {link.page ? link.page.title : link.destination}
            </a>
          )}
        </div>
        {link && (
          <div className="flex items-center gap-2">
            <CopyButton value={link.shortUrl} label={tr("Copy")} variant="outline" className="min-h-11" />
            <Button asChild variant="outline" size="icon" className="size-11">
              <a
                href={link.shortUrl}
                target="_blank"
                rel="noreferrer"
                aria-label={tr("Open link")}
                title={tr("Open link")}
              >
                <ExternalLink />
              </a>
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" className="min-h-11" title={tr("Export")}>
                  <Download /> <span className="hidden sm:inline">{tr("Export")}</span>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem asChild>
                  <a href={`/api/links/${id}/clicks.csv?range=${range}`} download>
                    <Sheet />{" "}{tr("Clicks (CSV)")}</a>
                </DropdownMenuItem>
                <DropdownMenuItem onClick={downloadSummary}>
                  <FileJson />{" "}{tr("Summary (JSON)")}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )}
      </div>

      {/* tabs */}
      <div className="flex gap-1 overflow-x-auto rounded-lg border bg-card p-1">
        {TABS.map((t) => (
          <button
            key={t.value}
            type="button"
            onClick={() => setTab(t.value)}
            className={
              tab === t.value
                ? "flex min-h-11 flex-1 items-center justify-center whitespace-nowrap rounded-md bg-muted px-3 py-2.5 text-sm font-medium text-foreground"
                : "flex min-h-11 flex-1 items-center justify-center whitespace-nowrap rounded-md px-3 py-2.5 text-sm font-medium text-muted-foreground hover:text-foreground"
            }
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* range (hidden on Share) */}
      {tab !== "share" && (
        <div className="flex flex-wrap gap-1.5">
          {RANGES.map((r) => (
            <Button
              key={r.value}
              variant={range === r.value ? "default" : "outline"}
              onClick={() => setRange(r.value)}
              className="min-h-11 min-w-12"
            >
              {r.label}
            </Button>
          ))}
        </div>
      )}

      {tab === "overview" && (
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard
              icon={<MousePointerClick className="size-4" />}
              label={tr("Total clicks")}
              value={stats?.totalClicks}
              loading={loading}
              previous={stats?.previousClicks}
            />
            <StatCard
              icon={<Users className="size-4" />}
              label={tr("Unique visitors")}
              value={stats?.uniqueVisitors}
              loading={loading}
              unavailable={stats?.uniquesTracked === false}
            />
            <StatCard
              icon={<QrCode className="size-4" />}
              label={tr("QR scans")}
              value={stats?.qrScans}
              loading={loading}
            />
          </div>

          {stats && link?.page && <ButtonTaps stats={stats} page={link.page} />}
          {stats && link && <SplitResults stats={stats} link={link} onEnded={setLink} />}
          {stats && <ClickCount stats={stats} />}

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{tr("Clicks over time")}</CardTitle>
            </CardHeader>
            <CardContent>
              {loading ? (
                <Skeleton className="h-64 w-full" />
              ) : stats && stats.timeseries.length > 0 ? (
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={stats.timeseries} margin={{ left: 0, right: 8, top: 8 }}>
                      <defs>
                        <linearGradient id="clicksFill" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={BRAND} stopOpacity={0.3} />
                          <stop offset="100%" stopColor={BRAND} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
                      <XAxis dataKey="day" tickFormatter={(d: string) => (stats.granularity === "hour" ? d.slice(11, 16) : d.slice(5, 10))} tick={{ fill: "var(--muted-foreground)", fontSize: 12 }} tickLine={false} axisLine={false} />
                      <YAxis allowDecimals={false} width={36} tick={{ fill: "var(--muted-foreground)", fontSize: 12 }} tickLine={false} axisLine={false} />
                      <Tooltip cursor={{ stroke: "var(--border)" }} contentStyle={tooltipStyle} labelFormatter={(d) => (stats.granularity === "hour" ? String(d).replace("T", " ") : String(d))} />
                      <Area type="monotone" dataKey="count" name={tr("Clicks")} stroke={BRAND} strokeWidth={2} fill="url(#clicksFill)" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <Empty />
              )}
            </CardContent>
          </Card>

          {stats && !loading && <ClickHeatmap stats={stats} />}

          {stats?.uniquesTracked === false ? (
            <Card>
              <CardContent className="py-8 text-center text-sm text-muted-foreground">{tr("Live activity isn’t available in rollup logging mode — clicks are aggregated hourly. Totals and breakdowns above stay accurate.")}</CardContent>
            </Card>
          ) : (
            <RecentActivity items={activity} />
          )}
          {id && <LinkHistory linkId={id} />}
        </div>
      )}

      {tab === "location" && (
        <CountryList items={stats?.countries} loading={loading} />
      )}

      {tab === "sources" && (
        <div className="space-y-4">
          {stats && <SourceSplit stats={stats} />}
          <div className="grid gap-4 sm:grid-cols-2">
            <BarList title={tr("Referrers")} items={stats?.referrers} loading={loading} />
            <BarList title={tr("Devices")} items={stats?.devices} loading={loading} />
            <BarList title={tr("Browsers")} items={stats?.browsers} loading={loading} />
            <BarList title={tr("Operating systems")} items={stats?.os} loading={loading} />
          </div>
        </div>
      )}

      {tab === "share" && link && <Share link={link} />}
    </div>
  );
}

const tooltipStyle = {
  background: "var(--popover)",
  border: "1px solid var(--border)",
  borderRadius: 8,
  color: "var(--popover-foreground)",
  fontSize: 12,
} as const;

function Empty() {
  return (
    <p className="py-12 text-center text-sm text-muted-foreground">{tr("No data in this period yet.")}</p>
  );
}

function StatCard({
  icon,
  label,
  value,
  loading,
  unavailable,
  previous,
}: {
  icon: ReactNode;
  label: string;
  value: number | undefined;
  loading: boolean;
  /** Metric isn't tracked in the current mode (e.g. uniques under rollup) → "—". */
  unavailable?: boolean;
  /** The same number for the period before; null when there is none. */
  previous?: number | null;
}) {
  return (
    <Card>
      <CardContent className="flex items-center gap-4 p-6">
        <div className="flex size-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
          {icon}
        </div>
        <div>
          <div className="text-sm text-muted-foreground">{label}</div>
          {unavailable ? (
            <div
              className="mt-1 text-2xl font-bold text-muted-foreground"
              title={tr("Not tracked in rollup logging mode")}
            >
              —
            </div>
          ) : loading || value === undefined ? (
            <Skeleton className="mt-1 h-7 w-16" />
          ) : (
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-2xl font-bold tabular-nums">{formatNumber(value)}</span>
              {previous ? (
                <span
                  className={value >= previous ? "text-xs font-medium text-emerald-600" : "text-xs font-medium text-amber-600"}
                  title={tr("{0} in the period before", { 0: formatNumber(previous) })}
                >
                  {value >= previous ? "+" : "−"}{Math.abs(Math.round(((value - previous) / previous) * 100))}%
                </span>
              ) : null}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function ClickCount({ stats }: { stats: StatsDTO }) {
  const rows = [
    { label: tr("Last 24 hours"), value: stats.windows.last24h, rate: tr("{0}/hr", { 0: (stats.windows.last24h / 24).toFixed(1) }) },
    { label: tr("Last 7 days"), value: stats.windows.last7d, rate: tr("{0}/day", { 0: (stats.windows.last7d / 7).toFixed(1) }) },
    { label: tr("Last 30 days"), value: stats.windows.last30d, rate: tr("{0}/day", { 0: (stats.windows.last30d / 30).toFixed(1) }) },
    { label: tr("All time"), value: stats.windows.allTime, rate: "" },
  ];
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{tr("Click count")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">{tr("Created {0}", { 0: formatDate(stats.createdAt) })}
          {stats.bestDay
            ? tr(" · Best day {0} ({1})", { 0: formatDate(stats.bestDay.day), 1: formatNumber(stats.bestDay.count) })
            : ""}
          {stats.botClicks > 0
            ? tr(" · {0} bot click{1} filtered out", { 0: formatNumber(stats.botClicks), 1: stats.botClicks === 1 ? "" : "s" })
            : ""}
        </p>
        <div className="divide-y rounded-lg border">
          {rows.map((r) => (
            <div key={r.label} className="flex items-center justify-between px-3 py-2 text-sm">
              <span className="text-muted-foreground">{r.label}</span>
              <span className="flex items-center gap-3">
                <span className="font-semibold tabular-nums">{formatNumber(r.value)}</span>
                <span className="w-16 text-right font-mono text-xs text-muted-foreground">{r.rate}</span>
              </span>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

/** Taps per button on a link page, next to how many people opened the page. */
function ButtonTaps({ stats, page }: { stats: StatsDTO; page: LinkPage }) {
  const taps = (id: string) => stats.taps.find((t) => t.name === id)?.count ?? 0;
  const gone = stats.taps
    .filter((t) => !page.items.some((i) => i.id === t.name) && !(page.contact && t.name === CONTACT_ITEM))
    .reduce((n, t) => n + t.count, 0);
  // Mail and phone buttons open straight from the page, so there is no count.
  const counted = page.items.filter((i) => !i.kind && !/^(mailto|tel):/i.test(i.url));
  const rows = [
    ...(page.contact ? [{ id: CONTACT_ITEM, label: page.contact.label, title: "", count: taps(CONTACT_ITEM) }] : []),
    ...counted.map((i) => ({ id: i.id, label: i.label, title: i.url, count: taps(i.id) })),
    ...(gone ? [{ id: "gone", label: tr("Removed buttons"), title: "", count: gone }] : []),
  ].sort((a, b) => b.count - a.count);
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{tr("Button taps")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1.5">
        {rows.map((r) => (
          <div key={r.id} className="relative overflow-hidden rounded">
            <div className="absolute inset-y-0 left-0 bg-primary/10" style={{ width: `${(r.count / max) * 100}%` }} />
            <div className="relative flex items-center gap-3 px-2 py-1.5 text-sm">
              <span className="min-w-0 flex-1 truncate" title={r.title}>{r.label}</span>
              <span className="shrink-0 font-medium tabular-nums">{formatNumber(r.count)}</span>
            </div>
          </div>
        ))}
        <p className="pt-1 text-xs text-muted-foreground">{tr("Page visits are the total clicks above. Taps are counted separately.")}</p>
      </CardContent>
    </Card>
  );
}

/** Clicks per A/B destination. Shown while a test runs, and afterwards for as long
 *  as the range still holds its clicks. */
function SplitResults({ stats, link, onEnded }: { stats: StatsDTO; link: LinkDTO; onEnded: (l: LinkDTO) => void }) {
  const confirm = useConfirm();
  async function keep(url: string) {
    const ok = await confirm({
      title: tr("End the test?"),
      description: tr("Everyone will go to {0}. The results so far stay here.", { 0: url }),
      confirmLabel: tr("End the test"),
    });
    if (!ok) return;
    try {
      const r = await api.patch<{ link: LinkDTO }>(`/links/${link.id}`, { destination: url, variants: [] });
      onEnded(r.link);
      toast.success(tr("Test ended"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Update failed"));
    }
  }
  if (link.variants.length === 0 && stats.variants.length === 0) return null;
  const mainShare = 100 - link.variants.reduce((n, v) => n + v.weight, 0);
  const rows = [
    { id: MAIN_VARIANT, url: link.destination, weight: link.variants.length ? mainShare : null },
    ...link.variants.map((v) => ({ id: v.id, url: v.url, weight: v.weight as number | null })),
    ...stats.variants
      .filter((s) => s.name !== MAIN_VARIANT && !link.variants.some((v) => v.id === s.name))
      .map((s) => ({ id: s.name, url: tr("Removed destination"), weight: null })),
  ].map((r) => ({ ...r, clicks: stats.variants.find((s) => s.name === r.id)?.count ?? 0 }));
  const total = rows.reduce((n, r) => n + r.clicks, 0);
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{tr("A/B test")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1.5">
        {rows.map((r) => {
          const pct = total ? Math.round((r.clicks / total) * 100) : 0;
          return (
            <div key={r.id} className="relative overflow-hidden rounded">
              <div className="absolute inset-y-0 left-0 bg-primary/10" style={{ width: `${pct}%` }} />
              <div className="relative flex flex-wrap items-center gap-x-3 px-2 py-1.5 text-sm">
                <span className="min-w-0 flex-1 truncate max-sm:basis-full" title={r.url}>{r.url}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {pct}%{r.weight !== null && tr(" (set to {0}%)", { 0: r.weight })}
                </span>
                <span className="w-12 shrink-0 text-right font-medium tabular-nums">{formatNumber(r.clicks)}</span>
                {link.canEdit && r.weight !== null && (
                  <Button size="sm" variant="ghost" className="-my-1 min-h-9 shrink-0" onClick={() => void keep(r.url)}>{tr("Keep this one")}</Button>
                )}
              </div>
            </div>
          );
        })}
        <p className="pt-1 text-xs text-muted-foreground">{tr("This shows how the traffic was shared. Which page works better is measured on the pages themselves.")}</p>
      </CardContent>
    </Card>
  );
}

function SourceSplit({ stats }: { stats: StatsDTO }) {
  const total = stats.directClicks + stats.referrerClicks;
  const data = [
    { name: "Referrer", value: stats.referrerClicks, color: "var(--color-primary)" },
    { name: tr("Direct"), value: stats.directClicks, color: "var(--color-muted-foreground)" },
  ];
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{tr("Direct vs referrer")}</CardTitle>
      </CardHeader>
      <CardContent>
        {total === 0 ? (
          <Empty />
        ) : (
          <div className="flex flex-col items-center gap-4 sm:flex-row sm:gap-8">
            <div className="h-40 w-40">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={data} dataKey="value" innerRadius={42} outerRadius={70} strokeWidth={0}>
                    {data.map((d) => (
                      <Cell key={d.name} fill={d.color} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={tooltipStyle} />
                </PieChart>
              </ResponsiveContainer>
            </div>
            <div className="space-y-2">
              {data.map((d) => (
                <div key={d.name} className="flex items-center gap-2 text-sm">
                  <span className="size-3 rounded-sm" style={{ backgroundColor: d.color }} />
                  <span className="w-20 text-muted-foreground">{d.name}</span>
                  <span className="font-semibold tabular-nums">{formatNumber(d.value)}</span>
                  <span className="text-xs text-muted-foreground">
                    {Math.round((d.value / total) * 100)}%
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function CountryList({
  items,
  loading,
}: {
  items: NameCount[] | undefined;
  loading: boolean;
}) {
  const max = Math.max(1, ...(items?.map((i) => i.count) ?? [0]));
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{tr("Top countries")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1.5">
        {loading ? (
          Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)
        ) : items && items.length > 0 ? (
          items.map((item) => (
            <div key={item.name} className="relative overflow-hidden rounded">
              <div className="absolute inset-y-0 left-0 bg-primary/10" style={{ width: `${(item.count / max) * 100}%` }} />
              <div className="relative flex items-center justify-between gap-2 px-2 py-1.5 text-sm">
                <span className="flex items-center gap-2 truncate">
                  <Flag code={item.name} />
                  {item.name}
                </span>
                <span className="font-medium tabular-nums">{formatNumber(item.count)}</span>
              </div>
            </div>
          ))
        ) : (
          <Empty />
        )}
      </CardContent>
    </Card>
  );
}

function BarList({
  title,
  items,
  loading,
}: {
  title: string;
  items: NameCount[] | undefined;
  loading: boolean;
}) {
  const max = Math.max(1, ...(items?.map((i) => i.count) ?? [0]));
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-1.5">
        {loading ? (
          Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-7 w-full" />)
        ) : items && items.length > 0 ? (
          items.map((item) => (
            <div key={item.name} className="relative overflow-hidden rounded">
              <div className="absolute inset-y-0 left-0 bg-primary/10" style={{ width: `${(item.count / max) * 100}%` }} />
              <div className="relative flex items-center justify-between px-2 py-1 text-sm">
                <span className="truncate">{item.name}</span>
                <span className="ml-2 font-medium tabular-nums">{formatNumber(item.count)}</span>
              </div>
            </div>
          ))
        ) : (
          <p className="py-2 text-sm text-muted-foreground">{tr("No data yet.")}</p>
        )}
      </CardContent>
    </Card>
  );
}

/** Live feed of the latest human clicks (auto-refreshes every 10s). */
function RecentActivity({ items }: { items: ActivityItemDTO[] | null }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="flex items-center gap-2 text-base">{tr("Recent activity")}<span className="relative flex size-2">
            <span className="absolute inline-flex size-full animate-ping rounded-full bg-emerald-500/60" />
            <span className="relative inline-flex size-2 rounded-full bg-emerald-500" />
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {items === null ? (
          <div className="space-y-1.5">
            {Array.from({ length: 3 }).map((_, i) => (
              <Skeleton key={i} className="h-9 w-full" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{tr("No clicks yet — share the link and watch them appear here.")}</p>
        ) : (
          <ul className="divide-y">
            {items.map((a, i) => {
              let refHost = "";
              try {
                refHost = a.referrer ? new URL(a.referrer).hostname.replace(/^www\./, "") : "";
              } catch {
                refHost = a.referrer ?? "";
              }
              return (
                <li key={`${a.at}-${i}`} className="flex items-center gap-3 py-2 text-sm">
                  {a.country ? (
                    <Flag code={a.country} />
                  ) : (
                    <span className="inline-block h-[15px] w-5 rounded-[2px] bg-muted" />
                  )}
                  <span className="min-w-0 flex-1 truncate">
                    {[a.browser, a.os].filter(Boolean).join(" · ") || tr("Unknown device")}
                    {a.source === "qr" && <span className="text-muted-foreground">{" "}{tr("· QR scan")}</span>}
                    {refHost && (
                      <span className="text-muted-foreground">{" "}{tr("· from {0}", { 0: refHost })}</span>
                    )}
                  </span>
                  <span className="shrink-0 text-xs capitalize text-muted-foreground">
                    {a.deviceType ?? ""}
                  </span>
                  <span className="w-20 shrink-0 text-right text-xs text-muted-foreground">
                    {timeAgo(a.at)}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

function Share({ link }: { link: LinkDTO }) {
  const shortUrl = link.shortUrl;
  const text = link.slug;
  const shares = [
    {
      label: "X",
      href: `https://twitter.com/intent/tweet?url=${encodeURIComponent(shortUrl)}&text=${encodeURIComponent(text)}`,
    },
    {
      label: tr("Facebook"),
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shortUrl)}`,
    },
    {
      label: tr("LINE"),
      href: `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(shortUrl)}`,
    },
  ];
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{tr("Share this link")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-2 rounded-lg border bg-muted/40 p-2">
          <span className="flex-1 truncate pl-1 text-sm">{shortUrl}</span>
          <CopyButton value={shortUrl} label={tr("Copy")} variant="secondary" />
        </div>
        <div className="flex flex-wrap gap-2">
          {shares.map((s) => (
            <Button key={s.label} asChild variant="outline">
              <a href={s.href} target="_blank" rel="noreferrer">
                <Share2 /> {s.label}
              </a>
            </Button>
          ))}
          <Button asChild variant="outline">
            <RouterLink to={`/links/${link.id}/qr`}>
              <QrCode />{" "}{tr("QR code")}</RouterLink>
          </Button>
        </div>
        {link.publicStats && (
          <div className="space-y-1.5 border-t pt-4">
            <p className="text-sm text-muted-foreground">{tr("Public totals: anyone with this address can see the clicks.")}</p>
            <div className="flex items-center gap-2 rounded-lg border bg-muted/40 p-2">
              <a href={`${shortUrl}+`} target="_blank" rel="noreferrer" className="flex-1 truncate pl-1 text-sm hover:underline">{shortUrl}+</a>
              <CopyButton value={`${shortUrl}+`} label={tr("Copy")} variant="secondary" />
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
