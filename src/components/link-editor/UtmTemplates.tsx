import { useEffect, useState } from "react";
import { BookmarkPlus, ChevronDown, Trash2 } from "lucide-react";
import { toast } from "sonner";
import type { UtmTemplateDTO } from "@shared/types";
import { api, ApiError } from "@/lib/api";
import { UTM_KEYS, type Utm } from "@/lib/linkForm";
import { tr } from "@/i18n";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

/** Saved sets of UTM parameters: pick one, or keep what's typed for next time. */
export function UtmTemplates({ utm, disabled, onApply }: { utm: Utm; disabled: boolean; onApply: (u: Utm) => void }) {
  const [list, setList] = useState<UtmTemplateDTO[]>([]);
  const [name, setName] = useState<string | null>(null);
  const filled = UTM_KEYS.some((k) => utm[k].trim());

  useEffect(() => {
    let active = true;
    api
      .get<{ templates: UtmTemplateDTO[] }>("/utm-templates")
      .then((r) => active && setList(r.templates))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  async function save() {
    if (!name?.trim()) return;
    const params = Object.fromEntries(UTM_KEYS.filter((k) => utm[k].trim()).map((k) => [k, utm[k].trim()]));
    try {
      const { template } = await api.post<{ template: UtmTemplateDTO }>("/utm-templates", { name: name.trim(), params });
      setList((l) => [...l, template]);
      setName(null);
      toast.success(tr("Template saved"));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Something went wrong"));
    }
  }
  async function remove(t: UtmTemplateDTO) {
    try {
      await api.delete(`/utm-templates/${t.id}`);
      setList((l) => l.filter((x) => x.id !== t.id));
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : tr("Delete failed"));
    }
  }

  if (list.length === 0 && !filled) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {list.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="outline" size="sm" className="min-h-9" disabled={disabled}>
              {tr("Use a template")}<ChevronDown className="size-3.5 opacity-60" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-w-[18rem]">
            {list.map((t) => (
              <div key={t.id} className="flex items-center">
                <DropdownMenuItem
                  className="min-w-0 flex-1 py-2.5"
                  onClick={() => onApply(Object.fromEntries(UTM_KEYS.map((k) => [k, t.params[k] ?? ""])) as Utm)}
                >
                  <span className="truncate">{t.name}</span>
                </DropdownMenuItem>
                <DropdownMenuItem className="size-9 justify-center" aria-label={tr("Delete template {0}", { 0: t.name })} title={tr("Delete")} onClick={() => void remove(t)}>
                  <Trash2 />
                </DropdownMenuItem>
              </div>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {filled && name === null && (
        <Button type="button" variant="ghost" size="sm" className="min-h-9" onClick={() => setName("")}><BookmarkPlus className="size-4" />{tr("Save as template")}</Button>
      )}
      {name !== null && (
        <span className="flex min-w-0 flex-1 gap-2">
          <Input
            autoFocus
            aria-label={tr("Template name")}
            placeholder={tr("Template name")}
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void save();
              }
              if (e.key === "Escape") setName(null);
            }}
          />
          <Button type="button" variant="secondary" disabled={!name.trim()} onClick={() => void save()}>{tr("Save")}</Button>
        </span>
      )}
    </div>
  );
}
