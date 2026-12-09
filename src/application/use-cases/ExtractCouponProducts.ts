import { Product, CouponInfo, CouponResult, CouponMetadata } from '../../domain/entities';
import { ScraperError } from '../../domain/errors';
import { AMAZON_BASE_URL } from '../http/amazonConstants';
import { buildGetHeaders } from '../http/buildHeaders';
import { HttpClient, HttpResponse } from '../ports/HttpClient';
import { HtmlParser } from '../ports/HtmlParser';
import { Logger } from '../ports/Logger';
import { RetryPolicy } from '../ports/RetryPolicy';
import { UserAgentProvider } from '../ports/UserAgentProvider';
import { CouponProductPager } from '../services/CouponProductPager';
import { SessionRecycler } from '../services/SessionRecycler';
import type { DelayConfig, PaginationLimits, ProductInfoItem } from './CouponProductTypes';

export type { DelayConfig, PaginationLimits } from './CouponProductTypes';

/**
 * Extracts all products participating in an Amazon coupon promotion.
 * Receives pre-extracted `CouponInfo` and handles CSRF token retrieval and pagination.
 */
export class ExtractCouponProducts {
  private readonly pager: CouponProductPager;

  constructor(
    private readonly httpClient: HttpClient,
    private readonly htmlParser: HtmlParser,
    private readonly logger: Logger,
    private readonly userAgentProvider: UserAgentProvider,
    private readonly retryPolicy: RetryPolicy,
    onBlocked?: (error: ScraperError) => Promise<void>,
    delayConfig?: DelayConfig,
    paginationLimits?: PaginationLimits,
    private readonly sessionRecycler?: SessionRecycler,
  ) {
    this.pager = new CouponProductPager({
      httpClient,
      userAgentProvider,
      retryPolicy,
      logger,
      delay: (ms: number): Promise<void> => this.delay(ms),
      onBlocked,
      sessionRecycler,
      delayConfig,
      paginationLimits,
    });
  }

  /**
   * Extracts all products participating in the given coupon promotion.
   *
   * @param couponInfo - Coupon promotion data previously extracted from a product page via `FetchProduct`.
   */
  async execute(couponInfo: CouponInfo): Promise<CouponResult> {
    this.logger.info('Starting coupon extraction', { promotionId: couponInfo.promotionId });

    const productUrl = `${AMAZON_BASE_URL}/dp/${couponInfo.redirectAsin}`;

    const couponPageUrl = this.buildCouponPageUrl(couponInfo);
    const { csrfToken, couponReferer, metadata } = await this.fetchCouponPageData(couponPageUrl, productUrl);

    const products = await this.pager.collect<Product>({
      session: { csrfToken, referer: couponReferer },
      payloadFields: {
        promotionId: couponInfo.promotionId,
        redirectAsin: couponInfo.redirectAsin,
        redirectMerchantId: couponInfo.redirectMerchantId,
        promotionMerchantId: couponInfo.promotionMerchantId,
      },
      collect: (item): Product => this.mapProduct(item),
      countKey: 'totalProducts',
      progressKey: 'totalSoFar',
      onForbidden: async () => {
        const refreshed = await this.fetchCouponPageData(this.buildCouponPageUrl(couponInfo), productUrl);
        return { csrfToken: refreshed.csrfToken, referer: refreshed.couponReferer };
      },
    });

    this.logger.info('Extraction complete', { totalProducts: products.length });

    return {
      promotionId: couponInfo.promotionId,
      totalProducts: products.length,
      products,
      metadata,
    };
  }

  private async fetchCouponPageData(
    couponPageUrl: string,
    referer: string,
  ): Promise<{ csrfToken: string; couponReferer: string; metadata: CouponMetadata }> {
    const userAgent = this.userAgentProvider.get();
    const headers = buildGetHeaders(userAgent, referer);
    const response = await this.getWithRetry(couponPageUrl, headers);

    // Record the request for preventive session recycling
    this.sessionRecycler?.recordRequest();

    await this.pager.assertNoCaptcha(response);

    if (response.status === 403 || response.status === 503) {
      const error = new ScraperError('blocked', { url: couponPageUrl, status: response.status });
      await this.pager.notifyBlocked(error);
      throw error;
    }

    const csrfToken = this.htmlParser.extractCsrfToken(response.data);
    if (!csrfToken) {
      const error = new ScraperError('csrf_not_found', { url: couponPageUrl });
      await this.pager.notifyBlocked(error);
      throw error;
    }

    const metadata = this.htmlParser.extractCouponMetadata(response.data);

    this.logger.info('CSRF token extracted');
    return { csrfToken, couponReferer: couponPageUrl, metadata };
  }

  private async getWithRetry(url: string, headers: Record<string, string>): Promise<HttpResponse> {
    let attempt = 0;

    while (true) {
      await this.pager.randomDelay();

      let response: HttpResponse;
      try {
        response = await this.httpClient.get(url, headers);
      } catch (err) {
        const decision = this.retryPolicy.evaluate({ attempt, statusCode: 0, errorType: 'network' });
        if (decision.shouldRetry) {
          this.logger.warn('Network error on GET, retrying', { url, attempt, delayMs: decision.delayMs });
          await this.delay(decision.delayMs);
          attempt++;
          continue;
        }
        const error = new ScraperError(
          'blocked',
          { url, cause: String(err) },
          { retryable: true, suggestedCooldownMs: 30_000 },
        );
        await this.pager.notifyBlocked(error);
        throw error;
      }

      if (response.status === 403 || response.status === 503) {
        const decision = this.retryPolicy.evaluate({ attempt, statusCode: response.status, errorType: 'http' });
        if (decision.shouldRetry) {
          this.logger.warn(`${response.status} on coupon page, retrying`, { url, attempt, delayMs: decision.delayMs });
          await this.delay(decision.delayMs);
          attempt++;
          continue;
        }
      }

      return response;
    }
  }

  private buildCouponPageUrl(couponInfo: CouponInfo): string {
    const params = new URLSearchParams({
      redirectAsin: couponInfo.redirectAsin,
      redirectMerchantId: couponInfo.redirectMerchantId,
    });
    return `${AMAZON_BASE_URL}/promotion/psp/${couponInfo.promotionId}?${params.toString()}`;
  }

  private mapProduct(item: ProductInfoItem): Product {
    return {
      asin: item.asin,
      title: item.title,
      price: item.priceInfo?.priceToPay?.displayString ?? '',
      originalPrice: item.priceInfo?.basicPrice?.displayString ?? '',
      prime: item.prime ?? false,
      rating: item.customerReviewsSummary?.rating ?? 0,
      reviewCount: item.customerReviewsSummary?.count ?? 0,
      badge: item.badgeType ?? '',
      url: `${AMAZON_BASE_URL}${item.detailPageLink}`,
    };
  }

  // Kept as a method so tests can `jest.spyOn(useCase, 'delay')`; the pager reads it on every call (D1).
  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
