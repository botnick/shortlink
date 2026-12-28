import { useConfig } from "@/lib/config";
import { tr, trx } from "@/i18n";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";

/** Shorten the page you're on: a bookmark button and the browser extension. */
export function QuickToolsCard() {
  const { config } = useConfig();
  const target = JSON.stringify(`${config.appOrigin}/dashboard/links/new?url=`);
  const code = `javascript:void(open(${target}+encodeURIComponent(location.href)))`;
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{tr("Shorten from any page")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <div className="space-y-2">
          <p className="text-muted-foreground">{tr("Drag this button to your bookmarks bar. Press it on any page to shorten that page.")}</p>
          <Button asChild variant="outline" className="min-h-11 cursor-grab">
            {/* React drops javascript: addresses, so it is set on the element itself. */}
            <a
              ref={(el) => el?.setAttribute("href", code)}
              draggable
              onClick={(e) => e.preventDefault()}
            >
              {tr("Shorten with {0}", { 0: config.appName })}
            </a>
          </Button>
        </div>
        <p className="border-t pt-4 text-muted-foreground">
          {trx("There is also a {0} for Chrome, Edge and Brave that shortens the open tab and copies the result. It signs in with an API key from this page.", {
            0: (
              <a className="font-medium text-foreground underline underline-offset-4" href="https://github.com/botnick/shortlink/tree/main/extension" target="_blank" rel="noreferrer">
                {tr("browser extension")}
              </a>
            ),
          })}
        </p>
      </CardContent>
    </Card>
  );
}
