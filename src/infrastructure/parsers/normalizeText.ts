/**
 * Normalises text extracted from Amazon HTML: replaces non-breaking spaces
 * (code point 0xa0 and the nbsp HTML entity) with regular spaces and trims.
 * This is required because JS `\s` does not match the non-breaking space, so
 * regexes like `até\s+` would fail silently when Amazon inserts them.
 */
export function normalizeText(text: string): string {
  return text.replace(/\xa0/g, ' ').trim();
}
