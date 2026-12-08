import * as cheerio from 'cheerio';
import { IndividualCouponInfo } from '../../domain/entities';
import { CouponCodeParser } from './CouponCodeParser';
import { normalizeText } from './normalizeText';

type Container = ReturnType<cheerio.CheerioAPI>;

/**
 * Extracts the "individual" coupon (classic "Insira o código X" or applicable "Aplicar cupom de X%")
 * and the container metadata helper used by the coupon list parser.
 * Logic moved verbatim from CouponInfoParser (f787 T1).
 *
 * The PSP precedence decision (`couponInfoAlreadyFound`) is computed by the caller
 * (CouponInfoParser), so this parser has no dependency on the list/PSP parsing.
 */
export class IndividualCouponParser {
  readonly code: CouponCodeParser;

  constructor(code: CouponCodeParser = new CouponCodeParser()) {
    this.code = code;
  }

  /**
   * Helper: Extracts individual coupon metadata (discountText, description, termsUrl)
   * from a specific container element (already a Cheerio selection).
   * Returns null if extraction fails.
   */
  extractIndividualMetadataFromContainer(
    $: cheerio.CheerioAPI,
    container: Container,
  ): { discountText: string | null; description: string | null; termsUrl: string | null } | null {
    try {
      // 1. discountText: badge element (label) adjacent to promoMessageCXCW
      const rawDiscountText =
        normalizeText(container.find('label').first().text()) ||
        normalizeText(container.find('.recommended-discovery').first().text()) ||
        null;
      const discountText = rawDiscountText && rawDiscountText.length > 0 ? rawDiscountText : null;

      // 2. Clean description from the inline promo message
      const promoMessageEl = container.find('[id^="promoMessageCXCW"]').first();
      const couponTextEl = container.find('[id^="couponText"]').first();
      let promoMessageText: string;
      if (promoMessageEl.length > 0) {
        promoMessageText = promoMessageEl.clone().find('style, script').remove().end().text();
      } else if (couponTextEl.length > 0) {
        promoMessageText = couponTextEl.clone().find('style, script').remove().end().text();
      } else {
        promoMessageText = container.clone().find('style, script').remove().end().text();
      }
      const rawMessageText = normalizeText(promoMessageText);
      const cleanedMessage = rawMessageText
        .replace(/^\s*off\.\s*/i, '')
        .replace(/\s+\|\s*Ver\s+Itens\s+Participantes\s*/i, '')
        .replace(/\s*Termos\s*$/, '')
        .trim();
      const description = cleanedMessage.length > 0 ? cleanedMessage : null;

      // 3. termsUrl: parse JSON in data-a-modal
      let termsUrl: string | null = null;
      const modalAttr = container.find('[data-a-modal]').first().attr('data-a-modal');
      if (modalAttr) {
        try {
          const parsed = JSON.parse(modalAttr) as { url?: unknown };
          if (typeof parsed.url === 'string' && parsed.url.length > 0) {
            termsUrl = parsed.url;
          }
        } catch {
          // Malformed JSON — fall back to null
        }
      }

      return { discountText, description, termsUrl };
    } catch {
      // Defensive: if any extraction fails, return null
      return null;
    }
  }

  /**
   * Internal variant of extractIndividualCouponInfo that accepts pre-parsed Cheerio API.
   * Returns null when a PSP coupon was already found (PSP takes precedence).
   */
  extractIndividualCouponInfoFromDom(
    $: cheerio.CheerioAPI,
    couponInfoAlreadyFound: boolean,
  ): IndividualCouponInfo | null {
    // Prioritise PSP coupons — individual detection only applies when the
    // product page has no /promotion/psp/ link.
    if (couponInfoAlreadyFound) {
      return null;
    }

    let result: IndividualCouponInfo | null = null;

    $('[data-csa-c-owner="PromotionsDiscovery"][data-csa-c-item-id*="amzn1.promotion."]').each((_, el) => {
      if (result) return;

      const itemId = $(el).attr('data-csa-c-item-id') ?? '';
      const promotionMatch = itemId.match(/amzn1\.promotion\.([A-Z0-9]+)/);
      if (!promotionMatch) return;

      const promotionId = promotionMatch[1];

      // 1. discountText: badge element (label) adjacent to promoMessageCXCW
      const rawDiscountText =
        normalizeText($(el).find('label').first().text()) ||
        normalizeText($(el).find('.recommended-discovery').first().text()) ||
        null;
      const discountText = rawDiscountText && rawDiscountText.length > 0 ? rawDiscountText : null;

      // 2. Coupon code and cleaned description from the inline promo message
      // Clone the element and remove <style>/<script> before calling .text() to prevent
      // CSS rules injected by Amazon from leaking into the description text.
      const promoMessageEl = $(el).find('[id^="promoMessageCXCW"]').first();
      const couponTextEl = $(el).find('[id^="couponText"]').first(); // Applicable pattern fallback
      let promoMessageText: string;
      if (promoMessageEl.length > 0) {
        promoMessageText = promoMessageEl.clone().find('style, script').remove().end().text();
      } else if (couponTextEl.length > 0) {
        promoMessageText = couponTextEl.clone().find('style, script').remove().end().text();
      } else {
        promoMessageText = $(el).clone().find('style, script').remove().end().text();
      }
      const rawMessageText = normalizeText(promoMessageText);
      const codeMatch =
        rawMessageText.match(/Insira\s+o\s+c[óo]digo\s+([A-Z0-9]{4,20})/i) ??
        rawMessageText.match(/cupom:\s*([A-Z0-9]{4,20})/i);
      const couponCode = codeMatch?.[1]?.toUpperCase() ?? null;

      // Remove leading "off." prefix and trailing "Termos" from description
      // Also remove "Ver Itens Participantes" and trailing pipe for applicable coupons
      const cleanedMessage = rawMessageText
        .replace(/^\s*off\.\s*/i, '')
        .replace(/\s+\|\s*Ver\s+Itens\s+Participantes\s*/i, '')
        .replace(/\s*Termos\s*$/, '')
        .trim();
      const description = cleanedMessage.length > 0 ? cleanedMessage : null;

      // termsUrl: parse JSON in data-a-modal of the declarative wrapper.
      let termsUrl: string | null = null;
      const modalAttr = $(el).find('[data-a-modal]').first().attr('data-a-modal');
      if (modalAttr) {
        try {
          const parsed = JSON.parse(modalAttr) as { url?: unknown };
          if (typeof parsed.url === 'string' && parsed.url.length > 0) {
            termsUrl = parsed.url;
          }
        } catch {
          // Malformed JSON — fall back to null; terms are optional.
        }
      }

      // ===== CLASSIC FLOW: "Insira o código X" / "cupom: X" =====
      if (couponCode) {
        result = {
          promotionId,
          couponCode,
          discountText,
          description,
          termsUrl,
          isIndividual: true,
        };
        return;
      }

      // ===== APPLICABLE FLOW: "Aplicar cupom de X%" =====
      const applicableMatch = rawMessageText.match(/Aplicar\s+cupom\s+de\s+(\d{1,2})%/i);
      if (applicableMatch) {
        const discountPercent = Number(applicableMatch[1]);

        // Extract participatingProductsUrl: href of "Ver Itens Participantes" link
        let participatingProductsUrl: string | null = null;
        const participatingLink = $(el)
          .find('a')
          .filter((_, linkEl) => {
            const linkText = normalizeText($(linkEl).text());
            return /Ver\s+Itens\s+Participantes/i.test(linkText);
          })
          .first();
        if (participatingLink.length > 0) {
          const href = participatingLink.attr('href');
          if (href && href.length > 0) {
            participatingProductsUrl = href;
          }
        }

        result = {
          promotionId,
          couponCode: null,
          discountText: null,
          description: cleanedMessage.length > 0 ? cleanedMessage : null,
          termsUrl,
          isIndividual: true,
          isApplicable: true,
          participatingProductsUrl,
          discountPercent,
        };
        return;
      }

      // Filter out informative promotions (e.g., pre-order guarantees) that lack coupon signals:
      // couponCode, discountText or the promoMessageCXCW element must be present.
      const hasPromoMessage = promoMessageEl.length > 0;
      if (!couponCode && !discountText && !hasPromoMessage) {
        return;
      }

      // Fallback: signals detected but no coupon code — return a partial result.
      result = {
        promotionId,
        couponCode,
        discountText,
        description,
        termsUrl,
        isIndividual: true,
      };
    });

    return result;
  }

  /**
   * Extracts an inline "individual" coupon from a product detail page: classic flow
   * ("Insira o código X" / "cupom: X") or applicable flow ("Aplicar cupom de X%").
   * `couponInfoAlreadyFound` is the PSP-precedence flag computed by the caller; true returns null.
   */
  extractIndividualCouponInfo(html: string, couponInfoAlreadyFound: boolean): IndividualCouponInfo | null {
    const $ = cheerio.load(html);

    // Strip <script>/<style> from the local DOM before any text() extraction
    $('script, style').remove();

    return this.extractIndividualCouponInfoFromDom($, couponInfoAlreadyFound);
  }
}
