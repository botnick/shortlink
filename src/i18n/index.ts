import { createElement, Fragment, type ReactNode } from "react";

/**
 * Tiny translation layer. The English text IS the key, so a missing translation
 * falls back to readable English and English visitors download no dictionary.
 *
 * The language is fixed for the lifetime of the page: `main.tsx` loads the
 * dictionary before it imports the app, which keeps `tr()` safe to call anywhere,
 * including in module-level constants. Changing language reloads the page.
 */
export const LANGUAGES = { en: "English", th: "ไทย" } as const;
export type Lang = keyof typeof LANGUAGES;

const STORAGE_KEY = "lang";

function detect(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && saved in LANGUAGES) return saved as Lang;
  } catch {
    /* storage blocked: use the browser's language */
  }
  const first = navigator.languages?.[0] ?? navigator.language ?? "";
  return first.toLowerCase().startsWith("th") ? "th" : "en";
}

export const lang: Lang = detect();
export const locale = lang === "th" ? "th-TH-u-ca-gregory" : "en-US";

let dict: Record<string, string> = {};

export async function loadLanguage(): Promise<void> {
  document.documentElement.lang = lang;
  if (lang === "th") dict = (await import("./th")).th;
}

export function setLanguage(next: Lang): void {
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    return;
  }
  window.location.reload();
}

type Value = string | number | boolean | null | undefined;
const HOLE = /\{(\d+)\}/;

/** Translate text; `{0}` is replaced by `vars[0]`. */
export function tr(key: string, vars?: Record<number, Value>): string {
  const text = dict[key] ?? key;
  if (!vars) return text;
  return text.replace(/\{(\d+)\}/g, (_, i: string) => {
    const v = vars[Number(i)];
    return v === null || v === undefined || typeof v === "boolean" ? "" : String(v);
  });
}

/** Translate a message the server wrote, including ones with a value inside
 *  ("You can keep up to 10 passkeys" matches "You can keep up to {0} passkeys"). */
export function trServer(message: string): string {
  const exact = dict[message];
  if (exact) return exact;
  for (const key in dict) {
    const at = key.indexOf("{0}");
    // Skip keys that are nearly all placeholder: they would match anything.
    if (at < 0 || key.length < 11 || key.includes("{1}")) continue;
    const head = key.slice(0, at);
    const tail = key.slice(at + 3);
    if (message.length > head.length + tail.length && message.startsWith(head) && message.endsWith(tail)) {
      const value = message.slice(head.length, message.length - tail.length);
      return dict[key].replace("{0}", dict[value] ?? value);
    }
  }
  return message;
}

/** Like `tr`, for text with elements inside it (links, bold, code). */
export function trx(key: string, vars: Record<number, ReactNode>): ReactNode {
  const parts = (dict[key] ?? key).split(HOLE);
  return createElement(
    Fragment,
    null,
    ...parts.map((part, i) => (i % 2 ? vars[Number(part)] : part)),
  );
}
