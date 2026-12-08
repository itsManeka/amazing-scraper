import * as cheerio from 'cheerio';
import { CouponInfo, IndividualCouponInfo } from '../../domain/entities';
import { CouponCodeParser } from './CouponCodeParser';
import { IndividualCouponParser } from './IndividualCouponParser';
import { normalizeText } from './normalizeText';

type Container = ReturnType<cheerio.CheerioAPI>;

/**
 * Extracts coupons (PSP, BXGY, individual and applicable) from Amazon product HTML.
 * List/PSP/BXGY logic moved verbatim from CheerioHtmlParser (f786 T4); the individual coupon
 * logic lives in IndividualCouponParser (f787 T1) and is reached through delegates here.
 * `extractIndividualCouponInfo` stays here because it needs `extractCouponInfoFromDom`
 * for the PSP-precedence flag.
 *
 * The `...FromDom` methods take an already-loaded Cheerio API (script/style already removed
 * by the caller) so extractProductInfo can avoid re-parsing the HTML.
 */
export class CouponInfoParser {
  readonly code: CouponCodeParser;
  readonly individual: IndividualCouponParser;

  constructor(
    code: CouponCodeParser = new CouponCodeParser(),
    individual: IndividualCouponParser = new IndividualCouponParser(code),
  ) {
    this.code = code;
    this.individual = individual;
  }

  /**
   * Internal variant of extractAllCoupons that accepts pre-parsed Cheerio API.
   * Classifies each PromotionsDiscovery container as PSP, individual (classic) or applicable.
   */
  extractAllCouponsFromDom($: cheerio.CheerioAPI): CouponInfo[] {
    const results: CouponInfo[] = [];

    // Pre-compute applicable promotion IDs (skip these in PSP detection)
    const applicablePromotionIds = new Set<string>();
    $('[data-csa-c-owner="PromotionsDiscovery"][data-csa-c-item-id*="amzn1.promotion."]').each((_, el) => {
      const itemId = $(el).attr('data-csa-c-item-id') ?? '';
      const promotionMatch = itemId.match(/amzn1\.promotion\.([A-Z0-9]+)/);
      if (promotionMatch) {
        const promotionId = promotionMatch[1];
        const elementHtml = $(el).html() ?? '';
        if (elementHtml.includes(`/promotion/psp/${promotionId}`)) {
          const containerText = $(el).clone().find('style, script').remove().end().text();
          const normalizedText = normalizeText(containerText);
          const isApplicablePattern = /Aplicar\s+cupom\s+de\s+\d{1,2}%/i.test(normalizedText);
          if (isApplicablePattern) {
            applicablePromotionIds.add(promotionId);
          }
        }
      }
    });

    // Main loop: iterate all PromotionsDiscovery containers
    $('[data-csa-c-owner="PromotionsDiscovery"][data-csa-c-item-id*="amzn1.promotion."]').each((_, el) => {
      const itemId = $(el).attr('data-csa-c-item-id') ?? '';
      const promotionMatch = itemId.match(/amzn1\.promotion\.([A-Z0-9]+)/);
      if (!promotionMatch) return; // Skip if no promotionId

      const promotionId = promotionMatch[1];
      const container = $(el);
      const containerHtml = container.html() ?? '';

      // ========== PSP DETECTION (via container-scoped /promotion/psp/ link) ==========
      if (containerHtml.includes(`/promotion/psp/${promotionId}`) && !applicablePromotionIds.has(promotionId)) {
        const couponCode = this.code.extractCouponCode($, container);
        const couponInfo: CouponInfo = {
          promotionId,
          redirectAsin: '',
          redirectMerchantId: '',
          promotionMerchantId: '',
          couponCode,
        };
        results.push(couponInfo);
        return; // Move to next container
      }

      // ========== INDIVIDUAL COUPON DETECTION ==========
      // Extract inline coupon text (classic "Insira o código" or applicable "Aplicar cupom de X%")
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

      // Try classic individual coupon pattern: "Insira o código X"
      const codeMatch =
        rawMessageText.match(/Insira\s+o\s+c[óo]digo\s+([A-Z0-9]{4,20})/i) ??
        rawMessageText.match(/cupom:\s*([A-Z0-9]{4,20})/i);
      const couponCode = codeMatch?.[1]?.toUpperCase() ?? null;

      if (couponCode) {
        // Classic individual coupon detected — extract full metadata from this container
        const metadata = this.extractIndividualMetadataFromContainer($, container);
        const couponInfo: CouponInfo = {
          promotionId,
          couponCode,
          redirectAsin: '',
          redirectMerchantId: '',
          promotionMerchantId: '',
          isIndividual: true,
          discountText: metadata?.discountText ?? null,
          description: metadata?.description ?? null,
          termsUrl: metadata?.termsUrl ?? null,
        };
        results.push(couponInfo);
        return;
      }

      // Try applicable pattern: "Aplicar cupom de X%"
      const applicableMatch = rawMessageText.match(/Aplicar\s+cupom\s+de\s+(\d{1,2})%/i);
      if (applicableMatch) {
        const discountPercent = Number(applicableMatch[1]);

        // Extract participatingProductsUrl: href of "Ver Itens Participantes" link
        let participatingProductsUrl: string | null = null;
        const participatingLink = container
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

        // Extract description and termsUrl using the helper
        const metadata = this.extractIndividualMetadataFromContainer($, container);

        const couponInfo: CouponInfo = {
          promotionId,
          couponCode: null,
          redirectAsin: '',
          redirectMerchantId: '',
          promotionMerchantId: '',
          isApplicable: true,
          discountPercent,
          participatingProductsUrl,
          description: metadata?.description ?? null,
          termsUrl: metadata?.termsUrl ?? null,
        };
        results.push(couponInfo);
        return;
      }

      // No clear coupon signal — skip this container
    });

    return results;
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
    return this.individual.extractIndividualMetadataFromContainer($, container);
  }

  /**
   * Internal variant of extractCouponInfo that accepts pre-parsed Cheerio API.
   * Tries 5 patterns in order (PSP anchor, coupon-id anchor, keyword anchor, BXGY link,
   * PSP-in-JSON fallback inside PromotionsDiscovery).
   */
  extractCouponInfoFromDom($: cheerio.CheerioAPI): CouponInfo | null {
    let couponHref: string | null = null;

    // CRITICAL PRECEDENCE CHECK (applies before Patterns 1-4):
    // If there's a /promotion/psp/ link INSIDE a PromotionsDiscovery container with
    // "Aplicar cupom de X%", it's an applicable coupon, not a PSP.
    const applicablePromotionIds = new Set<string>();
    $('[data-csa-c-owner="PromotionsDiscovery"]').each((_, el) => {
      const itemId = $(el).attr('data-csa-c-item-id') ?? '';
      const promotionMatch = itemId.match(/amzn1\.promotion\.([A-Z0-9]+)/);
      if (promotionMatch) {
        const promotionId = promotionMatch[1];
        const elementHtml = $(el).html() ?? '';
        if (elementHtml.includes(`/promotion/psp/${promotionId}`)) {
          const containerText = $(el).clone().find('style, script').remove().end().text();
          const normalizedText = normalizeText(containerText);
          const isApplicablePattern = /Aplicar\s+cupom\s+de\s+\d{1,2}%/i.test(normalizedText);
          if (isApplicablePattern) {
            applicablePromotionIds.add(promotionId);
          }
        }
      }
    });

    // Pattern 1: <a href="/promotion/psp/..."> — but skip if it's an applicable coupon
    $('a[href*="/promotion/psp/"]').each((_, el) => {
      if (!couponHref) {
        const href = $(el).attr('href') ?? null;
        if (href) {
          const promotionMatch = href.match(/\/promotion\/psp\/([A-Z0-9]+)/);
          const promotionId = promotionMatch?.[1];
          if (promotionId && !applicablePromotionIds.has(promotionId)) {
            couponHref = href;
          }
        }
      }
    });

    // Pattern 2: elements with id containing "coupon" → find child anchor
    if (!couponHref) {
      $('[id*="coupon"] a, [id*="Coupon"] a').each((_, el) => {
        if (!couponHref) {
          const href = $(el).attr('href') ?? '';
          if (href.includes('/promotion/psp/')) {
            const promotionMatch = href.match(/\/promotion\/psp\/([A-Z0-9]+)/);
            const promotionId = promotionMatch?.[1];
            if (promotionId && !applicablePromotionIds.has(promotionId)) {
              couponHref = href;
            }
          }
        }
      });
    }

    // Pattern 3: anchor text containing coupon keywords
    if (!couponHref) {
      $('a').each((_, el) => {
        if (!couponHref) {
          const text = $(el).text().toLowerCase();
          if (text.includes('cupom') || text.includes('coupon') || text.includes('clique para aplicar')) {
            const href = $(el).attr('href') ?? '';
            if (href.includes('/promotion/psp/')) {
              const promotionMatch = href.match(/\/promotion\/psp\/([A-Z0-9]+)/);
              const promotionId = promotionMatch?.[1];
              if (promotionId && !applicablePromotionIds.has(promotionId)) {
                couponHref = href;
              }
            }
          }
        }
      });
    }

    // Pattern 4: BXGY (buy-x-get-y) link with /fmc/xb-store/buy-x-get-y
    // Restricted to #promoPriceBlockMessage_feature_div or [data-csa-c-owner="PromotionsDiscovery"]
    // so we do not pick up unrelated BXGY links elsewhere on the page.
    let bxgyInfo: CouponInfo | null = null;
    if (!couponHref) {
      const bxgyDomainPattern = /^(https?:\/\/(www\.)?amazon\.com\.br)?\/fmc\/xb-store\/buy-x-get-y\?/;
      const bxgySelector =
        '#promoPriceBlockMessage_feature_div a[href*="/fmc/xb-store/buy-x-get-y"], ' +
        '[data-csa-c-owner="PromotionsDiscovery"] a[href*="/fmc/xb-store/buy-x-get-y"]';
      $(bxgySelector).each((_, el) => {
        if (bxgyInfo) return;
        const href = $(el).attr('href') ?? '';
        if (!bxgyDomainPattern.test(href)) return;

        const url = new URL(href.startsWith('http') ? href : `https://www.amazon.com.br${href}`);
        const promotionId = url.searchParams.get('promotionId');
        if (!promotionId || !/^[A-Z0-9]+$/.test(promotionId)) return;

        const redirectAsin = url.searchParams.get('redirectAsin') ?? '';
        const redirectMerchantId = url.searchParams.get('redirectMerchantId') ?? '';
        bxgyInfo = {
          promotionId,
          redirectAsin,
          redirectMerchantId,
          promotionMerchantId: redirectMerchantId,
          couponCode: null,
        };
      });
      if (bxgyInfo) {
        return bxgyInfo;
      }
    }

    // Pattern 5: Fallback for BXGY — /promotion/psp/ serialized in JSON within PromotionsDiscovery
    // + amzn1.promotion ID in data-csa-c-item-id. Applicable coupons are already filtered out.
    if (!couponHref) {
      let fallbackInfo: CouponInfo | null = null;
      let fallbackContainer: Container | undefined;
      $('[data-csa-c-owner="PromotionsDiscovery"]').each((_, el) => {
        if (fallbackInfo) return;

        const itemId = $(el).attr('data-csa-c-item-id') ?? '';
        const promotionMatch = itemId.match(/amzn1\.promotion\.([A-Z0-9]+)/);
        if (!promotionMatch) return;

        const promotionId = promotionMatch[1];

        // Skip if this is an applicable coupon (filtered above)
        if (applicablePromotionIds.has(promotionId)) return;

        // Look for /promotion/psp/{ID} anywhere in the element HTML
        const elementHtml = $(el).html() ?? '';
        if (elementHtml.includes(`/promotion/psp/${promotionId}`)) {
          // Extract redirectAsin from ASIN in data-csa-c-item-id (format: amzn1.asin.{ASIN}:...)
          const asinMatch = itemId.match(/amzn1\.asin\.([A-Z0-9]+)/);
          const redirectAsin = asinMatch?.[1] ?? '';
          const redirectMerchantId = '';

          fallbackInfo = {
            promotionId,
            redirectAsin,
            redirectMerchantId,
            promotionMerchantId: redirectMerchantId,
            couponCode: null,
          };
          // Store the container element (the DOM node) for scoped coupon code extraction
          fallbackContainer = $(el);
        }
      });
      if (fallbackInfo) {
        // FORCE: only use container-scoped extraction, never fall back to global
        const couponCode = fallbackContainer ? this.code.extractCouponCode($, fallbackContainer) : null;
        (fallbackInfo as CouponInfo).couponCode = couponCode;
        return fallbackInfo;
      }
    }

    if (!couponHref) {
      return null;
    }

    // Derive scoped container from couponHref to prevent cross-coupon code leak (f07)
    let scopedContainer: Container | undefined;
    const hrefPromotionMatch = (couponHref as string).match(/\/promotion\/psp\/([A-Z0-9]+)/);
    const hrefPromotionId = hrefPromotionMatch?.[1];
    if (hrefPromotionId) {
      const candidate = $(`[data-csa-c-item-id*="amzn1.promotion.${hrefPromotionId}"]`)
        .first()
        .closest('[data-csa-c-owner="PromotionsDiscovery"]');
      if (candidate.length > 0) {
        scopedContainer = candidate;
      }
    }

    const couponCode = this.code.extractCouponCode($, scopedContainer);
    const info = this.code.parseCouponHref(couponHref);
    if (info) {
      info.couponCode = couponCode;
    }
    return info;
  }

  /**
   * Extracts coupon promotion info from a product page (PSP / BXGY).
   * Parses HTML once and delegates to extractCouponInfoFromDom.
   */
  extractCouponInfo(html: string): CouponInfo | null {
    const $ = cheerio.load(html);

    // Strip <script>/<style> from the local DOM before any text() extraction so
    // inline JS comments do not leak into the coupon-code regex.
    $('script, style').remove();

    return this.extractCouponInfoFromDom($);
  }

  /**
   * Internal variant of extractIndividualCouponInfo that accepts pre-parsed Cheerio API.
   * Returns null when a PSP coupon was already found (PSP takes precedence).
   */
  extractIndividualCouponInfoFromDom(
    $: cheerio.CheerioAPI,
    couponInfoAlreadyFound: boolean,
  ): IndividualCouponInfo | null {
    return this.individual.extractIndividualCouponInfoFromDom($, couponInfoAlreadyFound);
  }

  /**
   * Extracts an inline "individual" coupon from a product detail page: classic flow
   * ("Insira o código X" / "cupom: X") or applicable flow ("Aplicar cupom de X%").
   * Returns null when the page already contains a PSP-style coupon (PSP takes precedence).
   */
  extractIndividualCouponInfo(html: string): IndividualCouponInfo | null {
    const $ = cheerio.load(html);

    // Strip <script>/<style> from the local DOM before any text() extraction
    $('script, style').remove();

    // Check if PSP coupon is present (same logic as extractCouponInfoFromDom's early priority check)
    const couponInfoFound = this.extractCouponInfoFromDom($) !== null;

    return this.extractIndividualCouponInfoFromDom($, couponInfoFound);
  }

  /**
   * Extracts all coupons from a product detail page by iterating over PromotionsDiscovery
   * containers and classifying each as PSP, individual (classic), or applicable.
   * Parses HTML once and delegates to extractAllCouponsFromDom.
   */
  extractAllCoupons(html: string): CouponInfo[] {
    const $ = cheerio.load(html);

    // Strip <script>/<style> early to prevent text() leakage
    $('script, style').remove();

    return this.extractAllCouponsFromDom($);
  }
}
