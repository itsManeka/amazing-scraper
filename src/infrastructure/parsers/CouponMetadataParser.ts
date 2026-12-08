import * as cheerio from 'cheerio';
import { CouponMetadata } from '../../domain/entities';
import { CouponTermsParser } from './CouponTermsParser';
import { normalizeText } from './normalizeText';

/**
 * Extracts the anti-csrf token and the coupon page metadata (title, description, expiration)
 * from Amazon HTML. Logic moved verbatim from CheerioHtmlParser (f786 T3).
 */
export class CouponMetadataParser {
  private readonly terms: CouponTermsParser;

  constructor(terms: CouponTermsParser = new CouponTermsParser()) {
    this.terms = terms;
  }

  /**
   * Extracts anti-csrftoken-a2z from a coupon page.
   * Strategies in priority order:
   * 1. Token inside `productInfoListParam` block (the one used for the AJAX POST)
   * 2. `<input type="hidden" name="anti-csrftoken-a2z" value="...">`
   * 3. `"anti-csrftoken-a2z" : "..."` or `'...'` (first JS match)
   * 4. `anti-csrftoken-a2z = "..."` or `'...'`
   *
   * Returns null when no strategy finds the token.
   */
  extractCsrfToken(html: string): string | null {
    const $ = cheerio.load(html);

    // Strategy 1: token inside productInfoListParam (exact context for the POST endpoint)
    const pspParamBlock = html.match(
      /productInfoListParam\s*=\s*\{[\s\S]*?["']anti-csrftoken-a2z["']\s*:\s*['"]([^'"]+)['"]/,
    );
    if (pspParamBlock?.[1]) {
      return pspParamBlock[1];
    }

    // Strategy 2: hidden input
    const inputVal = $('input[name="anti-csrftoken-a2z"]').attr('value');
    if (inputVal) {
      return inputVal;
    }

    // Strategy 3: JSON/JS assignment (single or double quotes)
    const jsonMatch = html.match(/["']anti-csrftoken-a2z["']\s*:\s*['"]([^'"]+)['"]/);
    if (jsonMatch?.[1]) {
      return jsonMatch[1];
    }

    // Strategy 4: JS-like assignment
    const jsMatch = html.match(/anti-csrftoken-a2z\s*=\s*['"]([^'"]+)['"]/);
    if (jsMatch?.[1]) {
      return jsMatch[1];
    }

    return null;
  }

  /**
   * Extracts coupon metadata (title, description, expiration) from a coupon promotion page.
   * Selectors target the Amazon PSP (Promotion Shopping Page) layout.
   * Absent fields are returned as null.
   */
  extractCouponMetadata(html: string): CouponMetadata {
    const $ = cheerio.load(html);

    const title = this.extractCouponTitle($);
    const description = this.extractCouponDescription($);
    const expiresAt = this.extractCouponExpiration($);

    return { title, description, expiresAt };
  }

  extractCouponTitle($: cheerio.CheerioAPI): string | null {
    const selectors = ['#promotionTitle h1', '#promotionTitle'];

    for (const sel of selectors) {
      const text = normalizeText($(sel).text());
      if (text) return text;
    }

    return null;
  }

  extractCouponDescription($: cheerio.CheerioAPI): string | null {
    const text = normalizeText($('#promotionSchedule').text());
    return text || null;
  }

  private extractCouponExpiration($: cheerio.CheerioAPI): string | null {
    const rawText = normalizeText($('#promotionSchedule').text());
    if (!rawText) return null;
    return this.terms.parseExpirationText(rawText);
  }
}
