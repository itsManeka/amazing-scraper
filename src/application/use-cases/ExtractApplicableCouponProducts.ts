import { IndividualCouponInfo } from '../../domain/entities';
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
import { FetchIndividualCouponTerms } from './FetchIndividualCouponTerms';
import type { DelayConfig, PaginationLimits } from './CouponProductTypes';

export type { DelayConfig, PaginationLimits } from './CouponProductTypes';

export interface ApplicableCouponResult {
  promotionId: string;
  asins: string[];
  expiresAt: string | null;
}

const AMAZON_HOSTNAME = 'www.amazon.com.br';

/**
 * Extracts products participating in an applicable Amazon coupon.
 * Handles two flows:
 * - Coupon-03: no participating products page (returns sourceAsin only)
 * - Coupon-04: participating products page with CSRF token and pagination
 */
export class ExtractApplicableCouponProducts {
  private readonly pager: CouponProductPager;

  constructor(
    private readonly httpClient: HttpClient,
    private readonly htmlParser: HtmlParser,
    private readonly logger: Logger,
    private readonly userAgentProvider: UserAgentProvider,
    private readonly retryPolicy: RetryPolicy,
    private readonly fetchIndividualCouponTerms: FetchIndividualCouponTerms,
    private readonly onBlocked?: (error: ScraperError) => Promise<void>,
    delayConfig?: DelayConfig,
    paginationLimits?: PaginationLimits,
    private readonly sessionRecycler?: SessionRecycler,
  ) {
    this.pager = new CouponProductPager({
      httpClient,
      userAgentProvider,
      retryPolicy,
      logger,
      delay: (ms): Promise<void> => this.delay(ms),
      onBlocked,
      sessionRecycler,
      delayConfig,
      paginationLimits,
    });
  }

  async execute(couponInfo: IndividualCouponInfo, sourceAsin: string): Promise<ApplicableCouponResult> {
    this.logger.info('Starting applicable coupon extraction', {
      promotionId: couponInfo.promotionId,
      sourceAsin,
      participatesInList: !!couponInfo.participatingProductsUrl,
    });

    // Validate precondition: coupon must be marked as applicable
    if (couponInfo.isApplicable !== true) {
      const error = new ScraperError('not_applicable_coupon', {
        promotionId: couponInfo.promotionId,
        isApplicable: couponInfo.isApplicable,
      });
      throw error;
    }

    // Fetch expiration from terms (works for both coupon-03 and coupon-04)
    let expiresAt: string | null = null;
    if (couponInfo.termsUrl) {
      const termsText = await this.fetchIndividualCouponTerms.execute(couponInfo.termsUrl);
      if (termsText) {
        expiresAt = this.htmlParser.extractIndividualCouponExpiration(termsText);
      } else {
        this.logger.warn('Failed to fetch terms, expiration will be null', {
          promotionId: couponInfo.promotionId,
          termsUrl: couponInfo.termsUrl,
        });
      }
    }

    // Coupon-03 flow: no participating products page
    if (!couponInfo.participatingProductsUrl) {
      this.logger.info('Coupon-03: no participating products list', {
        promotionId: couponInfo.promotionId,
      });
      return {
        promotionId: couponInfo.promotionId,
        asins: [sourceAsin],
        expiresAt,
      };
    }

    // Coupon-04 flow: fetch participating products with pagination
    return this.extractFromParticipatingProductsPage(couponInfo, sourceAsin, expiresAt);
  }

  private async extractFromParticipatingProductsPage(
    couponInfo: IndividualCouponInfo,
    sourceAsin: string,
    expiresAt: string | null,
  ): Promise<ApplicableCouponResult> {
    // SSRF guard: validate hostname
    const resolvedUrl = this.resolveAndValidateUrl(couponInfo.participatingProductsUrl!);
    if (!resolvedUrl) {
      this.logger.warn('Rejected participating products URL — unexpected host', {
        promotionId: couponInfo.promotionId,
        participatingProductsUrl: couponInfo.participatingProductsUrl,
      });
      return {
        promotionId: couponInfo.promotionId,
        asins: [sourceAsin],
        expiresAt,
      };
    }

    // Fetch coupon page to extract CSRF
    const productUrl = `${AMAZON_BASE_URL}/dp/${sourceAsin}`;
    const userAgent = this.userAgentProvider.get();
    const headers = buildGetHeaders(userAgent, productUrl);

    await this.pager.randomDelay();
    let response: HttpResponse;
    try {
      response = await this.httpClient.get(resolvedUrl, headers);
    } catch (err) {
      this.logger.warn('Network error fetching participating products page', {
        url: resolvedUrl,
        promotionId: couponInfo.promotionId,
        error: String(err),
      });
      return {
        promotionId: couponInfo.promotionId,
        asins: [sourceAsin],
        expiresAt,
      };
    }

    // Record the request for preventive session recycling
    this.sessionRecycler?.recordRequest();

    await this.pager.assertNoCaptcha(response);

    if (response.status !== 200) {
      this.logger.warn('Non-200 response from participating products page', {
        status: response.status,
        promotionId: couponInfo.promotionId,
      });
      return {
        promotionId: couponInfo.promotionId,
        asins: [sourceAsin],
        expiresAt,
      };
    }

    const csrfToken = this.htmlParser.extractCsrfToken(response.data);
    if (!csrfToken) {
      const error = new ScraperError('csrf_not_found', {
        url: resolvedUrl,
        promotionId: couponInfo.promotionId,
      });
      await this.pager.notifyBlocked(error);
      throw error;
    }

    // Paginate through products
    const asins = await this.fetchAllProducts(couponInfo, sourceAsin, csrfToken, resolvedUrl);

    // Fallback to sourceAsin if no products found
    const resultAsins = asins.length > 0 ? asins : [sourceAsin];

    this.logger.info('Applicable coupon extraction complete', {
      promotionId: couponInfo.promotionId,
      totalAsins: resultAsins.length,
    });

    return {
      promotionId: couponInfo.promotionId,
      asins: resultAsins,
      expiresAt,
    };
  }

  private async fetchAllProducts(
    couponInfo: IndividualCouponInfo,
    sourceAsin: string,
    csrfToken: string,
    couponPageUrl: string,
  ): Promise<string[]> {
    return this.pager.collect<string>({
      session: { csrfToken, referer: couponPageUrl },
      payloadFields: {
        promotionId: couponInfo.promotionId,
        redirectAsin: sourceAsin,
        redirectMerchantId: '',
        promotionMerchantId: '',
      },
      collect: (item) => item.asin,
      countKey: 'totalAsins',
      progressKey: 'totalAsins',
      errorContext: { promotionId: couponInfo.promotionId },
      onForbidden: async () => {
        const error = new ScraperError(
          'session_expired',
          { phase: 'pagination', status: 403, promotionId: couponInfo.promotionId },
          { retryable: false },
        );
        await this.pager.notifyBlocked(error);
        throw error;
      },
    });
  }

  /**
   * Builds the absolute URL from a `participatingProductsUrl` and validates
   * that the resolved hostname is `www.amazon.com.br`. Returns `null` when
   * the URL is invalid or resolves to a different host (SSRF guard).
   */
  private resolveAndValidateUrl(participatingProductsUrl: string): string | null {
    if (!participatingProductsUrl || typeof participatingProductsUrl !== 'string') return null;

    let parsed: URL;
    try {
      parsed = participatingProductsUrl.startsWith('/')
        ? new URL(participatingProductsUrl, AMAZON_BASE_URL)
        : new URL(participatingProductsUrl);
    } catch {
      return null;
    }

    if (parsed.hostname !== AMAZON_HOSTNAME) return null;
    // Restrict to https-only; http is downgraded by Amazon anyway and adds unnecessary risk
    if (parsed.protocol !== 'https:') return null;

    return parsed.toString();
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
