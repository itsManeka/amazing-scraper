/**
 * Normalises an Amazon product image URL to the `._SL500_` size suffix.
 *
 * - URLs that already contain a dimension suffix (`._SX\d+_`, `._SY\d+_`, `._SL\d+_`,
 *   `._AC_\w+_`) have that suffix replaced by `._SL500_`.
 * - URLs that end with `V1_.jpg` (no dimension suffix) get `._SL500_` inserted before `.jpg`.
 * - All other URLs are returned unchanged.
 */
export function normalizeAmazonImageUrl(url: string): string {
  // Replace existing dimension suffix with ._SL500_
  const withSuffix = url.replace(/\._(?:SX\d+|SY\d+|SL\d+|AC(?:_\w+)?)_\./, '._SL500_.');
  if (withSuffix !== url) {
    return withSuffix;
  }

  // Insert ._SL500_ before .jpg when the URL ends with V1_.jpg (no suffix present)
  if (/V1_\.jpg$/i.test(url)) {
    return url.replace(/\.jpg$/i, '._SL500_.jpg');
  }

  return url;
}
