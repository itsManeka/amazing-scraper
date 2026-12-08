import * as cheerio from 'cheerio';
import { Logger } from '../../application/ports/Logger';

/**
 * Extracts the current and original price from an Amazon product detail page.
 * Logic moved verbatim from CheerioHtmlParser (f787 T2).
 */
export class PriceParser {
  extractPrices($: cheerio.CheerioAPI, logger?: Logger): { price: string | null; originalPrice: string | null } {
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
}
