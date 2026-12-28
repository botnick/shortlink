/**
 * Writes public/openapi.json from the same zod schemas the API validates with, so
 * the reference can't describe something the server refuses. It is a static file:
 * serving it costs the Worker nothing.
 *
 *   npm run openapi            write it
 *   npm run openapi -- --check fail if the file is out of date (CI)
 */
import { readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { bulkEditSchema, bulkImportSchema, importRowSchema, createLinkSchema, projectCreateSchema, projectUpdateSchema, updateLinkSchema } from "../worker/lib/validators";

const FILE = "public/openapi.json";
const body = (schema: z.ZodType) => {
  const { $schema: _, ...json } = z.toJSONSchema(schema, { io: "input", unrepresentable: "any", target: "openapi-3.0" }) as Record<string, unknown>;
  return { required: true, content: { "application/json": { schema: json } } };
};
const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
const reply = (description: string, schema?: object) => ({
  description,
  ...(schema ? { content: { "application/json": { schema } } } : {}),
});
const obj = (properties: Record<string, object>) => ({ type: "object", properties });
const list = (items: object) => ({ type: "array", items });
const str = { type: "string" };
const int = { type: "integer" };
const errors = { "400": { $ref: "#/components/responses/BadRequest" }, "401": { $ref: "#/components/responses/Unauthorized" }, "429": { $ref: "#/components/responses/RateLimited" } };
const missing = { "404": { $ref: "#/components/responses/NotFound" } };
const query = (name: string, description: string, schema: object = str) => ({ name, in: "query", description, schema });
const id = { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } };
const range = query("range", "Period", { type: "string", enum: ["24h", "7d", "30d", "90d", "all"], default: "7d" });

const doc = {
  openapi: "3.0.3",
  info: {
    title: "Shortlink API",
    version: "1",
    description: "Create and manage short links. Make a key on the API keys page and send it as `Authorization: Bearer sk_…`.",
    license: { name: "MIT", url: "https://github.com/botnick/shortlink/blob/main/LICENSE" },
  },
  servers: [{ url: "/api/v1" }],
  security: [{ key: [] }],
  tags: [{ name: "Links" }, { name: "Analytics" }, { name: "Projects" }, { name: "Domains" }],
  paths: {
    "/links": {
      get: {
        tags: ["Links"], operationId: "listLinks", summary: "List links",
        parameters: [
          query("q", "Search address, destination, note and tags"),
          query("tag", "Only links with exactly this tag"),
          query("projectId", "Only this project", { type: "string", format: "uuid" }),
          query("slug", "Exactly this back-half"),
          query("host", "With `slug`: the domain, or `default`"),
          query("destination", "Exactly this destination"),
          query("filter", "Archived links are only listed with `archived`", { type: "string", enum: ["active", "paused", "expired", "dead", "page", "archived"] }),
          query("sort", "Newest first unless `clicks`", { type: "string", enum: ["newest", "clicks"] }),
          query("cursor", "`nextCursor` of the page before"),
        ],
        responses: { "200": reply("20 links per page", obj({ links: list(ref("Link")), nextCursor: { ...str, nullable: true } })), ...errors },
      },
      post: {
        tags: ["Links"], operationId: "createLink", summary: "Create a link or a link page",
        requestBody: body(createLinkSchema),
        responses: { "201": reply("Created", obj({ link: ref("Link") })), "409": reply("The back-half is taken, or the link limit is reached", ref("Error")), ...errors },
      },
    },
    "/links/{id}": {
      parameters: [id],
      get: { tags: ["Links"], operationId: "getLink", summary: "Get a link", responses: { "200": reply("The link", obj({ link: ref("Link") })), ...errors, ...missing } },
      patch: { tags: ["Links"], operationId: "updateLink", summary: "Change a link", description: "Only the fields you send change. A new `slug` or `domainId` keeps the old address working.", requestBody: body(updateLinkSchema), responses: { "200": reply("The link", obj({ link: ref("Link") })), ...errors, ...missing } },
      delete: { tags: ["Links"], operationId: "deleteLink", summary: "Delete a link and its clicks", responses: { "200": reply("Deleted"), ...errors, ...missing } },
    },
    "/links/bulk": {
      post: { tags: ["Links"], operationId: "bulkEdit", summary: "Change up to 100 links at once", description: "Links you can't edit are skipped. Bulk changes send no webhooks.", requestBody: body(bulkEditSchema), responses: { "200": reply("How many links changed", obj({ count: int })), ...errors } },
    },
    "/links/import": {
      post: { tags: ["Links"], operationId: "importLinks", summary: "Create up to 500 links at once", requestBody: body(bulkImportSchema.extend({ rows: z.array(importRowSchema).min(1).max(500) })), responses: { "200": reply("Each row stands alone: what was created, and why the rest wasn't", obj({ created: list(ref("Link")), errors: list(obj({ index: int, destination: str, reason: str })) })), ...errors } },
    },
    "/links/export.csv": {
      get: { tags: ["Links"], operationId: "exportLinks", summary: "Your links as CSV", parameters: [query("projectId", "Only this project", { type: "string", format: "uuid" })], responses: { "200": { description: "CSV", content: { "text/csv": { schema: str } } }, ...errors } },
    },
    "/links/{id}/stats": {
      get: { tags: ["Analytics"], operationId: "linkStats", summary: "Totals and breakdowns", description: "Bot traffic is left out. Times are UTC.", parameters: [id, range], responses: { "200": reply("Analytics", ref("Stats")), ...errors, ...missing } },
    },
    "/links/{id}/activity": {
      get: { tags: ["Analytics"], operationId: "linkActivity", summary: "The latest 20 clicks", parameters: [id], responses: { "200": reply("Clicks", obj({ items: list(obj({ at: str, country: str, browser: str, os: str, deviceType: str, referrer: str, source: str })) })), ...errors, ...missing } },
    },
    "/links/{id}/clicks.csv": {
      get: { tags: ["Analytics"], operationId: "exportClicks", summary: "Raw clicks as CSV", parameters: [id, range], responses: { "200": { description: "CSV", content: { "text/csv": { schema: str } } }, ...errors, ...missing } },
    },
    "/links/{id}/history": {
      get: { tags: ["Links"], operationId: "linkHistory", summary: "The latest 30 changes", parameters: [id], responses: { "200": reply("Changes", obj({ events: list(obj({ action: str, fields: list(str), from: { ...str, nullable: true }, to: { ...str, nullable: true }, by: { ...str, nullable: true }, at: str })) })), ...errors, ...missing } },
    },
    "/projects": {
      get: { tags: ["Projects"], operationId: "listProjects", summary: "List projects", responses: { "200": reply("Projects", obj({ projects: list(ref("Project")) })), ...errors } },
      post: { tags: ["Projects"], operationId: "createProject", summary: "Create a project", requestBody: body(projectCreateSchema), responses: { "201": reply("Created", obj({ project: ref("Project") })), ...errors } },
    },
    "/projects/{id}": {
      parameters: [id],
      patch: { tags: ["Projects"], operationId: "updateProject", summary: "Change a project", requestBody: body(projectUpdateSchema), responses: { "200": reply("The project", obj({ project: ref("Project") })), ...errors, ...missing } },
    },
    "/domains": {
      get: { tags: ["Domains"], operationId: "listDomains", summary: "List custom domains", responses: { "200": reply("Domains", obj({ domains: list(obj({ id: str, hostname: str, status: str, rootUrl: { ...str, nullable: true }, notFoundUrl: { ...str, nullable: true } })) })), ...errors } },
    },
  },
  components: {
    securitySchemes: { key: { type: "http", scheme: "bearer" } },
    responses: {
      BadRequest: reply("Something in the request isn't valid", ref("Error")),
      Unauthorized: reply("The key is missing or wrong", ref("Error")),
      NotFound: reply("No such thing, or it isn't yours", ref("Error")),
      RateLimited: reply("Too many requests", ref("Error")),
    },
    schemas: {
      Error: obj({ error: str }),
      Link: obj({
        id: str, slug: str, shortUrl: str, destination: str, domain: { ...str, nullable: true }, projectId: { ...str, nullable: true },
        note: { ...str, nullable: true }, tags: list(str), isActive: { type: "boolean" }, archived: { type: "boolean" }, clickCount: int,
        hasPassword: { type: "boolean" }, startsAt: { ...str, nullable: true }, expiresAt: { ...str, nullable: true }, maxClicks: { ...int, nullable: true }, fallbackUrl: { ...str, nullable: true },
        iosUrl: { ...str, nullable: true }, androidUrl: { ...str, nullable: true }, desktopUrl: { ...str, nullable: true },
        geoRules: list({ type: "object" }), rules: list({ type: "object" }), variants: list({ type: "object" }), page: { type: "object", nullable: true },
        forwardQuery: { type: "boolean" }, publicStats: { type: "boolean" }, createdAt: str,
      }),
      Project: obj({ id: str, name: str, color: { ...str, nullable: true }, defaultDomainId: { ...str, nullable: true }, linkCount: int, isDefault: { type: "boolean" }, role: str }),
      Stats: obj({
        range: str, totalClicks: int, previousClicks: { ...int, nullable: true }, uniqueVisitors: int, qrScans: int, botClicks: int,
        timeseries: list(obj({ day: str, count: int })), heatmap: list(obj({ day: int, hour: int, count: int })),
        ...Object.fromEntries(["countries", "referrers", "devices", "browsers", "os", "variants", "taps"].map((k) => [k, list(ref("Count"))])),
      }),
      Count: obj({ name: str, count: int }),
    },
  },
};

const text = `${JSON.stringify(doc, null, 1)}\n`;
if (process.argv.includes("--check")) {
  if (readFileSync(FILE, "utf8") !== text) {
    console.error(`${FILE} is out of date: run npm run openapi`);
    process.exit(1);
  }
  console.log("openapi: up to date");
} else {
  writeFileSync(FILE, text);
  console.log(`openapi: ${Object.keys(doc.paths).length} paths, ${(text.length / 1024).toFixed(0)} KB`);
}
