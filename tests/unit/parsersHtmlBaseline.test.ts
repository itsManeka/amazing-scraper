/**
 * Characterization of the parser methods that read `.html()`, recorded with parse5 7.3.0 before the
 * parse5 8 upgrade (f908 T2a). parse5 8 escapes `<` and `>` in attributes; the extraction must not change.
 * Expected values are literals copied from that run: a failure means the extraction changed.
 */
import * as fs from 'fs';
import * as path from 'path';
import { CouponInfoParser } from '../../src/infrastructure/parsers/CouponInfoParser';
import { CouponTermsParser } from '../../src/infrastructure/parsers/CouponTermsParser';

const fixturesDir = path.join(__dirname, '..', 'fixtures');

const listFixtures = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFixtures(full) : [path.relative(fixturesDir, full).split(path.sep).join('/')];
  });

/** Child element whose attribute carries `<` and `>`, so the container's `.html()` serialises them. */
const ANGLE_ATTRIBUTE_CHILD = `<span data-state='{"label":"a<b>c"}'></span>`;

const promotionContainer = (itemId: string, inner: string): string =>
  `<div data-csa-c-owner="PromotionsDiscovery" data-csa-c-item-id="${itemId}">${inner}${ANGLE_ATTRIBUTE_CHILD}</div>`;

const APPLICABLE_WITH_PSP_LINK = promotionContainer(
  'amzn1.asin.B0SYNTH001:amzn1.promotion.APPLY10',
  '<span id="couponTextAPPLY10">Aplicar cupom de 10%</span>' +
    '<a href="/promotion/psp/APPLY10?redirectAsin=B0SYNTH001">Ver Itens Participantes</a>',
);

const noExtraction = () => ({ all: [], psp: null, individual: null, terms: null });

const pspOnly = (promotionId: string, redirectAsin: string, merchantId: string, couponCode: string | null) => ({
  promotionId,
  redirectAsin,
  redirectMerchantId: merchantId,
  promotionMerchantId: merchantId,
  couponCode,
});

const listed = (promotionId: string, couponCode: string | null) => pspOnly(promotionId, '', '', couponCode);

const termsUrl = (promotionId: string) =>
  `/promotion/details/popup/${promotionId}?ref=cxcw_bxgx_tc_${promotionId}&source=dp_cxcw`;

const participatingUrl = (kind: 'psp' | 'applicable') =>
  `https://www.amazon.com.br/promotion/${kind}/A227SUYAFEZIRF?ref=clp_external&redirectAsin=B0D47Y3PQY` +
  '&redirectMerchantId=A2SVSWCYO9DMJB&ref=cxcw_clp_A227SUYAFEZIRF&source=dp_cxcw';

const compraNoApp = {
  promotionId: 'AMB0EETS19SS4',
  couponCode: 'COMPRANOAPP',
  redirectAsin: '',
  redirectMerchantId: '',
  promotionMerchantId: '',
  isIndividual: true,
  discountText: 'R$20',
  description: 'Insira o código COMPRANOAPP na hora do pagamento.  Na sua primeira compra na Amazon. Válido somente no app',
  termsUrl: termsUrl('AMB0EETS19SS4'),
};

const applicable10 = (url: string | null) => ({
  promotionId: 'AF12ZU9VE9JOE',
  couponCode: null,
  redirectAsin: '',
  redirectMerchantId: '',
  promotionMerchantId: '',
  isApplicable: true,
  discountPercent: 10,
  participatingProductsUrl: null,
  description: 'Aplicar Cupom de 10%',
  termsUrl: url,
});

const applicable10Page = () => ({
  all: [applicable10(termsUrl('AF12ZU9VE9JOE')), compraNoApp],
  psp: null,
  individual: {
    promotionId: 'AF12ZU9VE9JOE',
    couponCode: null,
    discountText: null,
    description: 'Aplicar Cupom de 10%',
    termsUrl: termsUrl('AF12ZU9VE9JOE'),
    isIndividual: true,
    isApplicable: true,
    participatingProductsUrl: null,
    discountPercent: 10,
  },
  terms: null,
});

const applicable15Page = (kind: 'psp' | 'applicable') => {
  const shared = {
    promotionId: 'A227SUYAFEZIRF',
    couponCode: null,
    isApplicable: true,
    discountPercent: 15,
    participatingProductsUrl: participatingUrl(kind),
    description: 'Aplicar Cupom de 15%    Ver itens participantes    |',
    termsUrl: termsUrl('A227SUYAFEZIRF'),
  };
  return {
    all: [{ ...shared, redirectAsin: '', redirectMerchantId: '', promotionMerchantId: '' }, compraNoApp],
    psp: null,
    individual: { ...shared, discountText: null, isIndividual: true },
    terms: null,
  };
};

const vemNoAppPage = () => {
  const shared = {
    promotionId: 'ATVO4IBO0PTIE',
    couponCode: 'VEMNOAPP',
    discountText: 'R$20',
    description: 'Insira o código VEMNOAPP na hora do pagamento.  Válido na sua primeira compra no app',
    termsUrl: termsUrl('ATVO4IBO0PTIE'),
    isIndividual: true,
  };
  return {
    all: [{ ...shared, redirectAsin: '', redirectMerchantId: '', promotionMerchantId: '' }],
    psp: null,
    individual: shared,
    terms: null,
  };
};

const bxgyProductPage = () => ({
  all: [],
  psp: pspOnly('A3TBV928F3J7NX', 'B01MZCQ0YX', 'A2EB9PYM83FCP9', null),
  individual: null,
  terms: null,
});

const appPopupTerms =
  '* Promoção válida exclusivamente para compras na loja Amazon do Brasil (http://www.amazon.com.br).\n' +
  '* Esta promoção se aplica somente aos clientes que estão comprando no aplicativo Amazon Shopping pela primeira vez.\n' +
  '* Esta promoção somente poderá ser utilizada para compra de produtos físicos através do aplicativo Amazon Shopping.\n' +
  '* Taxas de frete aplicáveis conforme política vigente no momento da compra.\n' +
  '* Esta promoção não é válida para conteúdo digital, como eBooks.\n' +
  '* Cada cliente/conta poderá usufruir desta promoção apenas uma vez, em um único pedido.\n' +
  '* A oferta é válida para pedidos a partir de R$ 80 (oitenta reais) de produtos elegíveis, excluindo custos de envio e de embalagem para presente.\n' +
  '* No caso de devolução parcial, a promoção será aplicada apenas ao total dos produtos não devolvidos, desde que o valor seja igual ou superior a R$ 80.\n' +
  '* O preço exibido na página de detalhes de cada um dos produtos elegíveis será o valor integral, sem o desconto.\n' +
  '* O benefício máximo que você pode receber com esta promoção é limitado a R$ 20 (vinte reais).\n' +
  '* Válido até 30 de abril de 2026 às 23:59. Créditos não utilizados até a data limite perderão a validade.\n' +
  '* Em caso de devolução de algum produto adquirido nesta promoção, o valor a ser reembolsado será o efetivamente pago, e não o valor original do produto fora da promoção.\n' +
  '* Itens colocados no Carrinho cuja compra não seja concluída durante o período da promoção deixarão de ser elegíveis após o término da promoção.\n' +
  '* Esta promoção pode ser revogada ou alterada a qualquer momento pela Amazon.com.br.\n' +
  '* Para usufruir desta promoção, é necessário ter uma conta válida na Amazon.com.br, o aplicativo Amazon Shopping em seu smartphone e uma forma de pagamento válida vinculada a essa conta, além das demais condições descritas acima.\n' +
  '* Esta oferta é individual e intransferível, não podendo ser vendida ou resgatada em dinheiro.\n' +
  '* Para fins de emissão de recibo ou outro documento fiscal, o valor equivalente ao desconto concedido poderá ser distribuído entre diversos produtos.\n' +
  '* Em caso de violação de qualquer destes termos e condições, a promoção perderá a validade.';

const appPopupPage = () => ({ all: [], psp: null, individual: null, terms: appPopupTerms });

const fixedOffTerms =
  'Esta promoção somente poderá ser utilizado para compra de produtos físicos. A seleção dos itens elegíveis poderá ser alterada a qualquer tempo, independentemente de aviso prévio.\n' +
  'Taxas de frete aplicáveis conforme política vigente no momento da compra;\n' +
  'Esta promoção é válida apenas para produtos vendidos pela Amazon.com.br e não por vendedores terceiros (mesmo que enviados pela Amazon).\n' +
  'Esta promoção não é válida para conteúdo digital.\n' +
  ' \n' +
  'Esta promoção é aplicável somente para compras realizadas no aplicativo.\n' +
  'Esta promoção somente poderá ser utilizado para compra de produtos elegíveis listados nesta página\n' +
  'Cada cliente/conta poderá usufruir desta promoção apenas uma vez, em um único pedido.\n' +
  'Os produtos devem ser comprados em um único pedido e enviados utilizando o mesmo tipo de frete para um único endereço.\n' +
  'Esta promoção não pode ser combinada com outras promoções ou ofertas;\n' +
  'Para se beneficiar da promoção, o cliente deverá selecionar 1 (um) ou mais produtos elegíveis e realizar o processo de compra. Na página de finalização do pedido, você visualizará o desconto sobre os produtos elegíveis. No caso de devolução parcial, a promoção será aplicada apenas aos produtos não devolvidos, desde que a quantidade seja igual ou superior a 1 (um) \n' +
  'O preço exibido na página de detalhes de cada um dos produtos elegíveis será o valor integral, sem o desconto;\n' +
  'Esta promoção é por tempo limitado, expirando às 23h59 do dia 12-04-2026 ou enquanto durarem os estoques.\n' +
  'Em caso de devolução de algum produto adquirido nesta promoção, o valor a ser reembolsado será o efetivamente pago, e não o valor original do produto fora da promoção.\n' +
  'Itens colocados no Carrinho cuja compra não seja concluída durante o período da promoção deixarão de ser elegíveis após o término da promoção;\n' +
  'Esta promoção pode ser revogada ou alterada a qualquer momento pela Amazon.com.br.\n' +
  'Para usufruir desta promoção, é necessário ter uma conta válida na Amazon.com.br e uma forma de pagamento válida vinculada a essa conta\n' +
  'Esta oferta é individual e intransferível, não pode ser vendida ou resgatada em dinheiro.\n' +
  'Para fins de emissão de recibo ou outro documento fiscal, o valor equivalente ao desconto concedido poderá ser distribuído entre diversos produtos;\n' +
  'Em caso de violação de qualquer destes termos e condições, a promoção perderá a validade;\n' +
  'Oferta válida para compras na Amazon.com.br.';

const bxgyPspTerms =
  'Se algum dos produtos relacionados à promoção for devolvido, a taxa de devolução será equivalente ao valor final da transação, sujeita às políticas de devolução localizadas no Amazon.com.br.Itens colocados no Carrinho cuja compra não seja concluída durante o período da promoção deixarão de ser elegíveis após o término da promoçãoPara usufruir desta promoção, é necessário ter uma conta válida na Amazon.com.br e uma forma de pagamento válida vinculada a essa contaA oferta aplica somente para os produtos incluídos na seleção anterior e que sejam vendidos e enviados pela Amazon Estados Unidos. Não se aplica a produtos vendidos pela Amazon Brasil, vendedores terceiros ou em qualquer outra página acessível através de Amazon.com.br.Esta oferta é individual e intransferível, não pode ser vendida ou resgatada em dinheiroA oferta não se aplica a conteúdos digitais nem cartões de presente.O desconto (mesmo que seja aplicado diretamente na conta) aplica-se apenas na compra dos produtos participantes desta promoção e não pode ser resgatado por cartões de presente da Amazon.com.br, nem creditado no seu Saldo Amazon.Se você infringir os termos e condições da oferta, não será elegível para a promoção.A Amazon se reserva o direito de modificar ou cancelar a promoção a qualquer momento e de informá-lo através dos mesmos canais pelos quais a promoção foi oferecida.Para informações sobre parcelamentos de cartões sem juros, consulte aquiA promoção aplica-se somente na compra mínima de $2 produtos vendidos e enviados pela Amazon Estados Unidos. Os custos de envio, impostos de importação, manuseio e embalagem para presente não são considerados para determinar o valor mínimo da compra. O preço exibido na página de detalhes de cada um dos produtos elegíveis será o valor integral, sem o desconto.';

const EXPECTED: Record<string, unknown> = {
  'coupon-page-fixed-off.html': {
    all: [],
    psp: listed('A2U0CQXJULUZFI', null),
    individual: null,
    terms: fixedOffTerms,
  },
  'coupon-page.html': noExtraction(),
  'coupons/applicable/coupon-page-coupon-04.html': noExtraction(),
  'coupons/applicable/product-coupon-03-real.html': applicable10Page(),
  'coupons/applicable/product-coupon-03.html': applicable10Page(),
  'coupons/applicable/product-coupon-04-real.html': applicable15Page('psp'),
  'coupons/applicable/product-coupon-04.html': applicable15Page('applicable'),
  'coupons/applicable/terms-popup-coupon-03.html': {
    all: [],
    psp: null,
    individual: null,
    terms:
      '* Válido até 30 de abril de 2026 às 23:59\n' +
      '* Promoção aplicável apenas uma vez por cliente\n' +
      '* Não acumula com outras promoções\n' +
      '* Esta promoção pode ser revogada a qualquer momento',
  },
  'coupons/applicable/terms-popup-coupon-04.html': {
    all: [],
    psp: null,
    individual: null,
    terms:
      '* Válido até 15 de julho de 2026 às 18:30\n' +
      '* Desconto de 15% em produtos selecionados\n' +
      '* Máximo de desconto: R$ 100\n' +
      '* Promoção válida apenas na loja Amazon Brasil\n' +
      '* Não pode ser combinada com cupons de código',
  },
  'coupons/bxgy/product-page-raw.html': bxgyProductPage(),
  'coupons/bxgy/product-page.html': bxgyProductPage(),
  'coupons/bxgy/psp-page.html': {
    all: [],
    psp: listed('A3TBV928F3J7NX', null),
    individual: null,
    terms: bxgyPspTerms,
  },
  'coupons/coupon-01-product.html': {
    all: [],
    psp: pspOnly('A67QHPGNP0ROI', 'B0FL2NHLD7', 'A1ZZFT5FULY4LN', 'GEEK15'),
    individual: null,
    terms: null,
  },
  'coupons/coupon-02-product.html': {
    all: [],
    psp: pspOnly('A3CXV71UZUM54O', 'B088C4QZV2', 'A1ZZFT5FULY4LN', 'OBRA15'),
    individual: null,
    terms: null,
  },
  'coupons/coupon-05-product.html': {
    all: [compraNoApp, listed('A32IKNS6LFS4SH', null)],
    psp: pspOnly('A32IKNS6LFS4SH', 'B0BFYX32MW', 'A1ZZFT5FULY4LN', null),
    individual: null,
    terms: null,
  },
  'coupons/coupon-06-product.html': {
    all: [listed('A359G0XL8F8HRC', 'BRINQUEDOS30'), compraNoApp, listed('AQN8RX8K6UGUQ', 'PUZZLES20')],
    psp: pspOnly('A359G0XL8F8HRC', 'B09BBB4L2B', 'A1ZZFT5FULY4LN', 'BRINQUEDOS30'),
    individual: null,
    terms: null,
  },
  'degraded-product-page.html': noExtraction(),
  'healthy-product-page.html': noExtraction(),
  'new-product.html': vemNoAppPage(),
  'product-cupom-handler.html': {
    all: [applicable10(null), listed('A2H4XVUW6JIA5J', 'OLHACUPOM')],
    psp: pspOnly('A2H4XVUW6JIA5J', 'B0GFMC7BHK', 'A36C1TOAJU7QLE', 'OLHACUPOM'),
    individual: null,
    terms: null,
  },
  'product-page-with-coupon.html': {
    all: [],
    psp: listed('A3VORWOZYX3I4M', 'FJOVKLWWIZXM'),
    individual: null,
    terms: null,
  },
  'product-preorder-promo.html': vemNoAppPage(),
  'product-with-individual-coupon.html': vemNoAppPage(),
  'terms-popup-fragment.html': appPopupPage(),
  'terms-popup-lampada-raw.html': appPopupPage(),
  'terms-popup-lampada.html': appPopupPage(),
};

describe('parsers HTML baseline (parse5 upgrade)', () => {
  const info = new CouponInfoParser();
  const terms = new CouponTermsParser();

  it('C4226: extractAllCoupons devolve cupom aplicavel, nao PSP, para conteiner aplicavel com link PSP', () => {
    expect(info.extractAllCoupons(APPLICABLE_WITH_PSP_LINK)).toEqual([
      {
        promotionId: 'APPLY10',
        couponCode: null,
        redirectAsin: '',
        redirectMerchantId: '',
        promotionMerchantId: '',
        isApplicable: true,
        discountPercent: 10,
        participatingProductsUrl: '/promotion/psp/APPLY10?redirectAsin=B0SYNTH001',
        description: 'Aplicar cupom de 10%',
        termsUrl: null,
      },
    ]);
  });

  it('C4227: extractAllCoupons devolve PSP com promotionId e codigo para conteiner sem texto aplicavel', () => {
    const html = promotionContainer(
      'amzn1.asin.B0SYNTH002:amzn1.promotion.PSPONLY1',
      '<span>Economize com o cupom GEEKTEST</span><a href="/promotion/psp/PSPONLY1">Ver detalhes</a>',
    );

    expect(info.extractAllCoupons(html)).toEqual([
      {
        promotionId: 'PSPONLY1',
        redirectAsin: '',
        redirectMerchantId: '',
        promotionMerchantId: '',
        couponCode: 'GEEKTEST',
      },
    ]);
  });

  it('C4228: extractCouponInfo nao devolve como PSP o link dentro de conteiner aplicavel', () => {
    expect(info.extractCouponInfo(APPLICABLE_WITH_PSP_LINK)).toEqual(null);
  });

  it('C4229: extractCouponInfo acha pelo fallback o caminho PSP que so existe em atributo', () => {
    const html = promotionContainer(
      'amzn1.asin.B0SYNTH003:amzn1.promotion.JSONPSP1',
      `<span data-payload='{"label":"<b>","url":"/promotion/psp/JSONPSP1"}'>Oferta</span>`,
    );

    expect(info.extractCouponInfo(html)).toEqual({
      promotionId: 'JSONPSP1',
      redirectAsin: 'B0SYNTH003',
      redirectMerchantId: '',
      promotionMerchantId: '',
      couponCode: null,
    });
  });

  it('C4230: extractIndividualCouponTerms le o renderTnC com atributo contendo ">" no TNC_CONTENT', () => {
    const content = "Regra 1 <span data-x='a>b'>valida ate 1 de maio de 2026</span>";
    const html =
      '<span id="promo_tnc_content_SYNTH_a"></span>' +
      `<script>tncComponent.renderTnC({"tncSectionContentMap":{"TNC_CONTENT":${JSON.stringify(content)}}});</script>`;

    // The HTML parser reads the <span> as a tag, so its attribute (with ">") is dropped and only the text stays.
    expect(terms.extractIndividualCouponTerms(html)).toEqual('Regra 1 valida ate 1 de maio de 2026');
  });

  it('C4231: cada fixture mantem o retorno dos quatro metodos que leem .html()', () => {
    const files = listFixtures(fixturesDir).sort();
    expect(files).toEqual(Object.keys(EXPECTED).sort());

    for (const file of files) {
      const html = fs.readFileSync(path.join(fixturesDir, file), 'utf-8');
      const actual = {
        all: info.extractAllCoupons(html),
        psp: info.extractCouponInfo(html),
        individual: info.extractIndividualCouponInfo(html),
        terms: terms.extractIndividualCouponTerms(html),
      };

      expect({ file, ...actual }).toEqual({ file, ...(EXPECTED[file] as object) });
    }
  }, 60_000);
});
