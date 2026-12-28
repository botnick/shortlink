import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import type { DomainDTO } from "@shared/types";
import { api, ApiError } from "@/lib/api";
import { isHttpUrl } from "@/lib/linkForm";
import { tr } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Where a custom domain sends its bare address and links that don't exist. */
export function DomainRedirects({ domain, onSaved }: { domain: DomainDTO; onSaved: (d: DomainDTO) => void }) {
  const [root, setRoot] = useState(domain.rootUrl ?? "");
  const [missing, setMissing] = useState(domain.notFoundUrl ?? "");
  const [saving, setSaving] = useState(false);
  const bad = (v: string) => Boolean(v.trim() && !isHttpUrl(v));
  const changed = root.trim() !== (domain.rootUrl ?? "") || missing.trim() !== (domain.notFoundUrl ?? "");

  async function save(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const { domain: d } = await api.patch<{ domain: DomainDTO }>(`/domains/${domain.id}`, {
        rootUrl: root.trim() || null,
        notFoundUrl: missing.trim() || null,
      });
      onSaved(d);
      toast.success(tr("Changes saved"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Update failed"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="mt-4 grid gap-3 sm:grid-cols-2">
      <div className="min-w-0 space-y-1.5">
        <Label htmlFor={`root-${domain.id}`} className="text-xs">{tr("When someone opens just {0}", { 0: domain.hostname })}</Label>
        <Input id={`root-${domain.id}`} type="url" value={root} onChange={(e) => setRoot(e.target.value)} placeholder={tr("This app’s home page")} aria-invalid={bad(root)} />
      </div>
      <div className="min-w-0 space-y-1.5">
        <Label htmlFor={`missing-${domain.id}`} className="text-xs">{tr("When a short link doesn’t exist")}</Label>
        <Input id={`missing-${domain.id}`} type="url" value={missing} onChange={(e) => setMissing(e.target.value)} placeholder={tr("“Link not found” page")} aria-invalid={bad(missing)} />
      </div>
      <div className="sm:col-span-2">
        <Button type="submit" variant="outline" className="min-h-11" disabled={saving || !changed || bad(root) || bad(missing)}>
          {saving && <Loader2 className="animate-spin" />}{tr("Save changes")}
        </Button>
      </div>
    </form>
  );
}
