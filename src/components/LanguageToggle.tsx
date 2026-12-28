import { Check, Languages } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LANGUAGES, lang, setLanguage, tr, type Lang } from "@/i18n";

export function LanguageToggle() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={tr("Language")} title={tr("Language")}>
          <Languages />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {(Object.keys(LANGUAGES) as Lang[]).map((code) => (
          <DropdownMenuItem key={code} lang={code} onClick={() => code !== lang && setLanguage(code)}>
            <span className="flex-1">{LANGUAGES[code]}</span>
            {code === lang && <Check className="size-4" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
