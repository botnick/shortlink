import type { StatsDTO } from "@shared/types";
import { formatNumber } from "@/lib/format";
import { locale, tr } from "@/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const DAYS = Array.from({ length: 7 }, (_, i) =>
  new Date(Date.UTC(1970, 0, 4 + i)).toLocaleDateString(locale, { weekday: "short", timeZone: "UTC" }),
);
const hh = (h: number) => `${String(h).padStart(2, "0")}:00`;

/** When people click, by weekday and hour in the viewer's own time zone. */
export function ClickHeatmap({ stats }: { stats: StatsDTO }) {
  if (stats.heatmap.length === 0) return null;
  // The server counts in UTC hours. Zones with a half hour land in the nearest one.
  const shift = Math.round(-new Date().getTimezoneOffset() / 60);
  const grid = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
  for (const c of stats.heatmap) {
    const slot = (((c.day * 24 + c.hour + shift) % 168) + 168) % 168;
    grid[Math.floor(slot / 24)][slot % 24] += c.count;
  }
  const max = Math.max(...grid.flat());
  const day = grid.findIndex((r) => r.includes(max));
  const hour = grid[day].indexOf(max);
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{tr("When people click")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {tr("Busiest: {0} {1}, {2} clicks. Your local time.", { 0: DAYS[day], 1: hh(hour), 2: formatNumber(max) })}
        </p>
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-[3px]" aria-hidden="true">
          {grid.map((row, d) => (
            <div key={d} className="contents">
              <span className="text-xs text-muted-foreground">{DAYS[d]}</span>
              <div className="grid grid-cols-[repeat(24,minmax(0,1fr))] gap-[2px] sm:gap-[3px]">
                {row.map((n, h) => (
                  <span
                    key={h}
                    title={`${DAYS[d]} ${hh(h)} · ${formatNumber(n)}`}
                    className="h-5 rounded-[3px] bg-muted sm:h-6"
                    style={n ? { backgroundColor: `color-mix(in oklab, var(--color-primary) ${Math.round(18 + (n / max) * 82)}%, transparent)` } : undefined}
                  />
                ))}
              </div>
            </div>
          ))}
          <span />
          <div className="flex justify-between text-[11px] tabular-nums text-muted-foreground">
            {[0, 6, 12, 18, 23].map((h) => <span key={h}>{hh(h)}</span>)}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
