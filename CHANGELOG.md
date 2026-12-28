# Changelog

All notable changes to this project will be documented in this file.

This file follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html). It is edited by hand in the PR that bumps the `version` in `package.json`.

## [Unreleased]

## [2.0.3] - 2026-12-28

### Fixed

- Individual coupon terms read from the `renderTnC` script no longer leave fragments of HTML markup in the text. The markup is parsed as HTML and only the text is kept: attributes and comments are dropped, entities are decoded, and the content of `script`, `style`, `noscript`, `iframe`, `noembed`, `noframes` and `template` is removed. A `<` that does not open a tag (such as `<R$50`) stays as text. The returned text is plain text, so anyone who renders it must escape it.

## [2.0.2] - 2026-12-20

### Changed

- CI and repository maintenance only; the published code is the same as 2.0.1. The release workflow now runs the full CI before publishing.

## [2.0.1] - 2026-12-09

### Security

- Forensic degrade capture (`FORENSIC_DEGRADE_CAPTURE_DIR`) sanitizes the ASIN in the dump file names: characters outside `[A-Za-z0-9_-]` become `_`, so an ASIN with `../` or a path separator can no longer write outside the capture directory.
- `AxiosHttpClient` no longer writes cookie values to the log. The `Session cookies` entry now lists only cookie names (`{ names }`); before, every cookie except three login cookies went out with its value, including `session-id` and `ubid-acbbr`.

## [2.0.0] - 2026-12-02

### Changed

- **Breaking:** `engines.node` is now `>=22.0.0` (it was `>=20.0.0`). Upgrade the runtime to Node 22 or later before updating the library.
- Development tooling moved to ESLint 9 (flat config) and `@types/node` 22. This only affects contributors; the public API is unchanged.

### Security

- Dependencies updated; `npm audit` reports no high or critical vulnerabilities.

# [1.18.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.17.0...v1.18.0) (2026-04-24)


### Bug Fixes

* **parser:** drop <title> check from isDegradedProductPage heuristic ([4b36843](https://github.com/itsmaneka/amazing-scraper/commit/4b368437da35c1f20a41f963f84635e004690f50)), closes [#productTitle](https://github.com/itsmaneka/amazing-scraper/issues/productTitle) [#productTitle](https://github.com/itsmaneka/amazing-scraper/issues/productTitle) [#productTitle](https://github.com/itsmaneka/amazing-scraper/issues/productTitle)


### Features

* **FetchProduct:** add forensic degrade capture functionality ([a80d10a](https://github.com/itsmaneka/amazing-scraper/commit/a80d10a91b4ba6459cd65c6818630b23a2adb0f1))

# [1.17.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.16.0...v1.17.0) (2026-04-24)


### Features

* **scraper:** mitigate session degrade via recycling + reactive retry ([8afd4cd](https://github.com/itsmaneka/amazing-scraper/commit/8afd4cdd6ec5f34eef3d9cc7ba6c4c3239e4b5f2))

# [1.16.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.15.0...v1.16.0) (2026-04-23)


### Features

* **parser:** carry discriminating flags on all couponInfos entries ([aab34cd](https://github.com/itsmaneka/amazing-scraper/commit/aab34cd171eedd2527c2578f98e9b24d7ac4fb4a))

# [1.15.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.14.1...v1.15.0) (2026-04-22)


### Features

* **parser:** detect all coupons on a product page ([1bedb32](https://github.com/itsmaneka/amazing-scraper/commit/1bedb32c980abafc2d1c2a9482ea072a461d4e0a))

## [1.14.1](https://github.com/itsmaneka/amazing-scraper/compare/v1.14.0...v1.14.1) (2026-04-22)


### Bug Fixes

* **parser:** scope coupon code extraction to source container ([79841af](https://github.com/itsmaneka/amazing-scraper/commit/79841af9bd3d8b4cda6542f83990b98f2f823a38))

# [1.14.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.13.1...v1.14.0) (2026-04-22)


### Features

* **scraper:** extract applicable coupon products and expiration ([24bec98](https://github.com/itsmaneka/amazing-scraper/commit/24bec98dd403d9d03017bf881a8f09d003fa4c1c))

## [1.13.1](https://github.com/itsmaneka/amazing-scraper/compare/v1.13.0...v1.13.1) (2026-04-20)


### Bug Fixes

* **parser:** extract coupon code via "Insira o código" regex ([1be0d2d](https://github.com/itsmaneka/amazing-scraper/commit/1be0d2deb93d6fc6cacd085e283889ad5d1cfecd)), closes [#centerCol](https://github.com/itsmaneka/amazing-scraper/issues/centerCol) [#apex_desktop](https://github.com/itsmaneka/amazing-scraper/issues/apex_desktop) [#promoPriceBlockMessage_feature_div](https://github.com/itsmaneka/amazing-scraper/issues/promoPriceBlockMessage_feature_div)

# [1.13.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.12.2...v1.13.0) (2026-04-20)


### Features

* **parser:** detect applicable coupons (Aplicar cupom de X%) ([0d3e19a](https://github.com/itsmaneka/amazing-scraper/commit/0d3e19a528b5b4d6348e73cfeb4f7692856bf1cb))

## [1.12.2](https://github.com/itsmaneka/amazing-scraper/compare/v1.12.1...v1.12.2) (2026-04-17)


### Bug Fixes

* **parser:** reject pre-order informative promos as individual coupons ([0b0cd25](https://github.com/itsmaneka/amazing-scraper/commit/0b0cd25b27b176abe650fe02a49965a1ac0fba4e))

## [1.12.1](https://github.com/itsmaneka/amazing-scraper/compare/v1.12.0...v1.12.1) (2026-04-17)


### Bug Fixes

* **parser:** accept relative href in BXGY pattern 4 ([92aba0c](https://github.com/itsmaneka/amazing-scraper/commit/92aba0c6a0283cda93850a93c5527748ccfda048))

# [1.12.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.11.2...v1.12.0) (2026-04-17)


### Features

* **parser:** detect BXGY (buy-x-get-y) coupons ([bda94ee](https://github.com/itsmaneka/amazing-scraper/commit/bda94ee61c48a678157787c1da28d4e59fa75e5c))

## [1.11.2](https://github.com/itsmaneka/amazing-scraper/compare/v1.11.1...v1.11.2) (2026-04-17)


### Bug Fixes

* **parser:** strip <script>/<style> in PSP coupon path to avoid HANDLER false positive ([8ee35be](https://github.com/itsmaneka/amazing-scraper/commit/8ee35bebd1a1576d9d3a23e02fd4ee81d31ee20b))

## [1.11.1](https://github.com/itsmaneka/amazing-scraper/compare/v1.11.0...v1.11.1) (2026-04-16)


### Bug Fixes

* **parser:** clean CSS leak and parse "cupom: XXXX" pattern in coupon parser ([b3cd088](https://github.com/itsmaneka/amazing-scraper/commit/b3cd088c5039fe9da0e1261077c143ce412ca7a4))

# [1.11.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.10.1...v1.11.0) (2026-04-15)


### Features

* **f20:** add discountText field to IndividualCouponInfo and extract badge value in parser ([a5befeb](https://github.com/itsmaneka/amazing-scraper/commit/a5befeb3522bfaa305e629d74cd16bbf01a2262f))

## [1.10.1](https://github.com/itsmaneka/amazing-scraper/compare/v1.10.0...v1.10.1) (2026-04-15)


### Bug Fixes

* **parser:** extract terms_text from coupon popover correctly ([32091ca](https://github.com/itsmaneka/amazing-scraper/commit/32091cae0ab380d1f6f594df0b7ef431239ef5c4))

# [1.10.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.9.0...v1.10.0) (2026-04-14)


### Features

* **scraper:** individual coupon detection and terms fetch with SSRF guard ([f284b84](https://github.com/itsmaneka/amazing-scraper/commit/f284b844324a08e47932bb1ce3896bef4412b34e))

# [1.9.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.8.1...v1.9.0) (2026-04-13)


### Features

* **parser:** normalizar \u00a0 em coupon metadata + fixture "R$ X off" ([430f576](https://github.com/itsmaneka/amazing-scraper/commit/430f57626a1089db5cf1a6e1247e60b536eba249))

## [1.8.1](https://github.com/itsmaneka/amazing-scraper/compare/v1.8.0...v1.8.1) (2026-04-11)


### Bug Fixes

* **security:** update axios to 1.15.0 to resolve critical SSRF vulnerabilities ([a9fee1d](https://github.com/itsmaneka/amazing-scraper/commit/a9fee1dbc6d8ba67580f5a498b49ab9279108a3f))

# [1.8.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.7.0...v1.8.0) (2026-04-11)


### Features

* **f12:** implement coupon code extraction in amazing-scraper (T2, T7) ([0616c25](https://github.com/itsmaneka/amazing-scraper/commit/0616c25ab75d4534830f21faac2610bf605c8242))

# [1.7.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.6.0...v1.7.0) (2026-04-11)


### Features

* **T1:** remove sourceAsin from CouponResult and ExtractCouponProducts ([285248c](https://github.com/itsmaneka/amazing-scraper/commit/285248c802b9861efd6f6539dbba61288e29e940))

# [1.6.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.5.1...v1.6.0) (2026-03-28)


### Features

* add null-safe price handling and price_not_found errors ([d41bbe4](https://github.com/itsmaneka/amazing-scraper/commit/d41bbe4026c4aa66696d1168ac3df4685049b2e9))

## [1.5.1](https://github.com/itsmaneka/amazing-scraper/compare/v1.5.0...v1.5.1) (2026-03-27)


### Bug Fixes

* **release:** add build step before semantic-release publish ([675160d](https://github.com/itsmaneka/amazing-scraper/commit/675160df507c80ca0c0fa63b4f1bc747735757fa))

# [1.5.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.4.0...v1.5.0) (2026-03-27)


### Features

* align fetchProduct output with PA-API format (v1.4.0) ([146bd48](https://github.com/itsmaneka/amazing-scraper/commit/146bd484e49f438d62759beac92134e50f7d39c9))

# [1.4.0](https://github.com/itsmaneka/amazing-scraper/compare/v1.3.0...v1.4.0) (2026-03-24)


### Features

* export ScrapedAmazonProduct entity and price/product conversion utilities ([b4828d5](https://github.com/itsmaneka/amazing-scraper/commit/b4828d55bdce3182a39aa69effb2f8ccb38c62c1))
