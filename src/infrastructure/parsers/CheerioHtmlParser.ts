import * as cheerio from 'cheerio';
import { HtmlParser } from '../../application/ports/HtmlParser';
import { Logger } from '../../application/ports/Logger';
import { CouponInfo, CouponMetadata, IndividualCouponInfo, ProductPage } from '../../domain/entities';
import { CouponCodeParser } from './CouponCodeParser';
import { CouponInfoParser } from './CouponInfoParser';
import { CouponMetadataParser } from './CouponMetadataParser';
import { CouponTermsParser } from './CouponTermsParser';

/**
 * Normalises an Amazon product image URL to the `._SL500_` size suffix.
 *
 * - URLs that already contain a dimension suffix (`._SX\d+_`, `._SY\d+_`, `._SL\d+_`,
 *   `._AC_\w+_`) have that suffix replaced by `._SL500_`.
 * - URLs that end with `V1_.jpg` (no dimension suffix) get `._SL500_` inserted before `.jpg`.
 * - All other URLs are returned unchanged.
 */
export function normalizeAmazonImageUrl(url: string): string {
  // Replace existing dimension suffix with ._SL500_
  const withSuffix = url.replace(/\._(?:SX\d+|SY\d+|SL\d+|AC(?:_\w+)?)_\./, '._SL500_.');
  if (withSuffix !== url) {
    return withSuffix;
  }

  // Insert ._SL500_ before .jpg when the URL ends with V1_.jpg (no suffix present)
  if (/V1_\.jpg$/i.test(url)) {
    return url.replace(/\.jpg$/i, '._SL500_.jpg');
  }

  return url;
}

/** Maps raw `productGroupID` values to PA API-style `ProductGroup.DisplayValue` labels. */
const PRODUCT_GROUP_LABELS: Record<string, string> = {
  book_display_on_website: 'Book',
  ce_display_on_website: 'Consumer Electronics',
  dvd_display_on_website: 'DVD',
  toy_display_on_website: 'Toy',
  kitchen_display_on_website: 'Kitchen',
  video_games_display_on_website: 'Video Games',
  wireless_display_on_website: 'Wireless',
  baby_product_display_on_website: 'Baby Product',
  shoes_display_on_website: 'Shoes',
  apparel_display_on_website: 'Apparel',
  beauty_display_on_website: 'Beauty',
  grocery_display_on_website: 'Grocery',
  pet_products_display_on_website: 'Pet Products',
  office_products_display_on_website: 'Office Product',
  sports_display_on_website: 'Sports',
  automotive_display_on_website: 'Automotive',
  home_display_on_website: 'Home',
  home_improvement_display_on_website: 'Home Improvement',
  digital_ebook_purchase_display_on_website: 'Digital Ebook Purchase',
  software_display_on_website: 'Software',
  musical_instruments_display_on_website: 'Musical Instruments',
  audible_display_on_website: 'Audible',
};

/**
 * Cheerio-based parser facade: coupon extraction is delegated to the dedicated coupon parsers
 * (f786); product and search extraction still live here.
 */
export class CheerioHtmlParser implements HtmlParser {
  private readonly couponCode = new CouponCodeParser();
  private readonly couponTerms = new CouponTermsParser();
  private readonly couponMetadata = new CouponMetadataParser(this.couponTerms);
  private readonly couponInfo = new CouponInfoParser(this.couponCode);

  /**
   * Thin delegate kept because the existing `coupon-code-regression` test reaches this
   * private member through a cast (tests/ must stay untouched in f786).
   */
  private extractCouponCode($: cheerio.CheerioAPI, container?: ReturnType<cheerio.CheerioAPI>): string | null {
    return this.couponCode.extractCouponCode($, container);
  }

  /**
   * Extracts coupon promotion info from a product page (PSP / BXGY).
   * See `CouponInfoParser.extractCouponInfo`.
   */
  extractCouponInfo(html: string): CouponInfo | null {
    return this.couponInfo.extractCouponInfo(html);
  }

  /**
   * Extracts an inline "individual" coupon (classic or applicable) from a product page.
   * See `CouponInfoParser.extractIndividualCouponInfo`.
   */
  extractIndividualCouponInfo(html: string): IndividualCouponInfo | null {
    return this.couponInfo.extractIndividualCouponInfo(html);
  }

  /**
   * Extracts all coupons from a product detail page.
   * See `CouponInfoParser.extractAllCoupons`.
   */
  extractAllCoupons(html: string): CouponInfo[] {
    return this.couponInfo.extractAllCoupons(html);
  }

  /**
   * Extracts the terms text from the individual coupon popover fragment.
   * See `CouponTermsParser.extractIndividualCouponTerms`.
   */
  extractIndividualCouponTerms(html: string): string | null {
    return this.couponTerms.extractIndividualCouponTerms(html);
  }

  /**
   * Extracts the expiration date (dd/MM/yyyy) from individual coupon terms text.
   * See `CouponTermsParser.extractIndividualCouponExpiration`.
   */
  extractIndividualCouponExpiration(termsText: string): string | null {
    return this.couponTerms.extractIndividualCouponExpiration(termsText);
  }

  /**
   * Extracts anti-csrftoken-a2z from a coupon page.
   * See `CouponMetadataParser.extractCsrfToken`.
   */
  extractCsrfToken(html: string): string | null {
    return this.couponMetadata.extractCsrfToken(html);
  }

  /**
   * Extracts coupon metadata (title, description, expiration) from a coupon promotion page.
   * See `CouponMetadataParser.extractCouponMetadata`.
   */
  extractCouponMetadata(html: string): CouponMetadata {
    return this.couponMetadata.extractCouponMetadata(html);
  }

  /**
   * Extracts structured product data from an Amazon product detail page.
   * Uses multiple selector fallbacks for each field to handle page layout variations.
   *
   * Populates both singular `couponInfo` (first PSP for back-compat) and plural
   * `couponInfos` (all coupons from extractAllCoupons) to support legacy and new consumers.
   *
   * OPTIMIZATION: Parses HTML only once via cheerio.load() and passes the $ instance
   * to internal extraction methods, reducing parse overhead from 3-4 to 1-2 Cheerio parses.
   */
  extractProductInfo(html: string, asin: string, url: string, logger?: Logger): ProductPage {
    const $ = cheerio.load(html);

    const title = this.extractTitle($);
    const { price, originalPrice } = this.extractPrices($, logger);
    const prime = this.extractPrime($);
    const { rating, reviewCount } = this.extractReviews($);

    // Extract all coupons (plural) using shared $ to avoid re-parsing
    const allCoupons = this.couponInfo.extractAllCouponsFromDom($);

    // Populate singular couponInfo for backward-compat using shared $
    // This avoids re-parsing the HTML that was already loaded above
    const couponInfo = this.couponInfo.extractCouponInfoFromDom($);
    const individualCouponInfo =
      couponInfo === null ? this.couponInfo.extractIndividualCouponInfoFromDom($, false) : null;
    const offerId = this.extractOfferId($);
    const { inStock, isPreOrder } = this.extractAvailability($, offerId, logger);

    // hasCoupon now reflects presence of ANY coupon (singular PSP or plural array)
    // This ensures consumers checking `if (product.hasCoupon)` won't miss individual-only coupons
    const hasCoupon = couponInfo !== null || allCoupons.length > 0;

    return {
      asin,
      title,
      price,
      originalPrice,
      prime,
      rating,
      reviewCount,
      hasCoupon,
      couponInfo,
      couponInfos: allCoupons,
      individualCouponInfo,
      url,
      offerId,
      inStock,
      imageUrl: this.extractImageUrl($),
      isPreOrder,
      format: this.extractFormat($),
      publisher: this.extractPublisher($),
      contributors: this.extractContributors($),
      productGroup: this.extractProductGroup(html),
    };
  }

  private extractTitle($: cheerio.CheerioAPI): string {
    return (
      $('#productTitle').text().trim() ||
      $('[data-automation-id="product-title"]').text().trim() ||
      $('h1.a-size-large').first().text().trim() ||
      ''
    );
  }

  private extractPrices(
    $: cheerio.CheerioAPI,
    logger?: Logger,
  ): { price: string | null; originalPrice: string | null } {
    const priceSelectors = [
      '#priceblock_ourprice',
      '#priceblock_dealprice',
      '#price_inside_buybox',
      '.a-price[data-a-color="price"] .a-offscreen',
      '.priceToPay .a-offscreen',
      '#corePrice_feature_div .a-price .a-offscreen',
      '#corePriceDisplay_desktop_feature_div .a-price:not(.a-text-price) .a-offscreen',
    ];

    let price: string | null = null;
    for (const sel of priceSelectors) {
      const val = $(sel).first().text().trim();
      if (val) {
        price = val;
        break;
      }
    }

    // Fallback: reconstruct from visible sub-elements when .a-offscreen is empty
    if (price === null) {
      const reconstructed = this.reconstructPrice($, [
        '.priceToPay',
        '#corePriceDisplay_desktop_feature_div .a-price:not(.a-text-price)',
      ]);
      price = reconstructed || null;
    }

    if (price === null) {
      logger?.warn('Price selector returned no value — product page may be missing price', {});
    }

    const originalPriceSelectors = [
      '.a-price.a-text-price .a-offscreen',
      '#priceblock_listprice',
      '#listPrice',
      '.basisPrice .a-offscreen',
    ];

    let originalPrice: string | null = null;
    for (const sel of originalPriceSelectors) {
      const val = $(sel).first().text().trim();
      if (val && val !== price) {
        originalPrice = val;
        break;
      }
    }

    return { price, originalPrice };
  }

  /**
   * Reconstructs a price string from visible `.a-price-symbol`, `.a-price-whole`,
   * and `.a-price-fraction` sub-elements. Used when `.a-offscreen` is empty.
   */
  private reconstructPrice($: cheerio.CheerioAPI, containerSelectors: string[]): string {
    for (const sel of containerSelectors) {
      const container = $(sel).first();
      if (container.length === 0) continue;

      const symbol = container.find('.a-price-symbol').first().text().trim();
      const whole = container.find('.a-price-whole').first().contents().first().text().trim();
      const fraction = container.find('.a-price-fraction').first().text().trim();

      if (whole) {
        return fraction ? `${symbol}${whole},${fraction}` : `${symbol}${whole}`;
      }
    }
    return '';
  }

  private extractPrime($: cheerio.CheerioAPI): boolean {
    if ($('.a-icon-prime').length > 0) return true;
    if ($('[data-feature-name="primeDetails"]').length > 0) return true;
    const deliveryText = $('#mir-layout-DELIVERY_BLOCK').text().toLowerCase();
    return deliveryText.includes('prime');
  }

  private extractReviews($: cheerio.CheerioAPI): { rating: number; reviewCount: number } {
    // Rating: "4.5 out of 5 stars" or "4,5 de 5 estrelas"
    let rating = 0;
    const ratingText =
      $('[data-hook="rating-out-of-text"]').text().trim() ||
      $('.a-icon-star .a-icon-alt').first().text().trim() ||
      $('i[data-hook="average-star-rating"] .a-icon-alt').first().text().trim();

    const ratingMatch = ratingText.match(/(\d[.,]\d)/);
    if (ratingMatch) {
      rating = parseFloat(ratingMatch[1].replace(',', '.'));
    }

    // Review count: "1.234 ratings" or "1.234 avaliações"
    let reviewCount = 0;
    const countText = $('[data-hook="total-review-count"]').text().trim() || $('#acrCustomerReviewText').text().trim();

    const countMatch = countText.replace(/\./g, '').match(/(\d+)/);
    if (countMatch) {
      reviewCount = parseInt(countMatch[1], 10);
    }

    return { rating, reviewCount };
  }

  private extractOfferId($: cheerio.CheerioAPI): string | undefined {
    return $('#merchantID').attr('value') || undefined;
  }

  private extractAvailability(
    $: cheerio.CheerioAPI,
    offerId: string | undefined,
    logger?: Logger,
  ): { inStock: boolean; isPreOrder: boolean } {
    const text = $('#availability .primary-availability-message').text().trim();

    const isOutOfStock =
      text.includes('Não disponível') ||
      text.includes('Indisponível') ||
      text.toLowerCase().includes('fora de estoque') ||
      text.includes('Temporariamente indisponível');

    const inStock = !!offerId && !isOutOfStock;

    const isPreOrder =
      $('.a-button-preorder').length > 0 ||
      text.toLowerCase().includes('pré-venda') ||
      text.includes('não foi lançado');

    const isKnownInStockText = text.toLowerCase().includes('em estoque') || text.toLowerCase().includes('disponível');

    if (text && !isKnownInStockText && !isOutOfStock && !isPreOrder) {
      logger?.warn('Unknown availability text', { text });
    }

    return { inStock, isPreOrder };
  }

  private extractImageUrl($: cheerio.CheerioAPI): string | undefined {
    const raw = $('#landingImage').attr('data-old-hires') || $('#landingImage').attr('src') || undefined;
    return raw ? normalizeAmazonImageUrl(raw) : undefined;
  }

  private extractFormat($: cheerio.CheerioAPI): string | undefined {
    const label = $('#tmmSwatches .swatchElement.selected [aria-label]').attr('aria-label');
    return label?.replace(/\s*Formato:$/, '').trim() || undefined;
  }

  private extractPublisher($: cheerio.CheerioAPI): string | undefined {
    return $('#rpi-attribute-book_details-publisher .rpi-attribute-value span').text().trim() || undefined;
  }

  private extractContributors($: cheerio.CheerioAPI): string[] {
    const contributors: string[] = [];

    $('#bylineInfo .author').each((_, el) => {
      const name = $(el).find('a.a-link-normal').first().text().trim();
      if (!name) return;

      contributors.push(name);
    });

    return contributors;
  }

  private extractProductGroup(html: string): string | undefined {
    const raw = html.match(/"productGroupID"\s*:\s*"([^"]+)"/)?.[1];
    if (!raw) return undefined;

    if (PRODUCT_GROUP_LABELS[raw]) return PRODUCT_GROUP_LABELS[raw];

    const stripped = raw.replace(/_display_on_website$/, '');
    return stripped
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }

  /**
   * Extracts ASINs from an Amazon search results page.
   * Selects elements with `data-component-type="s-search-result"` and reads their `data-asin`.
   */
  extractSearchResultAsins(html: string): string[] {
    const $ = cheerio.load(html);
    const asins: string[] = [];

    $('[data-component-type="s-search-result"][data-asin]').each((_, el) => {
      const asin = $(el).attr('data-asin')?.trim();
      if (asin) {
        asins.push(asin);
      }
    });

    return asins;
  }

  /**
   * Checks whether the search results page has a next page link.
   * Tries multiple selectors to handle layout variations.
   */
  hasNextSearchPage(html: string): boolean {
    const $ = cheerio.load(html);

    if ($('.s-pagination-next:not(.s-pagination-disabled)').length > 0) {
      return true;
    }

    if ($('a.s-pagination-next').length > 0) {
      return true;
    }

    if ($('li.a-last a').length > 0) {
      return true;
    }

    return false;
  }
}
