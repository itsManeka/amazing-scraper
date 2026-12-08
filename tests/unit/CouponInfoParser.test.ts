import * as fs from 'fs';
import * as path from 'path';
import * as cheerio from 'cheerio';
import { CouponInfoParser } from '../../src/infrastructure/parsers/CouponInfoParser';
import { CouponCodeParser } from '../../src/infrastructure/parsers/CouponCodeParser';
import { CheerioHtmlParser } from '../../src/infrastructure/parsers/CheerioHtmlParser';

const fixturesDir = path.join(__dirname, '..', 'fixtures');
const load = (...segments: string[]): string => fs.readFileSync(path.join(fixturesDir, ...segments), 'utf-8');

describe('CouponInfoParser', () => {
  let parser: CouponInfoParser;
  let individualHtml: string;
  let preOrderHtml: string;
  let applicable03Html: string;
  let applicable04Html: string;
  let applicable04RealHtml: string;
  let pspProductHtml: string;
  let bxgyProductHtml: string;
  let bxgyRawHtml: string;

  beforeAll(() => {
    individualHtml = load('product-with-individual-coupon.html');
    preOrderHtml = load('product-preorder-promo.html');
    applicable03Html = load('coupons', 'applicable', 'product-coupon-03.html');
    applicable04Html = load('coupons', 'applicable', 'product-coupon-04.html');
    applicable04RealHtml = load('coupons', 'applicable', 'product-coupon-04-real.html');
    pspProductHtml = load('product-page-with-coupon.html');
    bxgyProductHtml = load('coupons', 'bxgy', 'product-page.html');
    bxgyRawHtml = load('coupons', 'bxgy', 'product-page-raw.html');
  });

  beforeEach(() => {
    parser = new CouponInfoParser();
  });

  describe('extractIndividualCouponInfo', () => {
    // C2433
    it('devolve o cupom classico VEMNOAPP sem isApplicable, igual a suite individual-coupon', () => {
      const result = parser.extractIndividualCouponInfo(individualHtml);

      expect(result).not.toBeNull();
      expect(result!.couponCode).toBe('VEMNOAPP');
      expect(result!.isIndividual).toBe(true);
      expect(result!.isApplicable).toBeUndefined();
    });

    it('devolve o cupom aplicavel de 15% com participatingProductsUrl, mesmo com link /promotion/psp/ no DOM', () => {
      const result = parser.extractIndividualCouponInfo(applicable04RealHtml);

      expect(result).not.toBeNull();
      expect(result!.isApplicable).toBe(true);
      expect(result!.promotionId).toBe('A227SUYAFEZIRF');
      expect(result!.discountPercent).toBe(15);
      expect(result!.couponCode).toBeNull();
      expect(result!.participatingProductsUrl).toMatch(/\/promotion\/psp\/A227SUYAFEZIRF/i);
    });

    it('filtra a promocao informativa de pre-venda e devolve so o cupom real', () => {
      const result = parser.extractIndividualCouponInfo(preOrderHtml);

      expect(result).not.toBeNull();
      expect(result!.promotionId).toBe('ATVO4IBO0PTIE');
      expect(result!.couponCode).toBe('VEMNOAPP');
    });

    it('devolve null quando ha cupom BXGY (PSP tem precedencia)', () => {
      expect(parser.extractIndividualCouponInfo(bxgyProductHtml)).toBeNull();
    });

    it('chama a variante FromDom de extractCouponInfo para decidir a precedencia do PSP', () => {
      const spy = jest.spyOn(parser, 'extractCouponInfoFromDom');

      parser.extractIndividualCouponInfo(individualHtml);

      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('com couponInfoAlreadyFound=true a variante FromDom devolve null sem olhar o DOM', () => {
      const $ = cheerio.load(individualHtml);

      expect(parser.extractIndividualCouponInfoFromDom($, true)).toBeNull();
      expect(parser.extractIndividualCouponInfoFromDom($, false)).not.toBeNull();
    });
  });

  describe('extractAllCoupons e metadata do container (acoplamento lista x individual)', () => {
    // C2432
    it('cupom individual na lista usa a metadata do container: mesmos campos que a fachada devolvia', () => {
      const facade = new CheerioHtmlParser().extractAllCoupons(individualHtml);

      const result = parser.extractAllCoupons(individualHtml);

      expect(result.length).toBeGreaterThan(0);
      expect(result).toEqual(facade);
      expect(result[0].isIndividual).toBe(true);
      expect(result[0].couponCode).toBe('VEMNOAPP');
      expect(result[0].termsUrl).toEqual(expect.any(String));
      expect(result[0].description).toEqual(expect.any(String));
    });

    // C2432
    it('cupom aplicavel na lista usa description e termsUrl do helper de metadata do container', () => {
      const result = parser.extractAllCoupons(applicable04Html);
      const applicable = result.find((coupon) => coupon.promotionId === 'A227SUYAFEZIRF');

      expect(applicable).toBeDefined();
      expect(applicable!.isApplicable).toBe(true);
      expect(applicable!.discountPercent).toBe(15);
      expect(applicable!.termsUrl).toContain('/promotion/details/popup/A227SUYAFEZIRF');
      expect(applicable!.description).toEqual(expect.any(String));
      expect(result).toEqual(new CheerioHtmlParser().extractAllCoupons(applicable04Html));
    });

    it('a metadata do container devolve discountText, description e termsUrl do mesmo DOM', () => {
      const $ = cheerio.load(individualHtml);
      $('script, style').remove();
      const container = $('[data-csa-c-owner="PromotionsDiscovery"][data-csa-c-item-id*="amzn1.promotion."]').first();

      const metadata = parser.extractIndividualMetadataFromContainer($, container);
      const [first] = parser.extractAllCouponsFromDom($);

      expect(metadata).not.toBeNull();
      expect(first.discountText).toBe(metadata!.discountText);
      expect(first.description).toBe(metadata!.description);
      expect(first.termsUrl).toBe(metadata!.termsUrl);
    });

    it('metadata de container sem label, mensagem nem modal devolve nulls, nao string vazia', () => {
      const $ = cheerio.load('<div id="c"></div>');

      expect(parser.extractIndividualMetadataFromContainer($, $('#c'))).toEqual({
        discountText: null,
        description: null,
        termsUrl: null,
      });
    });

    it('data-a-modal com JSON malformado deixa termsUrl como null', () => {
      const $ = cheerio.load('<div id="c"><span data-a-modal="{not json"></span></div>');

      expect(parser.extractIndividualMetadataFromContainer($, $('#c'))?.termsUrl).toBeNull();
    });
  });

  describe('extractCouponInfo (PSP e BXGY)', () => {
    it('extrai o cupom PSP igual a fachada', () => {
      const facade = new CheerioHtmlParser().extractCouponInfo(pspProductHtml);

      const result = parser.extractCouponInfo(pspProductHtml);

      expect(result).not.toBeNull();
      expect(result).toEqual(facade);
    });

    it('extrai o BXGY com promotionId e redirectAsin do link', () => {
      const result = parser.extractCouponInfo(bxgyProductHtml);

      expect(result).not.toBeNull();
      expect(result!.promotionId).toBe('A3TBV928F3J7NX');
      expect(result!.redirectAsin).toBe('B01MZCQ0YX');
      expect(result!.couponCode).toBeNull();
    });

    it('extrai o BXGY da pagina raw igual a fachada (fallback do pattern 5)', () => {
      expect(parser.extractCouponInfo(bxgyRawHtml)).toEqual(new CheerioHtmlParser().extractCouponInfo(bxgyRawHtml));
    });

    it('cupom individual puro nao e PSP: extractCouponInfo devolve null', () => {
      expect(parser.extractCouponInfo(individualHtml)).toBeNull();
    });

    it('cupom aplicavel com link PSP no DOM nao vira PSP', () => {
      expect(parser.extractCouponInfo(applicable04RealHtml)).toBeNull();
    });

    // C2436
    // Prova so a delegacao da fachada; a igualdade ao comportamento antigo e das 10 suites CheerioHtmlParser*.
    it('fachada delega ao CouponInfoParser: mesmo resultado nas fixtures de cupom para as tres APIs publicas', () => {
      const facade = new CheerioHtmlParser();
      const htmls = [
        individualHtml,
        preOrderHtml,
        applicable03Html,
        applicable04Html,
        applicable04RealHtml,
        pspProductHtml,
        bxgyProductHtml,
        bxgyRawHtml,
      ];

      for (const html of htmls) {
        expect(parser.extractCouponInfo(html)).toEqual(facade.extractCouponInfo(html));
        expect(parser.extractIndividualCouponInfo(html)).toEqual(facade.extractIndividualCouponInfo(html));
        expect(parser.extractAllCoupons(html)).toEqual(facade.extractAllCoupons(html));
      }
    });
  });

  describe('construtor e injecao', () => {
    // C2434
    it('sem argumento usa o parser default de codigo', () => {
      const defaults = new CouponInfoParser();

      expect(defaults.code).toBeInstanceOf(CouponCodeParser);
      expect(defaults.extractAllCoupons(individualHtml).length).toBeGreaterThan(0);
    });

    // C2434
    it('usa o CouponCodeParser injetado para o codigo do cupom PSP', () => {
      const fakeCode = new CouponCodeParser();
      const codeSpy = jest.spyOn(fakeCode, 'extractCouponCode').mockReturnValue('FAKECODE1');
      const injected = new CouponInfoParser(fakeCode);

      const result = injected.extractCouponInfo(pspProductHtml);

      expect(codeSpy).toHaveBeenCalled();
      expect(result).not.toBeNull();
      expect(result!.couponCode).toBe('FAKECODE1');
    });

    it('usa o CouponCodeParser injetado tambem para o codigo do container na lista PSP', () => {
      const fakeCode = new CouponCodeParser();
      const codeSpy = jest.spyOn(fakeCode, 'extractCouponCode').mockReturnValue('LISTCODE1');
      const injected = new CouponInfoParser(fakeCode);

      const html =
        '<div data-csa-c-owner="PromotionsDiscovery" data-csa-c-item-id="amzn1.promotion.PSP123">' +
        '<a href="/promotion/psp/PSP123">Cupom</a></div>';

      const result = injected.extractAllCoupons(html);

      expect(codeSpy).toHaveBeenCalledTimes(1);
      expect(result).toHaveLength(1);
      expect(result[0].promotionId).toBe('PSP123');
      expect(result[0].couponCode).toBe('LISTCODE1');
    });

    it('guarda o CouponCodeParser injetado', () => {
      const code = new CouponCodeParser();

      expect(new CouponInfoParser(code).code).toBe(code);
    });
  });

  describe('HTML sem cupom', () => {
    const noCoupon = '<html><body><div id="productTitle">Sem cupom</div></body></html>';

    // C2435
    it('devolve lista vazia e null sem lancar excecao', () => {
      expect(parser.extractAllCoupons(noCoupon)).toEqual([]);
      expect(parser.extractCouponInfo(noCoupon)).toBeNull();
      expect(parser.extractIndividualCouponInfo(noCoupon)).toBeNull();
    });

    // C2435
    it('string vazia tambem devolve lista vazia e null', () => {
      expect(parser.extractAllCoupons('')).toEqual([]);
      expect(parser.extractCouponInfo('')).toBeNull();
      expect(parser.extractIndividualCouponInfo('')).toBeNull();
    });

    it('container PromotionsDiscovery sem sinal de cupom e ignorado na lista', () => {
      const html =
        '<div data-csa-c-owner="PromotionsDiscovery" data-csa-c-item-id="amzn1.promotion.ABC123"><span>Informativo</span></div>';

      expect(parser.extractAllCoupons(html)).toEqual([]);
    });
  });
});
