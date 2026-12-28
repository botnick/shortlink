import { tr } from "@/i18n";
import { Loader2 } from "lucide-react";

export function PageLoader() {
  return (
    <div
      className="flex min-h-[60vh] items-center justify-center"
      role="status"
      aria-label={tr("Loading")}
    >
      <Loader2 className="size-6 animate-spin text-muted-foreground" />
    </div>
  );
}
