import { normalizeAmazonImageUrl } from '../../src/infrastructure/parsers/normalizeAmazonImageUrl';

describe('normalizeAmazonImageUrl', () => {
  it('replaces an existing dimension suffix with ._SL500_', () => {
    expect(normalizeAmazonImageUrl('https://m.media-amazon.com/images/I/abc._SX300_.jpg')).toBe(
      'https://m.media-amazon.com/images/I/abc._SL500_.jpg',
    );
  });

  it('inserts ._SL500_ before .jpg when the URL ends with V1_.jpg', () => {
    expect(normalizeAmazonImageUrl('https://m.media-amazon.com/images/I/abc_V1_.jpg')).toBe(
      'https://m.media-amazon.com/images/I/abc_V1_._SL500_.jpg',
    );
  });

  it('returns the input untouched when there is nothing to normalise', () => {
    const url = 'https://m.media-amazon.com/images/I/abc.png';
    expect(normalizeAmazonImageUrl(url)).toBe(url);
  });
});
