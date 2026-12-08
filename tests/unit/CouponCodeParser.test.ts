import * as cheerio from 'cheerio';
import { CouponCodeParser } from '../../src/infrastructure/parsers/CouponCodeParser';
import { normalizeText } from '../../src/infrastructure/parsers/normalizeText';

describe('CouponCodeParser', () => {
  let parser: CouponCodeParser;

  beforeEach(() => {
    parser = new CouponCodeParser();
  });

  describe('extractCouponCode', () => {
    // C2422
    it('extrai o codigo do texto do container quando nao ha href', () => {
      const html = `
        <div data-csa-c-owner="PromotionsDiscovery" data-csa-c-item-id="amzn1.promotion.P1">
          <p>com o cupom FJOVKLWWIZXM</p>
        </div>
      `;
      const $ = cheerio.load(html);
      const container = $('[data-csa-c-owner="PromotionsDiscovery"]');

      expect(parser.extractCouponCode($, container)).toBe('FJOVKLWWIZXM');
    });

    // C2422
    it('preserva a ordem do documento: o primeiro codigo encontrado vence', () => {
      const html = `
        <html><body>
          <div id="coupon-a"><p>com o cupom AAAAAA11</p></div>
          <div id="coupon-b"><p>com o cupom BBBBBB22</p></div>
        </body></html>
      `;
      const $ = cheerio.load(html);

      expect(parser.extractCouponCode($)).toBe('AAAAAA11');
    });

    // C2424
    it('devolve null sem codigo nem href, sem lancar excecao', () => {
      const $ = cheerio.load('<html><body><p>Sem cupom aqui</p></body></html>');

      expect(parser.extractCouponCode($)).toBeNull();
    });

    it('devolve null para container sem codigo no texto', () => {
      const html = `
        <div data-csa-c-owner="PromotionsDiscovery" data-csa-c-item-id="amzn1.promotion.P2">
          <p>Frete gratis</p>
        </div>
      `;
      const $ = cheerio.load(html);
      const container = $('[data-csa-c-owner="PromotionsDiscovery"]');

      expect(parser.extractCouponCode($, container)).toBeNull();
    });
  });

  describe('matchCouponCode', () => {
    it('devolve null para texto sem padrao de cupom', () => {
      expect(parser.matchCouponCode('nada relevante')).toBeNull();
    });
  });

  describe('parseCouponHref', () => {
    // C2423
    it('devolve promotionId e parametros do redirect, com couponCode null', () => {
      expect(parser.parseCouponHref('/promotion/psp/PROMO123?redirectAsin=B0ABC123&redirectMerchantId=M1')).toEqual({
        promotionId: 'PROMO123',
        redirectAsin: 'B0ABC123',
        redirectMerchantId: 'M1',
        promotionMerchantId: 'M1',
        couponCode: null,
      });
    });

    it('devolve null quando o href nao e um link PSP', () => {
      expect(parser.parseCouponHref('/dp/B0ABC123')).toBeNull();
    });

    it('devolve null para href vazio', () => {
      expect(parser.parseCouponHref('')).toBeNull();
    });
  });
});

// C2425
describe('normalizeText', () => {
  it('troca nbsp por espaco e apara as pontas', () => {
    expect(normalizeText('  Insira o codigo  ')).toBe('Insira o codigo');
  });

  it('devolve string vazia para entrada vazia', () => {
    expect(normalizeText('')).toBe('');
  });
});
