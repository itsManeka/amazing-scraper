import * as cheerio from 'cheerio';
import { Logger } from '../../src/application/ports/Logger';
import { PriceParser } from '../../src/infrastructure/parsers/PriceParser';

function makeLogger(): Logger & { warn: jest.Mock } {
  return { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
}

describe('PriceParser', () => {
  const parser = new PriceParser();

  it('C2441 preco por seletor .a-offscreen devolve o valor exato', () => {
    const $ = cheerio.load(
      '<div class="a-price" data-a-color="price"><span class="a-offscreen">R$ 1.234,56</span></div>',
    );

    const result = parser.extractPrices($);

    expect(result.price).toBe('R$ 1.234,56');
    expect(result.originalPrice).toBeNull();
  });

  it('C2442 sem .a-offscreen reconstroi por whole+fraction com valor exato', () => {
    const $ = cheerio.load(
      '<div class="priceToPay"><span class="a-price">' +
        '<span class="a-price-symbol">R$</span>' +
        '<span class="a-price-whole">1.234<span class="a-price-decimal">,</span></span>' +
        '<span class="a-price-fraction">56</span>' +
        '</span></div>',
    );

    const result = parser.extractPrices($);

    expect(result.price).toBe('R$1.234,56');
  });

  it('originalPrice igual ao preco atual e descartado; diferente e mantido', () => {
    const igual = cheerio.load(
      '<div class="a-price" data-a-color="price"><span class="a-offscreen">R$ 10,00</span></div>' +
        '<div class="a-price a-text-price"><span class="a-offscreen">R$ 10,00</span></div>',
    );
    expect(parser.extractPrices(igual).originalPrice).toBeNull();

    const diferente = cheerio.load(
      '<div class="a-price" data-a-color="price"><span class="a-offscreen">R$ 10,00</span></div>' +
        '<div class="a-price a-text-price"><span class="a-offscreen">R$ 19,90</span></div>',
    );
    expect(parser.extractPrices(diferente).originalPrice).toBe('R$ 19,90');
  });

  it('preco ausente: price null e warn 1 vez; sem logger nao lanca', () => {
    const logger = makeLogger();
    const $ = cheerio.load('<html><body></body></html>');

    const result = parser.extractPrices($, logger);

    expect(result.price).toBeNull();
    expect(logger.warn).toHaveBeenCalledTimes(1);

    expect(() => parser.extractPrices(cheerio.load('<html></html>'))).not.toThrow();
  });
});
