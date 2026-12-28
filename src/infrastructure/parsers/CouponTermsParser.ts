import * as cheerio from 'cheerio';
import { normalizeText } from './normalizeText';

/**
 * A `<` followed by a letter-led name ending in a character that is not space, `/` or `>` is text (e.g. `<R$50`),
 * unless a `>` comes before the next `<` or the end of the text: then it is a malformed tag (`<br_>`, `<p.x>`) that
 * the parser must remove. Escaped before parsing, so `limite <R$ 50` does not cut the rest of the terms.
 * Measured linear on repeated `<a`, `<a:`, `<a<`, `<a$` and `<a$>` input.
 */
const NON_TAG_LT = /<(?=[a-z][a-z0-9:-]*[^a-z0-9:\-\s/>][^<>]*(?:<|$))/gi;

const MONTH_MAP: Record<string, string> = {
  janeiro: '01',
  fevereiro: '02',
  março: '03',
  abril: '04',
  maio: '05',
  junho: '06',
  julho: '07',
  agosto: '08',
  setembro: '09',
  outubro: '10',
  novembro: '11',
  dezembro: '12',
};

/**
 * Extracts coupon terms text and expiration dates from Amazon HTML.
 * Logic moved verbatim from CheerioHtmlParser (f786 T2).
 */
export class CouponTermsParser {
  /**
   * Extracts the terms text from the HTML fragment returned by the
   * individual coupon popover endpoint (`/promotion/details/popup/{ID}`).
   *
   * Two shapes are supported:
   *
   * 1. Post-JS DOM: `<span id="promo_tnc_content_{ID}_{SUFFIX}">` already contains the rules text.
   * 2. Raw server response: the span is empty and the text lives inside a `<script>` that
   *    invokes `tncComponent.renderTnC({"tncSectionContentMap":{"TNC_CONTENT": "..."}})`.
   *
   * Returns null when neither shape yields text.
   *
   * The result is plain text, not HTML: entities are decoded, it can contain literal `<` and `>`,
   * and it is not safe HTML. Callers that render it must escape it.
   */
  extractIndividualCouponTerms(html: string): string | null {
    const $ = cheerio.load(html);

    const spanText = normalizeText($('[id^="promo_tnc_content_"]').first().text());
    if (spanText.length > 0) {
      return spanText;
    }

    const scriptText = this.extractTermsFromRenderTnCScript($);
    return scriptText && scriptText.length > 0 ? scriptText : null;
  }

  /**
   * Extracts the expiration date from individual coupon terms text.
   * Pattern "ate DD de MMMM de YYYY" (optionally "as HH:MM"); returns "dd/MM/yyyy" or null.
   * Rejects strings longer than 10,000 characters (ReDoS guard).
   */
  extractIndividualCouponExpiration(termsText: string): string | null {
    if (!termsText || termsText.length === 0) {
      return null;
    }

    if (termsText.length > 10_000) {
      return null;
    }

    const normalized = normalizeText(termsText);

    // "até" -> "ate", "às" -> "as" to standardise for regex
    let normalizedForRegex = normalized.replace(/até/gi, 'ate');
    normalizedForRegex = normalizedForRegex.replace(/às/gi, 'as');

    const ateMatches = normalizedForRegex.matchAll(
      /ate\s+(\d{1,2}\s+de\s+[a-zç]+\s+de\s+\d{4}(?:\s+as\s+\d{1,2}:\d{2})?)/gi,
    );

    for (const match of ateMatches) {
      if (!match[1]) continue;
      const dateFragment = match[1].trim();
      const result = this.formatPtBrDate(dateFragment);
      if (result !== null) {
        return result;
      }
    }

    return null;
  }

  /**
   * Fallback extractor for the raw popover response: reads each inline `<script>`,
   * isolates the first `tncComponent.renderTnC({...})` call and parses its JSON argument.
   * The regex runs against one script body at a time (bounded input, ReDoS hardening).
   *
   * Returns null when no script has a renderTnC call, the JSON is malformed, or
   * `tncSectionContentMap.TNC_CONTENT` is absent or empty.
   */
  extractTermsFromRenderTnCScript($: cheerio.CheerioAPI): string | null {
    const scripts = $('script')
      .map((_, el) => $(el).html() || '')
      .get();

    for (const script of scripts) {
      const match = script.match(/tncComponent\.renderTnC\(\s*(\{[\s\S]*?\})\s*\)/);
      if (!match?.[1]) continue;

      let payload: unknown;
      try {
        payload = JSON.parse(match[1]);
      } catch {
        // Malformed JSON in this script — keep searching other scripts.
        continue;
      }

      const contentMap = (payload as { tncSectionContentMap?: unknown })?.tncSectionContentMap;
      if (!contentMap || typeof contentMap !== 'object') continue;

      const raw = (contentMap as Record<string, unknown>).TNC_CONTENT;
      if (typeof raw !== 'string' || raw.length === 0) continue;

      // Amazon occasionally embeds markup (<br>, <span>, etc.) in the terms: parse it as HTML and keep only
      // the text, so attributes and comments never leak into the result and entities are decoded.
      const termsDom = cheerio.load(raw.replace(NON_TAG_LT, '&lt;'), null, false);
      termsDom('script, style, noscript, iframe, noembed, noframes, template').remove();
      const normalised = normalizeText(termsDom.root().text());
      if (normalised.length > 0) {
        return normalised;
      }
    }

    return null;
  }

  /**
   * Normalises expiration text from the Amazon PSP page into dd/MM/yyyy.
   * Extracts the end date from formats like:
   *   - "Expira em: domingo 15 de março de 2026"
   *   - "De terça-feira 3 de março de 2026 até domingo 15 de março de 2026"
   * Falls back to the raw text when the pattern is not recognised.
   */
  parseExpirationText(text: string): string {
    const ateMatch = text.match(/até\s+(.+?)$/i);
    const expiraMatch = text.match(/Expira\s+em:\s*(.+?)$/i);
    const dateFragment = ateMatch?.[1]?.trim() ?? expiraMatch?.[1]?.trim() ?? text;

    return this.formatPtBrDate(dateFragment) ?? dateFragment;
  }

  /**
   * Converts a pt-BR date fragment like "domingo 15 de março de 2026" into "15/03/2026".
   * Returns null when the fragment doesn't match the expected pattern.
   */
  formatPtBrDate(fragment: string): string | null {
    const m = fragment.match(/(\d{1,2})\s+de\s+(\S+)\s+de\s+(\d{4})/i);
    if (!m) return null;

    const day = m[1].padStart(2, '0');
    const month = MONTH_MAP[m[2].toLowerCase()];
    const year = m[3];

    if (!month) return null;
    return `${day}/${month}/${year}`;
  }
}
