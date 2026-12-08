import * as cheerio from 'cheerio';
import { normalizeAmazonImageUrl } from './normalizeAmazonImageUrl';

/** Maps raw `productGroupID` values to PA API-style `ProductGroup.DisplayValue` labels. */
export const PRODUCT_GROUP_LABELS: Record<string, string> = {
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
 * Extracts title, Prime flag, reviews, image and book metadata from an Amazon product page.
 * Logic moved verbatim from CheerioHtmlParser (f787 T4).
 */
export class ProductMetadataParser {
  extractTitle($: cheerio.CheerioAPI): string {
    return (
      $('#productTitle').text().trim() ||
      $('[data-automation-id="product-title"]').text().trim() ||
      $('h1.a-size-large').first().text().trim() ||
      ''
    );
  }

  extractPrime($: cheerio.CheerioAPI): boolean {
    if ($('.a-icon-prime').length > 0) return true;
    if ($('[data-feature-name="primeDetails"]').length > 0) return true;
    const deliveryText = $('#mir-layout-DELIVERY_BLOCK').text().toLowerCase();
    return deliveryText.includes('prime');
  }

  extractReviews($: cheerio.CheerioAPI): { rating: number; reviewCount: number } {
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

  extractImageUrl($: cheerio.CheerioAPI): string | undefined {
    const raw = $('#landingImage').attr('data-old-hires') || $('#landingImage').attr('src') || undefined;
    return raw ? normalizeAmazonImageUrl(raw) : undefined;
  }

  extractFormat($: cheerio.CheerioAPI): string | undefined {
    const label = $('#tmmSwatches .swatchElement.selected [aria-label]').attr('aria-label');
    return label?.replace(/\s*Formato:$/, '').trim() || undefined;
  }

  extractPublisher($: cheerio.CheerioAPI): string | undefined {
    return $('#rpi-attribute-book_details-publisher .rpi-attribute-value span').text().trim() || undefined;
  }

  extractContributors($: cheerio.CheerioAPI): string[] {
    const contributors: string[] = [];

    $('#bylineInfo .author').each((_, el) => {
      const name = $(el).find('a.a-link-normal').first().text().trim();
      if (!name) return;

      contributors.push(name);
    });

    return contributors;
  }

  extractProductGroup(html: string): string | undefined {
    const raw = html.match(/"productGroupID"\s*:\s*"([^"]+)"/)?.[1];
    if (!raw) return undefined;

    if (PRODUCT_GROUP_LABELS[raw]) return PRODUCT_GROUP_LABELS[raw];

    const stripped = raw.replace(/_display_on_website$/, '');
    return stripped
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
}
