import * as cheerio from 'cheerio';
import { HtmlParser } from '../../application/ports/HtmlParser';
import { Logger } from '../../application/ports/Logger';
import { CouponInfo, CouponMetadata, IndividualCouponInfo, ProductPage } from '../../domain/entities';
import { CouponCodeParser } from './CouponCodeParser';
import { CouponInfoParser } from './CouponInfoParser';
import { CouponMetadataParser } from './CouponMetadataParser';
import { CouponTermsParser } from './CouponTermsParser';
import { OfferAvailabilityParser } from './OfferAvailabilityParser';
import { PriceParser } from './PriceParser';
import { ProductMetadataParser } from './ProductMetadataParser';
import { SearchResultParser } from './SearchResultParser';

export { normalizeAmazonImageUrl } from './normalizeAmazonImageUrl';

/**
 * Cheerio-based parser facade: every extraction is delegated to a dedicated parser
 * (coupons in f786; price, availability, product metadata and search in f787). Only the
 * product page orchestration (single `cheerio.load`) lives here.
 */
export class CheerioHtmlParser implements HtmlParser {
  private readonly couponCode = new CouponCodeParser();
  private readonly couponTerms = new CouponTermsParser();
  private readonly couponMetadata = new CouponMetadataParser(this.couponTerms);
  private readonly couponInfo = new CouponInfoParser(this.couponCode);
  private readonly price = new PriceParser();
  private readonly offerAvailability = new OfferAvailabilityParser();
  private readonly productMetadata = new ProductMetadataParser();
  private readonly searchResult = new SearchResultParser();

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
   * to the delegated parsers, reducing parse overhead from 3-4 to 1-2 Cheerio parses.
   */
  extractProductInfo(html: string, asin: string, url: string, logger?: Logger): ProductPage {
    const $ = cheerio.load(html);

    const title = this.productMetadata.extractTitle($);
    const { price, originalPrice } = this.price.extractPrices($, logger);
    const prime = this.productMetadata.extractPrime($);
    const { rating, reviewCount } = this.productMetadata.extractReviews($);

    // Extract all coupons (plural) using shared $ to avoid re-parsing
    const allCoupons = this.couponInfo.extractAllCouponsFromDom($);

    // Populate singular couponInfo for backward-compat using shared $
    // This avoids re-parsing the HTML that was already loaded above
    const couponInfo = this.couponInfo.extractCouponInfoFromDom($);
    const individualCouponInfo =
      couponInfo === null ? this.couponInfo.extractIndividualCouponInfoFromDom($, false) : null;
    const offerId = this.offerAvailability.extractOfferId($);
    const { inStock, isPreOrder } = this.offerAvailability.extractAvailability($, offerId, logger);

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
      imageUrl: this.productMetadata.extractImageUrl($),
      isPreOrder,
      format: this.productMetadata.extractFormat($),
      publisher: this.productMetadata.extractPublisher($),
      contributors: this.productMetadata.extractContributors($),
      productGroup: this.productMetadata.extractProductGroup(html),
    };
  }

  /**
   * Extracts ASINs from an Amazon search results page.
   * See `SearchResultParser.extractSearchResultAsins`.
   */
  extractSearchResultAsins(html: string): string[] {
    return this.searchResult.extractSearchResultAsins(html);
  }

  /**
   * Checks whether the search results page has a next page link.
   * See `SearchResultParser.hasNextSearchPage`.
   */
  hasNextSearchPage(html: string): boolean {
    return this.searchResult.hasNextSearchPage(html);
  }
}
