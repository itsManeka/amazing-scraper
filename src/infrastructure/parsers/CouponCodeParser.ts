import * as cheerio from 'cheerio';
import { CouponInfo } from '../../domain/entities';

/**
 * Extracts coupon codes from Amazon product HTML and parses PSP coupon hrefs.
 * Logic moved verbatim from CheerioHtmlParser (f786 T1).
 */
export class CouponCodeParser {
  /**
   * Extracts a coupon code from the product page text.
   * Looks for patterns like "com o cupom FJOVKLWWIZXM", "cupom FJOVKLWWIZXM", or "Insira o código GEEK15"
   * in coupon-related elements and their surrounding context.
   *
   * When a container is provided, searches only within that container (no global fallback).
   * When container is omitted, uses the original global fallback for backward compatibility.
   */
  extractCouponCode($: cheerio.CheerioAPI, container?: ReturnType<cheerio.CheerioAPI>): string | null {
    // Selectors likely to contain coupon text on Amazon product pages
    const selectors = [
      '[id*="coupon"]',
      '[id*="Coupon"]',
      'a[href*="/promotion/psp/"]',
      '#promoPriceBlockMessage_feature_div',
      '#vpcButton',
    ];

    // If container is provided, search only within that container
    if (container && container.length > 0) {
      // For scoped extraction (e.g., Pattern 5 PSP fallback), search ONLY within this container
      // Do NOT use the global fallback (#centerCol, #apex_desktop, etc.)
      // This ensures that we do not pick up codes from sibling coupon containers.

      // First: direct text content from immediate children (not recursive descent on nested coupons)
      const directChildren = container.children();
      for (let i = 0; i < directChildren.length; i++) {
        const child = directChildren.eq(i);
        // Skip nested PromotionsDiscovery containers entirely
        if (child.is('[data-csa-c-owner="PromotionsDiscovery"]')) {
          continue;
        }
        const text = child.text();
        const code = this.matchCouponCode(text);
        if (code) return code;
      }

      // Second: search for specific element patterns that usually contain coupon text
      // but explicitly exclude any nested [data-csa-c-owner] containers
      const couponPatterns = ['[id*="coupon"]', '[id*="promo"]', '[class*="cupom"]', '[class*="promo"]'];

      for (const pattern of couponPatterns) {
        const matches = container.find(pattern);
        for (let i = 0; i < matches.length; i++) {
          const el = matches.eq(i);
          // Skip nested coupon containers
          if (el.is('[data-csa-c-owner="PromotionsDiscovery"]')) {
            continue;
          }
          const text = el.text();
          const code = this.matchCouponCode(text);
          if (code) return code;
        }
      }

      // No code found in scoped container
      return null;
    }

    // Original behavior when no container is provided (backward compatibility)
    // Search in element text and parent containers
    for (const sel of selectors) {
      const elements = $(sel);
      for (let i = 0; i < elements.length; i++) {
        const el = elements.eq(i);
        // Check the element and its parent for coupon code text
        const textsToCheck = [el.text(), el.parent().text(), el.closest('div').text()];

        for (const text of textsToCheck) {
          const code = this.matchCouponCode(text);
          if (code) return code;
        }
      }
    }

    // Fallback: scan restricted containers (exclude ads/feedback widgets outside coupon area)
    const fallbackText = ['#centerCol', '#apex_desktop', '#promoPriceBlockMessage_feature_div']
      .map((sel) => $(sel).text())
      .join(' ');
    if (fallbackText.trim().length > 0) {
      return this.matchCouponCode(fallbackText);
    }

    return null;
  }

  /**
   * Matches a coupon code from text using known Brazilian Amazon patterns.
   * Returns the code in uppercase, or null if no match.
   */
  matchCouponCode(text: string): string | null {
    // Pattern: "com o cupom XXXX" (most common)
    const withCupom = text.match(/com o cupom\s+([A-Z0-9]{6,20})/i);
    if (withCupom?.[1]) return withCupom[1].toUpperCase();

    // Pattern: "cupom XXXX" / "cupom: XXXX" (shorter variant; ":" optional).
    // Restrict the gap to inline spaces/tabs (no newlines) so a distant "Aplicar"
    // sibling does not get captured when text() spans multiple elements.
    const shortCupom = text.match(/cupom[:\s][ \t]{0,3}([A-Z0-9]{6,20})/i);
    if (shortCupom?.[1]) return shortCupom[1].toUpperCase();

    // Pattern: "coupon XXXX" (English variant)
    const coupon = text.match(/coupon\s+([A-Z0-9]{6,20})/i);
    if (coupon?.[1]) return coupon[1].toUpperCase();

    // Pattern: "Insira o codigo XXXX" (PSP coupon block variant)
    const insiraOCodigo = text.match(/Insira\s+o\s+c[óo]digo\s+([A-Z0-9]{4,20})/i);
    if (insiraOCodigo?.[1]) return insiraOCodigo[1].toUpperCase();

    return null;
  }

  /**
   * Parses a PSP coupon href (`/promotion/psp/{ID}?redirectAsin=...`) into CouponInfo.
   * couponCode is always null here; the caller fills it from extractCouponCode.
   * Returns null when the href is not a PSP link.
   */
  parseCouponHref(href: string): CouponInfo | null {
    try {
      const fullUrl = href.startsWith('http') ? new URL(href) : new URL(href, 'https://www.amazon.com.br');

      const pathParts = fullUrl.pathname.split('/');
      const pspIndex = pathParts.indexOf('psp');
      if (pspIndex === -1 || pspIndex + 1 >= pathParts.length) {
        return null;
      }

      const promotionId = pathParts[pspIndex + 1];
      const redirectAsin = fullUrl.searchParams.get('redirectAsin') ?? '';
      const redirectMerchantId = fullUrl.searchParams.get('redirectMerchantId') ?? '';

      if (!promotionId) {
        return null;
      }

      return {
        promotionId,
        redirectAsin,
        redirectMerchantId,
        promotionMerchantId: redirectMerchantId,
        couponCode: null,
      };
    } catch {
      return null;
    }
  }
}
