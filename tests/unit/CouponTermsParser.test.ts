import * as cheerio from 'cheerio';
import { CouponTermsParser } from '../../src/infrastructure/parsers/CouponTermsParser';

// "</" is escaped as "<\/" so a "</script>" inside the content does not close the outer <script>.
const renderTnCScript = (content: string): string =>
  `<script>tncComponent.renderTnC({"tncSectionContentMap":{"TNC_CONTENT":${JSON.stringify(content).replace(/<\//g, '<\\/')}}});</script>`;

describe('CouponTermsParser', () => {
  let parser: CouponTermsParser;

  beforeEach(() => {
    parser = new CouponTermsParser();
  });

  describe('formatPtBrDate', () => {
    // C2426
    it('converte data pt-BR com dia da semana em dd/MM/yyyy exato', () => {
      expect(parser.formatPtBrDate('quinta-feira 31 de dezembro de 2026')).toBe('31/12/2026');
    });

    // C2426
    it('converte mes com acento (marco) e dia de 1 digito com zero a esquerda', () => {
      expect(parser.formatPtBrDate('5 de março de 2026')).toBe('05/03/2026');
    });

    // C2427
    it('devolve null para fragmento sem data e para mes desconhecido', () => {
      expect(parser.formatPtBrDate('sem data aqui')).toBeNull();
      expect(parser.formatPtBrDate('5 de foobar de 2026')).toBeNull();
    });
  });

  describe('parseExpirationText', () => {
    it('extrai a data final de "De X ate Y"', () => {
      expect(parser.parseExpirationText('De terça-feira 3 de março de 2026 até domingo 15 de março de 2026')).toBe(
        '15/03/2026',
      );
    });

    it('extrai a data de "Expira em:"', () => {
      expect(parser.parseExpirationText('Expira em: domingo 15 de março de 2026')).toBe('15/03/2026');
    });

    // C2427
    it('texto de expiracao ilegivel volta cru, nao data invalida', () => {
      expect(parser.parseExpirationText('texto ilegivel')).toBe('texto ilegivel');
    });
  });

  describe('extractIndividualCouponExpiration', () => {
    it('extrai data de "Válido até 30 de abril de 2026 às 23:59"', () => {
      expect(parser.extractIndividualCouponExpiration('Válido até 30 de abril de 2026 às 23:59')).toBe('30/04/2026');
    });

    // C2427
    it('devolve null para vazio, sem data e entrada acima de 10000 caracteres', () => {
      expect(parser.extractIndividualCouponExpiration('')).toBeNull();
      expect(parser.extractIndividualCouponExpiration('sem data')).toBeNull();
      expect(parser.extractIndividualCouponExpiration(`ate 1 de maio de 2026 ${'x'.repeat(10_001)}`)).toBeNull();
    });
  });

  describe('extractTermsFromRenderTnCScript', () => {
    // C2428
    it('le os termos do script renderTnC e remove tags HTML', () => {
      const $ = cheerio.load(`<html><body>${renderTnCScript('Regra 1<br>Valido ate 1 de maio de 2026')}</body></html>`);

      expect(parser.extractTermsFromRenderTnCScript($)).toBe('Regra 1Valido ate 1 de maio de 2026');
    });

    // C2428
    it('devolve null quando nao ha script renderTnC', () => {
      const $ = cheerio.load('<html><body><script>var a = 1;</script></body></html>');

      expect(parser.extractTermsFromRenderTnCScript($)).toBeNull();
    });

    it('ignora JSON malformado e devolve null', () => {
      const $ = cheerio.load('<script>tncComponent.renderTnC({nao json});</script>');

      expect(parser.extractTermsFromRenderTnCScript($)).toBeNull();
    });

    const termsOf = (content: string): string | null => {
      const $ = cheerio.load(`<html><body>${renderTnCScript(content)}</body></html>`);
      return parser.extractTermsFromRenderTnCScript($);
    };

    it('remove a tag com atributo sem deixar resto no texto', () => {
      expect(termsOf('Regra 1 <img src=x onerror=alert(1) ')).toBe('Regra 1');
    });

    it('devolve null quando a unica coisa e uma tag sem fechamento', () => {
      expect(termsOf('<img src=x onerror=alert(1) ')).toBeNull();
    });

    it('decodifica entidade escapada em texto puro', () => {
      expect(termsOf('&lt;script&gt;')).toBe('<script>');
    });

    it('mantem "<" literal quando o HTML parseia como tag com texto', () => {
      expect(termsOf('<<b>img src=x onerror=alert(1)>')).toBe('<img src=x onerror=alert(1)>');
    });

    it('descarta comentario que contem ">"', () => {
      expect(termsOf('<!-- > --> t')).toBe('t');
    });

    it('descarta conteudo de script e style embutidos', () => {
      expect(termsOf('a<script>alert(1)</script>b<style>p{}</style>')).toBe('ab');
    });

    it('preserva "<" e ">" de texto que nao e tag', () => {
      expect(termsOf('valor < 100 e > 50')).toBe('valor < 100 e > 50');
    });

    it('decodifica entidades nomeadas e converte nbsp em espaco', () => {
      expect(termsOf('Tom &amp; Jerry&nbsp;x')).toBe('Tom & Jerry x');
    });

    it('mantem "<" seguido de letra quando o nome da tag nao termina em espaco, "/" ou ">"', () => {
      const text = termsOf('Compras <R$50 ate 1 de maio de 2026');

      expect(text).toBe('Compras <R$50 ate 1 de maio de 2026');
      expect(parser.extractIndividualCouponExpiration(text ?? '')).toBe('01/05/2026');
    });

    it('mantem "<R$ 50" como texto e preserva a data que vem depois', () => {
      expect(termsOf('limite <R$ 50. Valido ate 1 de maio de 2026')).toBe('limite <R$ 50. Valido ate 1 de maio de 2026');
    });

    it('descarta tag malformada com ">" antes do proximo "<" ou do fim do texto', () => {
      expect(termsOf('a<br_>b')).toBe('ab');
      expect(termsOf('a<p.x>b')).toBe('ab');
      expect(termsOf('a<span<b>c')).toBe('ac');
    });

    it('nao regressao: "<R$50" seguido de tag e mantido como texto', () => {
      expect(termsOf('Compras <R$50<br>ate 1 de maio de 2026')).toBe('Compras <R$50ate 1 de maio de 2026');
    });

    it('descarta o conteudo de noscript, iframe e template sem deixar marcacao', () => {
      expect(
        termsOf('x<noscript><b>n</b></noscript>y<iframe><b>i</b></iframe>z<template><b>t</b></template>w'),
      ).toBe('xyzw');
    });

    it('descarta o conteudo de noembed e noframes sem deixar marcacao', () => {
      expect(termsOf('x<noembed><b>a</b></noembed>y<noframes><b>b</b></noframes>z')).toBe('xyz');
    });

    it('nao regressao: br com ou sem barra vira texto colado, sem marcacao', () => {
      expect(termsOf('Regra 1<br/>Regra 2<BR />Regra 3')).toBe('Regra 1Regra 2Regra 3');
    });
  });

  describe('extractIndividualCouponTerms', () => {
    // C2428
    it('usa o texto do script quando o span do DOM esta vazio', () => {
      const html = `<span id="promo_tnc_content_X_a"> </span>${renderTnCScript('Termos do script')}`;

      expect(parser.extractIndividualCouponTerms(html)).toBe('Termos do script');
    });

    // C2429
    it('termos do DOM tem precedencia sobre o script quando ambos existem', () => {
      const html = `<span id="promo_tnc_content_X_a">Termos do DOM</span>${renderTnCScript('Termos do script')}`;

      expect(parser.extractIndividualCouponTerms(html)).toBe('Termos do DOM');
    });

    it('devolve null sem span nem script', () => {
      expect(parser.extractIndividualCouponTerms('<p>nada</p>')).toBeNull();
      expect(parser.extractIndividualCouponTerms('')).toBeNull();
    });
  });
});
