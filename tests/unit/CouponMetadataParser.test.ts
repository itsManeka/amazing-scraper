import * as fs from 'fs';
import * as path from 'path';
import * as cheerio from 'cheerio';
import { CouponMetadataParser } from '../../src/infrastructure/parsers/CouponMetadataParser';

describe('CouponMetadataParser', () => {
  let parser: CouponMetadataParser;

  beforeEach(() => {
    parser = new CouponMetadataParser();
  });

  describe('extractCsrfToken', () => {
    // C2430
    it('devolve o token exato de productInfoListParam quando presente', () => {
      const html = `<script>var productInfoListParam = {"anti-csrftoken-a2z": "TOKEN123"};</script>`;

      expect(parser.extractCsrfToken(html)).toBe('TOKEN123');
    });

    // C2430
    it('devolve null quando o token esta ausente', () => {
      expect(parser.extractCsrfToken('<html><body><p>sem token</p></body></html>')).toBeNull();
    });

    it('le o input hidden quando nao ha productInfoListParam', () => {
      const html = `<form><input type="hidden" name="anti-csrftoken-a2z" value="HID456"></form>`;

      expect(parser.extractCsrfToken(html)).toBe('HID456');
    });
  });

  describe('extractCouponMetadata', () => {
    // C2431
    it('com titulo, descricao e expiracao preenche os tres campos', () => {
      const html = `
        <div id="promotionTitle"><h1>Promo X</h1></div>
        <div id="promotionSchedule">Expira em: domingo 15 de março de 2026</div>
      `;

      expect(parser.extractCouponMetadata(html)).toEqual({
        title: 'Promo X',
        description: 'Expira em: domingo 15 de março de 2026',
        expiresAt: '15/03/2026',
      });
    });

    // C2431
    it('so com titulo deixa descricao e expiracao como null, nao string vazia', () => {
      const html = `<div id="promotionTitle"><h1>Some promo title</h1></div>`;

      const metadata = parser.extractCouponMetadata(html);
      expect(metadata.title).toBe('Some promo title');
      expect(metadata.description).toBeNull();
      expect(metadata.expiresAt).toBeNull();
    });

    // C2431
    it('sem nenhum campo devolve null nos tres, nao string vazia', () => {
      const html = '<html><body><div>No coupon metadata</div></body></html>';

      expect(parser.extractCouponMetadata(html)).toEqual({
        title: null,
        description: null,
        expiresAt: null,
      });
    });

    it('promotionSchedule so de espacos devolve null, nao string vazia', () => {
      const html = `<div id="promotionSchedule">   </div>`;

      const metadata = parser.extractCouponMetadata(html);
      expect(metadata.description).toBeNull();
      expect(metadata.expiresAt).toBeNull();
    });
  });

  describe('extractCouponTitle', () => {
    it('cai no texto de #promotionTitle quando nao ha h1 dentro', () => {
      const $ = cheerio.load('<div id="promotionTitle">Titulo direto</div>');

      expect(parser.extractCouponTitle($)).toBe('Titulo direto');
    });

    it('devolve null quando #promotionTitle nao existe', () => {
      const $ = cheerio.load('<div>nada</div>');

      expect(parser.extractCouponTitle($)).toBeNull();
    });
  });

  describe('contra HTML real e estrategias de csrf sem fixture de produto', () => {
    it('extrai metadata da fixture coupon-page.html com os mesmos valores da suite coupon-fixtures', () => {
      const couponPageHtml = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'coupon-page.html'), 'utf-8');

      expect(parser.extractCouponMetadata(couponPageHtml)).toEqual({
        title: 'Economize 15% em 1 item (ns)',
        description: 'De quarta-feira 8 de abril de 2026 às 09:00 BRT até quarta-feira 20 de maio de 2026',
        expiresAt: '20/05/2026',
      });
    });

    it('extrai o token da atribuicao JS "anti-csrftoken-a2z": "..." quando nao ha outras fontes', () => {
      const html = `<script>var cfg = {"anti-csrftoken-a2z": "JS789"};</script>`;

      expect(parser.extractCsrfToken(html)).toBe('JS789');
    });

    it('extrai o token da atribuicao anti-csrftoken-a2z = "..." quando as demais estrategias falham', () => {
      const html = `<script>anti-csrftoken-a2z = "JSG000";</script>`;

      expect(parser.extractCsrfToken(html)).toBe('JSG000');
    });
  });
});
