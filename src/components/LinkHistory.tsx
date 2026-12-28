import { useEffect, useState } from "react";
import type { LinkEventDTO } from "@shared/types";
import { api } from "@/lib/api";
import { timeAgo } from "@/lib/format";
import { tr } from "@/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

const FIELD: Record<string, string> = {
  destination: tr("destination"),
  address: tr("short address"),
  iosUrl: tr("iPhone link"),
  androidUrl: tr("Android link"),
  desktopUrl: tr("computer link"),
  geoRules: tr("country routing"),
  rules: tr("smart rules"),
  variants: tr("A/B test"),
  forwardQuery: tr("parameter passing"),
  publicStats: tr("public totals"),
  note: tr("note"),
  startsAt: tr("opening time"),
  expiresAt: tr("expiry"),
  maxClicks: tr("click limit"),
  fallbackUrl: tr("fallback page"),
  password: tr("password"),
  qrConfig: tr("QR design"),
  tags: tr("tags"),
  isActive: tr("on/off"),
  archivedAt: tr("archive"),
  projectId: tr("project"),
  socialCard: tr("social card"),
  page: tr("page content"),
};
const ACTION: Record<LinkEventDTO["action"], string> = {
  updated: tr("Changed"),
  paused: tr("Turned off"),
  activated: tr("Turned on"),
  archived: tr("Archived"),
  restored: tr("Taken out of the archive"),
  moved: tr("Moved to another project"),
  tagged: tr("Changed tags"),
};

/** Who changed what, for links several people look after. */
export function LinkHistory({ linkId }: { linkId: string }) {
  const [events, setEvents] = useState<LinkEventDTO[] | null>(null);
  useEffect(() => {
    let active = true;
    api
      .get<{ events: LinkEventDTO[] }>(`/links/${linkId}/history`)
      .then((r) => active && setEvents(r.events))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [linkId]);
  if (!events?.length) return null;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{tr("Change history")}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {events.map((e, i) => (
            <li key={`${e.at}-${i}`} className="flex items-start justify-between gap-3 py-2.5 text-sm">
              <div className="min-w-0">
                <p>
                  {e.action === "updated"
                    ? tr("Changed {0}", { 0: e.fields.map((f) => FIELD[f] ?? f).join(", ") })
                    : ACTION[e.action]}
                </p>
                {e.from && e.to && (
                  <p className="mt-0.5 break-all text-xs text-muted-foreground">{e.from} → {e.to}</p>
                )}
                <p className="mt-0.5 truncate text-xs text-muted-foreground">{e.by ?? tr("Deleted account")}</p>
              </div>
              <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(e.at)}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
