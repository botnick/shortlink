import { locale, tr } from "@/i18n";

const numberFmt = new Intl.NumberFormat(locale);

export function formatNumber(n: number): string {
  return numberFmt.format(n);
}

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium" }).format(
    new Date(iso),
  );
}

export function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const sec = Math.round(diff / 1000);
  const min = Math.round(sec / 60);
  const hr = Math.round(min / 60);
  const day = Math.round(hr / 24);
  if (sec < 60) return tr("just now");
  if (min < 60) return tr("{0}m ago", { 0: min });
  if (hr < 24) return tr("{0}h ago", { 0: hr });
  if (day < 30) return tr("{0}d ago", { 0: day });
  return formatDate(iso);
}
