import * as cheerio from 'cheerio';
import { ProductMetadataParser } from '../../src/infrastructure/parsers/ProductMetadataParser';

const parser = new ProductMetadataParser();
const load = (body: string) => cheerio.load(`<html><body>${body}</body></html>`);

describe('ProductMetadataParser', () => {
  describe('extractTitle', () => {
    it('extracts the title from #productTitle (selector 1)', () => {
      const $ = load('<span id="productTitle">  Titulo 1 </span><h1 class="a-size-large">Outro</h1>');
      expect(parser.extractTitle($)).toBe('Titulo 1');
    });

    it('falls back to data-automation-id=product-title (selector 2)', () => {
      const $ = load('<div data-automation-id="product-title"> Titulo 2 </div><h1 class="a-size-large">Outro</h1>');
      expect(parser.extractTitle($)).toBe('Titulo 2');
    });

    it('falls back to h1.a-size-large (selector 3)', () => {
      const $ = load('<h1 class="a-size-large"> Titulo 3 </h1>');
      expect(parser.extractTitle($)).toBe('Titulo 3');
    });

    it('returns an empty string when no selector matches', () => {
      expect(parser.extractTitle(load('<p>x</p>'))).toBe('');
    });
  });

  describe('extractPrime', () => {
    it('detects Prime by .a-icon-prime (signal 1)', () => {
      expect(parser.extractPrime(load('<i class="a-icon-prime"></i>'))).toBe(true);
    });

    it('detects Prime by data-feature-name=primeDetails (signal 2)', () => {
      expect(parser.extractPrime(load('<div data-feature-name="primeDetails"></div>'))).toBe(true);
    });

    it('detects Prime by the delivery block text (signal 3)', () => {
      expect(parser.extractPrime(load('<div id="mir-layout-DELIVERY_BLOCK">Entrega GRÁTIS com Prime</div>'))).toBe(
        true,
      );
    });

    it('returns false when no Prime signal exists', () => {
      expect(parser.extractPrime(load('<div id="mir-layout-DELIVERY_BLOCK">Entrega comum</div>'))).toBe(false);
    });
  });

  describe('extractReviews', () => {
    it('parses pt-BR rating and review count', () => {
      const $ = load(
        '<span data-hook="rating-out-of-text">4,5 de 5</span><span id="acrCustomerReviewText">1.234 avaliações</span>',
      );
      expect(parser.extractReviews($)).toEqual({ rating: 4.5, reviewCount: 1234 });
    });

    it('returns the numeric sentinel 0 (not NaN) when rating and reviews are absent', () => {
      const result = parser.extractReviews(load('<p>x</p>'));
      expect(result).toEqual({ rating: 0, reviewCount: 0 });
      expect(Number.isNaN(result.rating)).toBe(false);
      expect(Number.isNaN(result.reviewCount)).toBe(false);
    });
  });

  describe('extractProductGroup', () => {
    it('maps a known productGroupID label', () => {
      expect(parser.extractProductGroup('<script>{"productGroupID":"book_display_on_website"}</script>')).toBe('Book');
    });

    it('falls back to capitalisation for an unmapped label', () => {
      expect(parser.extractProductGroup('{"productGroupID": "garden_tools_display_on_website"}')).toBe('Garden Tools');
    });

    it('returns undefined without productGroupID', () => {
      expect(parser.extractProductGroup('<html></html>')).toBeUndefined();
    });
  });

  it('extracts image, format, publisher and contributors with exact values', () => {
    const $ = load(`
      <img id="landingImage" data-old-hires="https://m.media-amazon.com/images/I/abc._SX300_.jpg" />
      <div id="tmmSwatches"><div class="swatchElement selected"><span aria-label="Capa comum Formato:"></span></div></div>
      <div id="rpi-attribute-book_details-publisher"><div class="rpi-attribute-value"><span> Panini </span></div></div>
      <div id="bylineInfo">
        <span class="author"><a class="a-link-normal">Autor Um</a></span>
        <span class="author"><a class="a-link-normal">Autor Dois</a></span>
        <span class="author"></span>
      </div>`);
    expect(parser.extractImageUrl($)).toBe('https://m.media-amazon.com/images/I/abc._SL500_.jpg');
    expect(parser.extractFormat($)).toBe('Capa comum');
    expect(parser.extractPublisher($)).toBe('Panini');
    expect(parser.extractContributors($)).toEqual(['Autor Um', 'Autor Dois']);
  });

  it('returns undefined/empty for absent image, format, publisher and contributors', () => {
    const $ = load('<p>x</p>');
    expect(parser.extractImageUrl($)).toBeUndefined();
    expect(parser.extractFormat($)).toBeUndefined();
    expect(parser.extractPublisher($)).toBeUndefined();
    expect(parser.extractContributors($)).toEqual([]);
  });
});
