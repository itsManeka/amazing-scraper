import * as fs from 'fs';
import * as path from 'path';
import * as cheerio from 'cheerio';
import { IndividualCouponParser } from '../../src/infrastructure/parsers/IndividualCouponParser';
import { CouponInfoParser } from '../../src/infrastructure/parsers/CouponInfoParser';
import { CouponCodeParser } from '../../src/infrastructure/parsers/CouponCodeParser';

const fixturesDir = path.join(__dirname, '..', 'fixtures');
const load = (...segments: string[]): string => fs.readFileSync(path.join(fixturesDir, ...segments), 'utf-8');

const loadDom = (html: string): cheerio.CheerioAPI => {
  const $ = cheerio.load(html);
  $('script, style').remove();
  return $;
};

describe('IndividualCouponParser', () => {
  const individualHtml = load('product-with-individual-coupon.html');
  const applicableHtml = load('coupons', 'applicable', 'product-coupon-04-real.html');
  const noCoupon = '<html><body><div id="productTitle">Sem cupom</div></body></html>';

  let parser: IndividualCouponParser;

  beforeEach(() => {
    parser = new IndividualCouponParser();
  });

  describe('extractIndividualCouponInfoFromDom', () => {
    // C2437
    it('cupom individual classico: valores exatos iguais pelo parser direto e pelo delegate do CouponInfoParser', () => {
      const direct = parser.extractIndividualCouponInfoFromDom(loadDom(individualHtml), false);
      const delegated = new CouponInfoParser().extractIndividualCouponInfo(individualHtml);

      expect(direct).not.toBeNull();
      expect(direct!.couponCode).toBe('VEMNOAPP');
      expect(direct!.isIndividual).toBe(true);
      expect(direct!.isApplicable).toBeUndefined();
      expect(direct!.promotionId).toEqual(expect.any(String));
      expect(delegated).toEqual(direct);
    });

    // C2438
    it('pagina sem cupom devolve null sem lancar e sem inventar campos', () => {
      expect(() => parser.extractIndividualCouponInfoFromDom(loadDom(noCoupon), false)).not.toThrow();
      expect(parser.extractIndividualCouponInfoFromDom(loadDom(noCoupon), false)).toBeNull();
      expect(parser.extractIndividualCouponInfoFromDom(loadDom(''), false)).toBeNull();
    });

    it('com couponInfoAlreadyFound=true devolve null mesmo com cupom individual no DOM', () => {
      expect(parser.extractIndividualCouponInfoFromDom(loadDom(individualHtml), true)).toBeNull();
    });

    // C2439
    it('cupom aplicavel preenche metadata individual (percentual, link de itens, termos) sem codigo', () => {
      const result = parser.extractIndividualCouponInfoFromDom(loadDom(applicableHtml), false);

      expect(result).not.toBeNull();
      expect(result!.isApplicable).toBe(true);
      expect(result!.isIndividual).toBe(true);
      expect(result!.promotionId).toBe('A227SUYAFEZIRF');
      expect(result!.discountPercent).toBe(15);
      expect(result!.couponCode).toBeNull();
      expect(result!.discountText).toBeNull();
      expect(result!.participatingProductsUrl).toMatch(/\/promotion\/psp\/A227SUYAFEZIRF/i);
      expect(result!.description).toEqual(expect.any(String));
    });

    it('container PromotionsDiscovery informativo, sem sinal de cupom, e ignorado', () => {
      const html =
        '<div data-csa-c-owner="PromotionsDiscovery" data-csa-c-item-id="amzn1.promotion.ABC123"><span>Informativo</span></div>';

      expect(parser.extractIndividualCouponInfoFromDom(loadDom(html), false)).toBeNull();
    });
  });

  describe('extractIndividualCouponInfo (html)', () => {
    it('carrega o html, remove script/style e respeita o flag de precedencia PSP', () => {
      expect(parser.extractIndividualCouponInfo(individualHtml, false)?.couponCode).toBe('VEMNOAPP');
      expect(parser.extractIndividualCouponInfo(individualHtml, true)).toBeNull();
      expect(parser.extractIndividualCouponInfo(noCoupon, false)).toBeNull();
    });
  });

  describe('extractIndividualMetadataFromContainer', () => {
    it('container vazio devolve nulls, nao string vazia', () => {
      const $ = cheerio.load('<div id="c"></div>');

      expect(parser.extractIndividualMetadataFromContainer($, $('#c'))).toEqual({
        discountText: null,
        description: null,
        termsUrl: null,
      });
    });

    it('data-a-modal com JSON valido devolve a url dos termos; malformado devolve null', () => {
      const valid = cheerio.load('<div id="c"><span data-a-modal=\'{"url":"/terms/x"}\'></span></div>');
      const broken = cheerio.load('<div id="c"><span data-a-modal="{not json"></span></div>');

      expect(parser.extractIndividualMetadataFromContainer(valid, valid('#c'))?.termsUrl).toBe('/terms/x');
      expect(parser.extractIndividualMetadataFromContainer(broken, broken('#c'))?.termsUrl).toBeNull();
    });
  });

  describe('construtor', () => {
    // C2440
    it('CouponInfoParser com so o CouponCodeParser continua instanciavel e o IndividualCouponParser default usa o mesmo code', () => {
      const code = new CouponCodeParser();
      const info = new CouponInfoParser(code);

      expect(info.individual).toBeInstanceOf(IndividualCouponParser);
      expect(info.individual.code).toBe(code);
      expect(info.code).toBe(code);
      expect(new CouponInfoParser().individual.code).toBeInstanceOf(CouponCodeParser);
    });

    it('guarda o CouponCodeParser injetado e o IndividualCouponParser injetado no CouponInfoParser', () => {
      const code = new CouponCodeParser();
      const individual = new IndividualCouponParser(code);

      expect(individual.code).toBe(code);
      expect(new CouponInfoParser(new CouponCodeParser(), individual).individual).toBe(individual);
    });
  });
});
