import type { Lang } from "@/lib/i18n";

export const EMBED_WIDGET_PATH = "/embed/check";
export const EMBED_WIDGET_HEIGHT = 640;

export type EmbedWidgetOptions = {
  lang?: Lang | string | null;
  partner?: string | null;
};

export function normalizeEmbedLang(value: unknown): Lang {
  return value === "uz" || value === "en" || value === "ru" ? value : "ru";
}

export function sanitizePartner(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const cleaned = value
    .trim()
    .replace(/[^\p{L}\p{N}\s._-]/gu, "")
    .replace(/\s+/g, " ")
    .slice(0, 48);
  return cleaned.length > 0 ? cleaned : null;
}

export function buildEmbedWidgetPath(options: EmbedWidgetOptions = {}): string {
  const params = new URLSearchParams();
  params.set("lang", normalizeEmbedLang(options.lang));
  const partner = sanitizePartner(options.partner);
  if (partner) params.set("partner", partner);
  return `${EMBED_WIDGET_PATH}?${params.toString()}`;
}

export function buildEmbedWidgetUrl(baseUrl: string, options: EmbedWidgetOptions = {}): string {
  return new URL(buildEmbedWidgetPath(options), normalizeBaseUrl(baseUrl)).toString();
}

const EMBED_IFRAME_TITLE: Record<Lang, string> = {
  ru: "Проверка на мошенничество — Ishonch Guard",
  uz: "Firibgarlikni tekshirish — Ishonch Guard",
  en: "Ishonch Guard scam check",
};

export function buildEmbedIframeSnippet(baseUrl: string, options: EmbedWidgetOptions = {}): string {
  const src = escapeHtmlAttribute(buildEmbedWidgetUrl(baseUrl, options));
  const title = escapeHtmlAttribute(EMBED_IFRAME_TITLE[normalizeEmbedLang(options.lang)]);
  return [
    `<iframe`,
    `  src="${src}"`,
    `  title="${title}"`,
    `  width="100%"`,
    `  height="${EMBED_WIDGET_HEIGHT}"`,
    `  style="border:0;max-width:640px;width:100%;border-radius:12px;overflow:hidden;"`,
    `  loading="lazy"`,
    `  referrerpolicy="strict-origin-when-cross-origin"`,
    `></iframe>`,
  ].join("\n");
}

function normalizeBaseUrl(value: string): string {
  try {
    return new URL(value).origin;
  } catch {
    return "https://scam-guard-main-production.up.railway.app";
  }
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
