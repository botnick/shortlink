import { useState } from "react";
import { toast } from "sonner";
import { ApiError } from "@/lib/api";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { SettingsCard } from "./SettingsCard";
import type { SettingsDTO } from "@shared/types";
import { tr, trx } from "@/i18n";
import type { SettingsPatch } from "./useSettingsData";

/** Click logging mode. "raw" (default) stores a row per click — exact, with
 *  unique visitors and a live feed. "rollup" batches counts through a Durable
 *  Object that flushes hourly aggregates, so a very high-traffic install stays
 *  under D1's daily write cap. Trade-offs in rollup mode: no unique-visitor
 *  counts, no live activity feed, hourly (not per-second) granularity. D1 only. */
export function ClickLoggingCard({
  settings,
  loading,
  patch,
}: {
  settings: SettingsDTO | null;
  loading: boolean;
  patch: SettingsPatch;
}) {
  const [saving, setSaving] = useState(false);
  const rollup = settings?.clickLoggingMode === "rollup";

  async function toggle(value: boolean) {
    setSaving(true);
    try {
      await patch({ clickLoggingMode: value ? "rollup" : "raw" }, { refreshConfig: false });
      toast.success(value ? tr("Rollup logging enabled") : tr("Raw logging enabled"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Update failed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsCard
      title={tr("Click logging")}
      description={tr("How clicks are recorded. Raw stores one row per click (exact, with unique visitors + live feed). Rollup aggregates hourly counts via a Durable Object to stay under D1 write limits at very high traffic — but drops unique counts, the live feed, and sub-hour detail. D1 only.")}
      loading={false}
    >
      <label className="flex cursor-pointer items-center justify-between gap-4">
        <span className="text-sm">
          {rollup ? tr("Rollup (aggregated) — built for scale") : tr("Raw (row per click) — default")}
        </span>
        {loading || !settings ? (
          <Skeleton className="h-5 w-9 rounded-full" />
        ) : (
          <Switch checked={rollup} disabled={saving} onCheckedChange={toggle} />
        )}
      </label>
      <p className="mt-3 text-xs text-muted-foreground">{trx("Switching modes doesn’t merge history — dashboards show whichever store is active, so pick this {0} heavy traffic accumulates. Best left on {1} unless you’re approaching D1’s daily write limit.", { 0: <span className="font-medium">{tr("before")}</span>, 1: <span className="font-medium">{tr("Raw")}</span> })}</p>
    </SettingsCard>
  );
}
