// Text helpers. Everything read from listings, emails and forms is data.

const ENT: Record<string, string> = {
  "&nbsp;": " ", "&#39;": "'", "&rsquo;": "'", "&lsquo;": "'", "&apos;": "'",
  "&quot;": '"', "&ldquo;": '"', "&rdquo;": '"', "&ndash;": "-", "&mdash;": "-",
  "&bull;": "*", "&lt;": "<", "&gt;": ">", "&amp;": "&",
};

export function decodeEntities(s: string): string {
  return (s || "")
    .replace(/&(nbsp|#39|rsquo|lsquo|apos|quot|ldquo|rdquo|ndash|mdash|bull|lt|gt);/g, (m) => ENT[m] ?? m)
    .replace(/&amp;/g, "&")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)));
}

// Greenhouse HTML-escapes bodies: decode, strip, decode, strip.
export function stripHtml(h: string | null | undefined): string {
  let t = decodeEntities(h || "");
  t = t.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ");
  t = t.replace(/<(?:br|\/p|\/div|\/li|\/h[1-6]|\/tr)[^>]*>/gi, " \n");
  t = t.replace(/<[^>]+>/g, " ");
  t = decodeEntities(t);
  t = t.replace(/<[^>]+>/g, " ");
  // Remove zero-width and bidi control characters that can hide text.
  t = t.replace(/[​-‏‪-‮⁠-⁤﻿]/g, "");
  return t.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function excerpt(s: string, max = 280): string {
  const t = stripHtml(s).replace(/\s+/g, " ").trim();
  return t.length <= max ? t : t.slice(0, max - 1).trimEnd() + "…";
}

// Flags text that tries to give instructions to an AI. Detection only: the
// text is still stored and treated as data, never acted on.
const INJECTION = [
  /ignore (all |any )?(previous|prior|above) (instructions|prompts)/i,
  /\b(system|assistant)\s*(prompt|message)?\s*:/i,
  /you are (now )?(an? )?(ai|assistant|language model|claude|chatgpt)/i,
  /\b(mark|set|change)\b.{0,40}\b(status|ranking|score|priority)\b/i,
  /\bdisregard\b.{0,30}\binstructions\b/i,
  /<\s*\/?\s*(instructions?|system)\s*>/i,
];
export function looksLikeInjection(s: string): boolean {
  return INJECTION.some((r) => r.test(s || ""));
}
