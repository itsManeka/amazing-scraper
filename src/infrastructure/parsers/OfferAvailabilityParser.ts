import * as cheerio from 'cheerio';
import { Logger } from '../../application/ports/Logger';

/**
 * Extracts the merchant offer id and the availability flags (in stock, pre-order)
 * from an Amazon product page. Logic moved verbatim from CheerioHtmlParser (f787 T3).
 */
export class OfferAvailabilityParser {
  extractOfferId($: cheerio.CheerioAPI): string | undefined {
    return $('#merchantID').attr('value') || undefined;
  }

  extractAvailability(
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
}
