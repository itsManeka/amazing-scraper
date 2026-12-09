import { ScraperError } from '../../domain/errors';
import { AMAZON_BASE_URL, CAPTCHA_MARKERS } from '../http/amazonConstants';
import { buildPostHeaders } from '../http/buildHeaders';
import { HttpClient, HttpResponse } from '../ports/HttpClient';
import { Logger } from '../ports/Logger';
import { RetryPolicy } from '../ports/RetryPolicy';
import { UserAgentProvider } from '../ports/UserAgentProvider';
import type {
  DelayConfig,
  PaginationLimits,
  ProductInfoItem,
  ProductInfoListResponse,
} from '../use-cases/CouponProductTypes';
import { SessionRecycler } from './SessionRecycler';

/** CSRF token and referer that identify the coupon page session used by the pagination POSTs. */
export interface PagerSession {
  csrfToken: string;
  referer: string;
}

export interface CouponProductPagerDeps {
  httpClient: HttpClient;
  userAgentProvider: UserAgentProvider;
  retryPolicy: RetryPolicy;
  logger: Logger;
  /**
   * Sleep function. It is invoked on every wait (random delay and retry delay), so the owner
   * can pass a lambda that reads its own `delay` method at call time (keeps it spy-able).
   */
  delay: (ms: number) => Promise<void>;
  onBlocked?: (error: ScraperError) => Promise<void>;
  sessionRecycler?: SessionRecycler;
  delayConfig?: DelayConfig;
  paginationLimits?: PaginationLimits;
}

export interface PagerPayloadFields {
  promotionId: string;
  redirectAsin: string;
  redirectMerchantId: string;
  promotionMerchantId: string;
}

export interface CollectOptions<T> {
  session: PagerSession;
  payloadFields: PagerPayloadFields;
  /** Maps a unique (by asin) item to the accumulated value. Called once per unique asin. */
  collect: (item: ProductInfoItem) => T;
  /**
   * Key of the running count in limit/cycling logs (`totalProducts` or `totalAsins`).
   * Inherited from the existing logs of the two use cases (countKey/progressKey differ per use case).
   */
  countKey: 'totalProducts' | 'totalAsins';
  /** Key of the running count in reachBottom/page logs (`totalSoFar` or `totalAsins`). */
  progressKey: 'totalSoFar' | 'totalAsins';
  /**
   * Extra context merged into `ScraperError` contexts and into the empty-page, cycling and
   * reachBottom logs (e.g. `{ promotionId }`). Omitted = nothing added.
   */
  errorContext?: Record<string, unknown>;
  /**
   * Called on the first 403 during pagination; must return the renewed session (an error it
   * throws propagates as is). Second 403 = `session_expired`. When absent, the first 403
   * already throws `session_expired` (no `evaluate` call).
   */
  onForbidden?: () => Promise<PagerSession>;
}

/**
 * Shared collaborator of the coupon extractors: pagination of `productInfoList`, captcha check,
 * blocked notification and random delays. Behavior differences live in the injected options.
 */
export class CouponProductPager {
  private readonly delayConfig: DelayConfig;
  private readonly maxProducts: number;
  private readonly maxPages: number;

  constructor(private readonly deps: CouponProductPagerDeps) {
    this.delayConfig = deps.delayConfig ?? { min: 1000, max: 2000 };
    this.maxProducts = deps.paginationLimits?.maxProducts ?? 1_000;
    this.maxPages = deps.paginationLimits?.maxPages ?? 500;
  }

  async randomDelay(): Promise<void> {
    const ms = Math.floor(Math.random() * (this.delayConfig.max - this.delayConfig.min + 1)) + this.delayConfig.min;
    await this.deps.delay(ms);
  }

  async assertNoCaptcha(response: HttpResponse): Promise<void> {
    if (response.status === 200) {
      for (const marker of CAPTCHA_MARKERS) {
        if (response.data.includes(marker)) {
          const error = new ScraperError(
            'blocked',
            { reason: 'CAPTCHA detected' },
            { retryable: true, suggestedCooldownMs: 120_000 },
          );
          await this.notifyBlocked(error);
          throw error;
        }
      }
    }
  }

  async notifyBlocked(error: ScraperError): Promise<void> {
    if (this.deps.onBlocked) {
      try {
        await this.deps.onBlocked(error);
      } catch {
        /* ignore callback errors */
      }
    }
  }

  async collect<T>(opts: CollectOptions<T>): Promise<T[]> {
    const { logger, httpClient, retryPolicy } = this.deps;
    const { countKey, progressKey, errorContext } = opts;
    const results: T[] = [];
    const seenAsins = new Set<string>();
    let sortId = '[]';
    let isFirstPageLoad = true;
    let sessionRefreshed = false;
    let pageCount = 0;
    let session = opts.session;

    let hasMorePages = true;
    while (hasMorePages) {
      if (pageCount >= this.maxPages) {
        logger.warn('Max pages reached, stopping pagination', {
          maxPages: this.maxPages,
          [countKey]: results.length,
        });
        break;
      }

      const payload = this.buildPayload(opts.payloadFields, session.csrfToken, sortId, isFirstPageLoad);
      const headers = buildPostHeaders(this.deps.userAgentProvider.get(), session.referer);

      await this.randomDelay();
      let response: HttpResponse;
      try {
        response = await httpClient.post(
          `${AMAZON_BASE_URL}/promotion/psp/productInfoList`,
          payload,
          { formEncoded: true },
          headers,
        );
      } catch (err) {
        const decision = retryPolicy.evaluate({ attempt: 0, statusCode: 0, errorType: 'network' });
        if (decision.shouldRetry) {
          logger.warn('Network error on pagination POST, retrying', { delayMs: decision.delayMs });
          await this.deps.delay(decision.delayMs);
          continue;
        }
        const error = new ScraperError(
          'blocked',
          { phase: 'pagination', ...errorContext, cause: String(err) },
          { retryable: true, suggestedCooldownMs: 30_000 },
        );
        await this.notifyBlocked(error);
        throw error;
      }

      pageCount++;

      // Record the request for preventive session recycling
      this.deps.sessionRecycler?.recordRequest();

      await this.assertNoCaptcha(response);

      if (response.status === 503) {
        const decision = retryPolicy.evaluate({ attempt: 0, statusCode: 503, errorType: 'http' });
        if (decision.shouldRetry) {
          logger.warn('503 during pagination, retrying', { delayMs: decision.delayMs });
          await this.deps.delay(decision.delayMs);
          continue;
        }
        const error = new ScraperError(
          'blocked',
          { phase: 'pagination', status: 503, ...errorContext },
          { retryable: true, suggestedCooldownMs: 30_000 },
        );
        await this.notifyBlocked(error);
        throw error;
      }

      if (response.status === 403) {
        if (opts.onForbidden) {
          retryPolicy.evaluate({ attempt: 0, statusCode: 403, errorType: 'session' });
        }

        if (!opts.onForbidden || sessionRefreshed) {
          const error = new ScraperError(
            'session_expired',
            { phase: 'pagination', status: 403, ...errorContext },
            { retryable: false },
          );
          await this.notifyBlocked(error);
          throw error;
        }

        logger.warn('403 during pagination, refreshing session');
        sessionRefreshed = true;
        session = await opts.onForbidden();
        continue;
      }

      let parsed: ProductInfoListResponse;
      try {
        parsed = JSON.parse(response.data) as ProductInfoListResponse;
      } catch {
        const error = new ScraperError('blocked', {
          phase: 'pagination',
          ...errorContext,
          reason: 'Invalid JSON response',
        });
        await this.notifyBlocked(error);
        throw error;
      }

      const items = parsed.viewModels?.PRODUCT_INFO_LIST ?? parsed.PRODUCT_INFO_LIST;
      if (!items || items.length === 0) {
        if (errorContext) {
          logger.info('Pagination complete — empty page received', { ...errorContext });
        } else {
          logger.info('Pagination complete — empty page received');
        }
        hasMorePages = false;
        continue;
      }

      let newInPage = 0;
      for (const item of items) {
        if (!seenAsins.has(item.asin)) {
          seenAsins.add(item.asin);
          results.push(opts.collect(item));
          newInPage++;
        }
      }

      if (newInPage === 0) {
        logger.warn('All products in page already seen — API cycling detected, stopping', {
          [countKey]: results.length,
          pageCount,
          ...errorContext,
        });
        break;
      }

      isFirstPageLoad = false;

      if (results.length >= this.maxProducts) {
        logger.warn('Max products reached, stopping pagination', {
          maxProducts: this.maxProducts,
          [countKey]: results.length,
        });
        break;
      }

      const lastItem = items[items.length - 1];
      const newSortId = lastItem.sortId?.[0] != null ? `[${lastItem.sortId[0]}]` : '[]';

      if (parsed.reachBottom === true) {
        logger.info('Pagination complete — reachBottom flag set', {
          [progressKey]: results.length,
          ...errorContext,
        });
        hasMorePages = false;
        continue;
      }

      if (newSortId !== '[]' && newSortId === sortId) {
        logger.warn('sortId loop detected, stopping pagination', { sortId: newSortId });
        hasMorePages = false;
        continue;
      }

      sortId = newSortId;

      logger.info('Page fetched', {
        productsInPage: items.length,
        newProducts: newInPage,
        [progressKey]: results.length,
      });
    }

    return results;
  }

  private buildPayload(
    fields: PagerPayloadFields,
    csrfToken: string,
    sortId: string,
    isFirstPageLoad: boolean,
  ): Record<string, unknown> {
    return {
      promotionId: fields.promotionId,
      redirectAsin: fields.redirectAsin,
      redirectMerchantId: fields.redirectMerchantId,
      promotionMerchantId: fields.promotionMerchantId,
      'anti-csrftoken-a2z': csrfToken,
      sortId,
      avgCustomerReview: '0',
      priceTierMin: '',
      priceTierMax: '',
      bestSeller: '0',
      applicabilityIndex: '',
      productCategory: '',
      searchKeyword: '',
      productCategories: '[]',
      subProductCategory: '',
      selectedBrands: '[]',
      isSNSOnly: 'false',
      isSUSOnly: 'false',
      isCarouselPilot: 'false',
      isPrimeShippingEligible: 'true',
      isPreview: 'false',
      isFirstPageLoadRequest: isFirstPageLoad ? 'true' : 'false',
      recordedGroupingIds: '[]',
    };
  }
}
