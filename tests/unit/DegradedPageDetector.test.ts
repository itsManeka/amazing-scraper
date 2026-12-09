import { CheerioDegradedPageDetector } from '../../src/infrastructure/parsers/CheerioDegradedPageDetector';

const DEGRADED_HTML = '<html><head><title></title></head><body><div id="dp-container"></div></body></html>';

const HEALTHY_HTML = `
  <!DOCTYPE html>
  <html>
    <head><title>Product Name | Amazon.com.br</title></head>
    <body>
      <h1 id="productTitle">Amazing Product</h1>
      <div id="priceblock_ourprice">R$ 99,90</div>
    </body>
  </html>
`;

describe('CheerioDegradedPageDetector', () => {
  const detector = new CheerioDegradedPageDetector();

  it('returns true for degraded HTML and false for a normal product page (delegates to isDegradedProductPage)', () => {
    expect(detector.isDegraded(DEGRADED_HTML)).toBe(true);
    expect(detector.isDegraded(HEALTHY_HTML)).toBe(false);
  });

  it('returns true for empty HTML (no productTitle and no prices)', () => {
    expect(detector.isDegraded('')).toBe(true);
  });

  it('returns false when productTitle is present but no price (single condition is not degraded)', () => {
    const html = '<html><body><h1 id="productTitle">Only Title</h1></body></html>';
    expect(detector.isDegraded(html)).toBe(false);
  });
});
