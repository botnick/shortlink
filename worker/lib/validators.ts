import { z } from "zod";
import { DEFAULT_BRAND_COLOR } from "@shared/defaults";
import { POOL_GAME_TYPES } from "@shared/captcha";
import { CONTACT_ITEM, MAX_PAGE_ITEMS, MAX_RULES, WEBHOOK_EVENTS } from "@shared/types";
import { publicFetchUrl } from "./social";

const httpUrl = z
  .string()
  .trim()
  .min(1)
  .max(2048)
  .refine((v) => {
    try {
      const u = new URL(v);
      return u.protocol === "http:" || u.protocol === "https:";
    } catch {
      return false;
    }
  }, "Destination must be a valid http(s) URL");

const slugField = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9_-]{3,32}$/, "3–32 characters: letters, numbers, - or _");

const isoDate = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date");

const emailField = z.string().trim().toLowerCase().email().max(254);
const passwordField = z.string().min(8, "Use at least 8 characters").max(200);
const appName = z.string().trim().min(1).max(40);
const brandColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "Use a 6-digit hex color");
// A data URL (uploaded image) or a plain URL. Images are downscaled in the
// browser before upload, so this is a safety ceiling, not the expected size —
// base64 inflates bytes ~1.37×, so keep generous headroom over the raw file.
const longText = z
  .string()
  .max(800_000, "Image is too large — please use a smaller file");
const description = z.string().trim().max(300);

// Human-check fields sent with sign-in and sign-up when the admin enables it:
// the one-time verification token minted by /api/captcha/verify, plus a
// honeypot field.
const challengeFields = {
  humanToken: z.string().max(200).optional(),
  // Honeypot — humans never fill this; bots that do are rejected generically.
  website: z.string().max(200).optional(),
};

export const registerSchema = z.object({
  email: emailField,
  password: passwordField,
  ...challengeFields,
});

export const forgotSchema = z.object({
  email: emailField,
  lang: z.enum(["en", "th"]).default("en"),
  ...challengeFields,
});

export const loginSchema = z.object({
  email: emailField,
  password: z.string().min(1).max(200),
  ...challengeFields,
});

export const setupSchema = z.object({
  token: z.string().min(1).max(500),
  appName,
  brandColor: brandColor.optional().default(DEFAULT_BRAND_COLOR),
  email: emailField,
  password: passwordField,
  registrationEnabled: z.boolean(),
});

export const updateUserRoleSchema = z.object({
  role: z.enum(["user", "admin"]),
});

export const createUserSchema = z.object({
  email: emailField,
  password: passwordField,
  role: z.enum(["user", "admin"]).optional().default("user"),
});

export const resetPasswordSchema = z.object({
  password: passwordField,
});

const oneTimeToken = z.string().regex(/^[0-9a-f]{64}$/, "This link isn’t complete");
export const inviteTokenSchema = z.object({ token: oneTimeToken });
export const memberRoleSchema = z.object({ role: z.enum(["editor", "viewer"]) });
export const newPasswordSchema = z.object({ token: oneTimeToken, password: passwordField });

export const bulkLinksSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
  action: z.enum(["pause", "activate", "delete"]),
});

// Reusable field caps for the editable brand-page copy.
const brandHeading = z.string().trim().max(120);
const brandSub = z.string().trim().max(400);
const brandShort = z.string().trim().max(60);
const brandPageCopy = z.object({
  heading: brandHeading.optional(),
  sub: brandSub.optional(),
});

export const settingsSchema = z
  .object({
    registrationEnabled: z.boolean().optional(),
    appName: appName.optional(),
    brandColor: brandColor.optional(),
    logoUrl: longText.optional(),
    description: description.optional(),
    ogImageUrl: longText.optional(),
    indexable: z.boolean().optional(),
    // X/Twitter handle for the `twitter:site` card tag; empty clears it.
    twitterHandle: z
      .string()
      .trim()
      .regex(/^(@?\w{1,15})?$/, "Use a handle like @acme")
      .optional(),
    blockedDomains: z.array(z.string().trim().max(253)).max(1000).optional(),
    extraReserved: z.array(z.string().trim().max(64)).max(1000).optional(),
    maxLinksPerUser: z.number().int().min(0).max(10_000_000).optional(),
    authRateLimit: z.number().int().min(0).max(10_000).optional(),
    createRateLimit: z.number().int().min(0).max(100_000).optional(),
    maxDomainsPerUser: z.number().int().min(0).max(10_000).optional(),
    maxAliasesPerLink: z.number().int().min(0).max(1_000).optional(),
    apiEnabled: z.boolean().optional(),
    apiRateLimit: z.number().int().min(0).max(100_000).optional(),
    maxApiKeysPerUser: z.number().int().min(0).max(1_000).optional(),
    mcpEnabled: z.boolean().optional(),
    slugLength: z.number().int().min(3).max(32).optional(),
    accountHoldDays: z.number().int().min(0).max(3650).optional(),
    emailBlockDays: z.number().int().min(0).max(3650).optional(),
    powDifficulty: z.number().int().min(0).max(26).optional(),
    // v3 modes; "off"/"game" are the legacy v2 spellings, still accepted so
    // older clients/tests keep working (the getter maps them).
    challengeMode: z
      .enum(["disabled", "invisible", "game-only", "off", "game", "forced-game"])
      .optional(),
    // Pool of visual games the admin can enable. Bound to the shared
    // POOL_GAME_TYPES so it can never drift out of sync (it was missing
    // "slide", which rejected the default games list). key-count is excluded
    // by design — it's the keyboard-only fallback, not part of the rotation.
    captchaGames: z
      .array(z.enum(POOL_GAME_TYPES))
      .min(1)
      .max(POOL_GAME_TYPES.length)
      .optional(),
    captchaMinGames: z.number().int().min(1).max(3).optional(),
    captchaMaxGames: z.number().int().min(1).max(3).optional(),
    captchaChallengeTtl: z.number().int().min(30).max(600).optional(),
    captchaTokenTtl: z.number().int().min(60).max(900).optional(),
    captchaMaxRetries: z.number().int().min(1).max(10).optional(),
    captchaMaxEvents: z.number().int().min(50).max(1000).optional(),
    captchaRiskMedium: z.number().int().min(1).max(100).optional(),
    captchaRiskHigh: z.number().int().min(1).max(100).optional(),
    captchaTolerance: z.enum(["lenient", "standard", "strict"]).optional(),
    captchaCreateLimit: z.number().int().min(0).max(10_000).optional(),
    captchaVerifyLimit: z.number().int().min(0).max(10_000).optional(),
    captchaEnforce: z.boolean().optional(),
    captchaTransportBind: z.boolean().optional(),
    captchaReputation: z.boolean().optional(),
    captchaRegisterGame: z.boolean().optional(),
    cfApiToken: z.string().trim().max(200).optional(),
    cfZoneId: z.string().trim().max(64).optional(),
    cfFallbackHost: z.string().trim().max(253).optional(),
    maxCustomHostnames: z.number().int().min(0).max(100_000).optional(),
    aiAssistantEnabled: z.boolean().optional(),
    clickLoggingMode: z.enum(["raw", "rollup"]).optional(),
    domainUnverifiedDays: z.number().int().min(0).max(3650).optional(),
    clicksRetentionDays: z.number().int().min(0).max(3650).optional(),
    linkHealthEnabled: z.boolean().optional(),
    webhooksEnabled: z.boolean().optional(),
    maxProjectMembers: z.number().int().min(0).max(100).optional(),
    linkPreviewEnabled: z.boolean().optional(),
    notFoundUrl: z.union([z.literal(""), httpUrl]).optional(),
    historyDays: z.number().int().min(0).max(3650).optional(),
    // "" removes the saved key.
    emailApiKey: z.string().trim().max(200).optional(),
    emailFrom: z.union([z.literal(""), z.email("Enter a valid email address")]).optional(),
    emailDailyLimit: z.number().int().min(0).max(100_000).optional(),
    maxWebhooksPerUser: z.number().int().min(1).max(20).optional(),
    exportMaxRows: z.number().int().min(0).max(1_000_000).optional(),
    ogTemplate: z
      .enum([
        "minimal",
        "dark",
        "brand",
        "split",
        "grid",
        "editorial",
        "glow",
        "sidebar",
        "footer",
        "frame",
        "card",
        "mono",
      ])
      .optional(),
    ogFont: z
      .enum([
        "ibm-plex-thai",
        "ibm-plex-thai-looped",
        "kanit",
        "noto-sans-thai",
        "sarabun",
      ])
      .optional(),
    ogLabel: z.string().trim().max(40).optional(),
    ogTitle: z.string().trim().max(120).optional(),
    ogTagline: z.string().trim().max(300).optional(),
    ogAccent: z
      .string()
      .trim()
      .regex(/^(#[0-9a-fA-F]{6})?$/, "Use a 6-digit hex color")
      .optional(),
    // Branded no-JS pages — admin-editable copy (every field optional; missing
    // ones fall back to shared/defaults.ts via brandCopyFrom).
    safetyInterstitial: z.boolean().optional(),
    brandCopy: z
      .object({
        errors: z
          .object({
            "not-found": brandPageCopy.optional(),
            scheduled: brandPageCopy.optional(),
            expired: brandPageCopy.optional(),
            disabled: brandPageCopy.optional(),
            "rate-limited": brandPageCopy.optional(),
            error: brandPageCopy.optional(),
          })
          .optional(),
        password: z
          .object({
            heading: brandHeading.optional(),
            sub: brandSub.optional(),
            label: brandShort.optional(),
            button: brandShort.optional(),
          })
          .optional(),
        interstitial: z
          .object({
            heading: brandHeading.optional(),
            sub: brandSub.optional(),
            leaving: brandHeading.optional(),
            continue: brandShort.optional(),
          })
          .optional(),
        homeCta: brandShort.optional(),
        support: z
          .object({
            label: brandShort.optional(),
            url: z
              .string()
              .trim()
              .max(2048)
              .refine((u) => {
                const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(u);
                // No scheme (relative) or http/https/mailto only — block
                // javascript:/data:/vbscript: so the footer link can't run code.
                return !scheme || /^(https?|mailto)$/i.test(scheme[1]);
              }, "Support link must be http(s) or mailto")
              .optional(),
          })
          .optional(),
      })
      .optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "No settings provided");

const webhookEvents = z.array(z.enum(WEBHOOK_EVENTS)).min(1, "Pick at least one event").max(WEBHOOK_EVENTS.length);
const webhookUrl = z.string().trim().max(2048).refine((u) => /^https:\/\//i.test(u) && publicFetchUrl(u) !== null, "Must be a public https:// address");
export const webhookCreateSchema = z.object({ url: webhookUrl, events: webhookEvents });
export const webhookUpdateSchema = z.object({
  url: webhookUrl.optional(),
  events: webhookEvents.optional(),
  isActive: z.boolean().optional(),
});

const b64u = (max: number) => z.string().regex(/^[A-Za-z0-9_-]+$/).max(max);
const ticket = z.string().max(200);
const accountPassword = z.string().min(1).max(200);
export const passwordOnlySchema = z.object({ password: accountPassword });
export const totpCodeSchema = z.object({ code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code") });
export const twoFactorLoginSchema = z.object({ ticket, userId: z.string().uuid(), code: z.string().trim().min(6).max(20) });
export const passkeyCreateSchema = z.object({
  ticket,
  name: z.string().trim().min(1).max(40),
  clientDataJSON: b64u(4000),
  authData: b64u(4000),
  publicKey: b64u(2000),
  alg: z.number().int(),
});
export const passkeyLoginSchema = z.object({
  ticket,
  id: b64u(1400),
  clientDataJSON: b64u(4000),
  authData: b64u(4000),
  signature: b64u(2000),
});

export const apiKeyCreateSchema = z.object({
  name: z.string().trim().min(1, "Give the key a name").max(40),
});

// --- Human check v3 (interactive game CAPTCHA) --------------------------------

export const captchaChallengeSchema = z.object({
  action: z.enum(["login", "register"]),
  // Phase H: opt into the non-visual, keyboard-only accessible challenge.
  accessible: z.boolean().optional(),
});

// One compact interaction event. Coordinates are scene units (0–100, slack for
// edge overshoot); offsets are bounded by the longest possible challenge.
const captchaEventSchema = z.object({
  t: z.enum(["pointer-down", "pointer-move", "pointer-up", "key-down"]),
  x: z.number().min(-10).max(110).optional(),
  y: z.number().min(-10).max(110).optional(),
  targetId: z.string().max(16).optional(),
  offsetMs: z.number().min(0).max(600_000),
});

// Static ceiling of 1000 events — the admin-set per-challenge cap (default
// 300) is enforced in the service on top of this transport bound.
export const captchaVerifySchema = z.object({
  ref: z.string().regex(/^hc1_[0-9a-f]{64}$/),
  powSolution: z.string().max(64).optional(),
  gameId: z.string().max(16).optional(),
  answer: z.unknown().optional(),
  evidence: z
    .object({
      startedAtOffsetMs: z.number().min(0).max(600_000),
      completedAtOffsetMs: z.number().min(0).max(600_000),
      viewport: z.object({
        w: z.number().min(0).max(100_000),
        h: z.number().min(0).max(100_000),
        dpr: z.number().min(0).max(16),
      }),
      inputMode: z.enum(["mouse", "touch", "pen", "keyboard", "mixed"]),
      events: z.array(captchaEventSchema).max(1000),
      signals: z
        .object({
          webdriver: z.boolean().optional(),
          touch: z.boolean().optional(),
          softwareRender: z.boolean().optional(),
          headlessHints: z.number().int().min(0).max(20).optional(),
          pageDwellMs: z.number().min(0).max(86_400_000).optional(),
          interactedBefore: z.boolean().optional(),
          automationMarkers: z.number().int().min(0).max(50).optional(),
          untrusted: z.boolean().optional(),
          clientCanary: z.boolean().optional(),
        })
        .optional(),
    })
    .optional(),
});

// --- Account self-service (all require the current password) ------------------

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: passwordField,
});

export const deleteAccountSchema = z.object({
  currentPassword: z.string().min(1).max(200),
});

export const qrPresetSchema = z.object({
  name: z.string().trim().min(1).max(40),
  config: z
    .record(z.string(), z.unknown())
    .refine((c) => JSON.stringify(c).length < 600_000, "Preset is too large"),
  projectId: z.string().uuid().optional(),
});

export const domainSchema = z.object({
  // Be forgiving: accept a pasted URL and reduce it to the bare hostname before
  // validating (strip scheme://, any path/query, a port, and stray dots).
  hostname: z
    .string()
    .trim()
    .transform((v) =>
      v
        .toLowerCase()
        .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
        .replace(/\/.*$/, "")
        .replace(/:\d+$/, "")
        .replace(/^\.+|\.+$/g, ""),
    )
    .refine(
      (v) => v.length <= 253 && /^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/.test(v),
      "Enter a valid domain like go.example.com",
    ),
});

/** What visitors get on a custom domain's bare address and on unknown links. */
export const domainRedirectsSchema = z.object({
  rootUrl: httpUrl.nullable().optional(),
  notFoundUrl: httpUrl.nullable().optional(),
});

export const assetUploadSchema = z.object({
  name: z.string().trim().max(60).optional(),
  dataUrl: z
    .string()
    .regex(
      /^data:image\/(png|jpeg|jpg|webp|gif|svg\+xml);base64,/,
      "Must be a base64 image",
    )
    .max(800_000),
});

const previewMode = z.enum(["off", "custom", "destination"]);
const ogTitle = z.string().trim().max(120).nullable();
const ogDescription = z.string().trim().max(300).nullable();
const ogImage = longText.nullable();
// Per-OS deep-link target: an http(s) URL (universal/app link or store page),
// or null to clear. Custom URI schemes are intentionally rejected — they'd need
// a JS interstitial, which we avoid to keep the redirect clean and instant.
const deepLink = httpUrl.nullable();
// A link password: a non-empty string to set, or null to remove the gate.
const linkPassword = z.string().min(1, "Password can’t be empty").max(200).nullable();
// Saved QR design (a QrCfg object), or null to reset to the default.
const qrConfigField = z
  .record(z.string(), z.unknown())
  .refine((c) => JSON.stringify(c).length < 600_000, "QR design is too large")
  .nullable();

// Free-form labels: trimmed, de-duplicated, capped in count and length.
const tagsField = z
  .array(z.string().trim().min(1).max(40))
  .max(20)
  .transform((arr) => [...new Set(arr.map((t) => t.trim()).filter(Boolean))]);

// The custom domain a link's back-half lives on, or null for the default host.
const linkDomainId = z.string().uuid().nullable();

// Per-country redirect overrides. Country = ISO-3166 alpha-2 (normalised to
// uppercase); url is a normal http(s) link. Deduped by country and capped — the
// edge matches the visitor's country against these before per-OS routing.
const countryCode = z
  .string()
  .trim()
  .regex(/^[A-Za-z]{2}$/, "Country must be a 2-letter code")
  .transform((s) => s.toUpperCase());

const geoRulesField = z
  .array(z.object({ country: countryCode, url: httpUrl }))
  .max(20)
  .transform((arr) => {
    const seen = new Set<string>();
    return arr.filter((r) => (seen.has(r.country) ? false : seen.add(r.country)));
  });

// A/B split: up to 4 extra destinations. Whatever is left of 100% stays on the
// link's own destination, so the weights may add up to at most 100.
const variantsField = z
  .array(
    z.object({
      id: z.string().regex(/^[a-z0-9]{1,12}$/).refine((v) => v !== "main", "Reserved id"),
      url: httpUrl,
      weight: z.number().int().min(1).max(100),
    }),
  )
  .max(4)
  .refine((a) => new Set(a.map((v) => v.id)).size === a.length, "Variant ids must be unique")
  .refine((a) => a.reduce((n, v) => n + v.weight, 0) <= 100, "Traffic shares add up to more than 100%");

// Conditional destinations. A rule without a condition would swallow everyone.
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM");
const timeZone = z.string().max(64).refine((tz) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}, "Unknown time zone");
const uniq = <T,>(a: T[]) => [...new Set(a)];
const ruleField = z
  .object({
    url: httpUrl,
    countries: z.array(countryCode).max(50).transform(uniq).optional(),
    devices: z.array(z.enum(["ios", "android", "desktop"])).max(3).transform(uniq).optional(),
    languages: z
      .array(z.string().trim().toLowerCase().regex(/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/, "Use a language code like th or en"))
      .max(20)
      .transform(uniq)
      .optional(),
    query: z.object({ key: z.string().trim().min(1).max(60), value: z.string().max(200) }).optional(),
    time: z
      .object({
        from: hhmm.optional(),
        to: hhmm.optional(),
        days: z.array(z.number().int().min(0).max(6)).max(7).transform(uniq).optional(),
        tz: timeZone,
      })
      .refine((t) => t.from || t.to || t.days?.length, "Pick hours or days")
      .refine((t) => !t.from || t.from !== t.to, "The hours can’t start and end at the same time")
      .optional(),
  })
  .refine(
    (r) => r.countries?.length || r.devices?.length || r.languages?.length || r.query || r.time,
    "Every rule needs a condition",
  );
const rulesField = z.array(ruleField).max(MAX_RULES);
const noteField = z.string().trim().max(500).nullable();

export const utmTemplateSchema = z.object({
  name: z.string().trim().min(1, "Give the template a name").max(60),
  params: z
    .object({
      source: z.string().trim().max(200).optional(),
      medium: z.string().trim().max(200).optional(),
      campaign: z.string().trim().max(200).optional(),
      term: z.string().trim().max(200).optional(),
      content: z.string().trim().max(200).optional(),
    })
    .refine((p) => Object.values(p).some(Boolean), "Fill in at least one parameter"),
});

// AI link assistant: just needs the destination to scrape + suggest from.
export const assistLinkSchema = z.object({ destination: httpUrl });

/** Buttons may also start an email or a call. */
const isPageUrl = (v: string) =>
  httpUrl.safeParse(v).success ||
  /^mailto:[^\s@?]+@[^\s@?]+\.[^\s@?]+(\?[^\s]*)?$/i.test(v) ||
  /^tel:\+?[0-9*#().\-]{3,24}$/i.test(v);

// A link page: the buttons shown at this address instead of a redirect.
const pageField = z.object({
  title: z.string().trim().min(1, "Give the page a name").max(80),
  bio: z.string().trim().max(300),
  theme: z.enum(["auto", "light", "dark"]),
  color: brandColor,
  items: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9]{6,12}$/).refine((v) => v !== CONTACT_ITEM, "Reserved id"),
        label: z.string().trim().min(1, "Every button needs a name").max(300),
        url: z.string().trim().max(2048),
        kind: z.enum(["heading", "text"]).optional(),
      })
      .refine((i) => i.kind || i.label.length <= 80, "Button names can have up to 80 characters")
      .refine((i) => (i.kind ? i.url === "" : isPageUrl(i.url)), "Every button needs a web address, email or phone number"),
    )
    .min(1, "Add at least one button")
    .max(MAX_PAGE_ITEMS)
    .refine((a) => new Set(a.map((i) => i.id)).size === a.length, "Button ids must be unique"),
  contact: z
    .object({
      label: z.string().trim().min(1).max(80),
      name: z.string().trim().min(1, "The contact card needs a name").max(80),
      org: z.string().trim().max(80).optional(),
      phone: z.string().trim().max(30).regex(/^[+0-9*#().\-\s]*$/, "Enter a valid phone number").optional(),
      email: z.union([z.literal(""), z.email("Enter a valid email address")]).optional(),
    })
    .optional(),
});

export const createLinkSchema = z.object({
  // Left out for a link page, which has nowhere to redirect to.
  destination: httpUrl.optional(),
  page: pageField.optional(),
  iosUrl: deepLink.optional(),
  androidUrl: deepLink.optional(),
  desktopUrl: deepLink.optional(),
  geoRules: geoRulesField.optional(),
  variants: variantsField.optional(),
  rules: rulesField.optional(),
  forwardQuery: z.boolean().optional(),
  publicStats: z.boolean().optional(),
  note: noteField.optional(),
  startsAt: isoDate.nullable().optional(),
  maxClicks: z.number().int().min(1).max(1_000_000_000).nullable().optional(),
  fallbackUrl: deepLink.optional(),
  password: linkPassword.optional(),
  slug: slugField.optional(),
  domainId: linkDomainId.optional(),
  tags: tagsField.optional(),
  expiresAt: isoDate.optional(),
  previewMode: previewMode.optional(),
  ogTitle: ogTitle.optional(),
  ogDescription: ogDescription.optional(),
  ogImage: ogImage.optional(),
  projectId: z.string().uuid().optional(),
}).refine((v) => v.destination || v.page, "Destination must be a valid http(s) URL");

export const updateLinkSchema = z.object({
  destination: httpUrl.optional(),
  page: pageField.optional(),
  iosUrl: deepLink.optional(),
  androidUrl: deepLink.optional(),
  desktopUrl: deepLink.optional(),
  geoRules: geoRulesField.optional(),
  variants: variantsField.optional(),
  rules: rulesField.optional(),
  forwardQuery: z.boolean().optional(),
  publicStats: z.boolean().optional(),
  note: noteField.optional(),
  startsAt: isoDate.nullable().optional(),
  maxClicks: z.number().int().min(1).max(1_000_000_000).nullable().optional(),
  fallbackUrl: deepLink.optional(),
  password: linkPassword.optional(),
  qrConfig: qrConfigField.optional(),
  // Editable back-half + domain. The previous (domain, slug) is retired to an
  // alias so old shared links keep redirecting.
  slug: slugField.optional(),
  domainId: linkDomainId.optional(),
  tags: tagsField.optional(),
  isActive: z.boolean().optional(),
  archived: z.boolean().optional(),
  expiresAt: isoDate.nullable().optional(),
  previewMode: previewMode.optional(),
  ogTitle: ogTitle.optional(),
  ogDescription: ogDescription.optional(),
  ogImage: ogImage.optional(),
  projectId: z.string().uuid().optional(),
});

// The same change to many links at once.
export const bulkEditSchema = z
  .object({
    ids: z.array(z.string().uuid()).min(1).max(100),
    action: z.enum(["pause", "activate", "archive", "restore", "delete", "tag", "untag", "move"]),
    tag: z.string().trim().min(1).max(40).optional(),
    projectId: z.string().uuid().optional(),
  })
  .refine((v) => !["tag", "untag"].includes(v.action) || v.tag, "Enter a tag")
  .refine((v) => v.action !== "move" || v.projectId, "Pick a project");

// Live availability check for the editor — slug within a chosen domain bucket.
export const slugCheckSchema = z.object({
  slug: z.string().trim(),
  domainId: linkDomainId.optional(),
  projectId: z.string().uuid().optional(),
});

// Bulk import: many links at once. The handler checks each row on its own, so a
// broken line in a file is reported instead of sinking the other 499.
export const importRowSchema = z.object({
  destination: httpUrl,
  slug: slugField.optional(),
  domainId: linkDomainId.optional(),
  tags: tagsField.optional(),
  note: noteField.optional(),
});
export const bulkImportSchema = z.object({
  rows: z.array(z.unknown()).min(1).max(500),
  // The whole batch lands in this project (the dashboard's selected one);
  // resolveWorkspace checks access and falls back to the default.
  projectId: z.string().uuid().optional(),
});

const projectName = z.string().trim().min(1).max(60);
const projectColor = z.union([z.literal(""), brandColor]);

export const projectCreateSchema = z.object({
  name: projectName,
  color: projectColor.optional(),
  logo: longText.nullable().optional(),
  defaultDomainId: z.string().uuid().nullable().optional(),
});

export const projectUpdateSchema = z
  .object({
    name: projectName.optional(),
    color: projectColor.optional(),
    logo: longText.nullable().optional(),
    defaultDomainId: z.string().uuid().nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "No changes provided");
