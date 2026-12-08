import { CouponProductPager, CollectOptions, CouponProductPagerDeps } from '../../src/application/services/CouponProductPager';
import { SessionRecycler } from '../../src/application/services/SessionRecycler';
import { HttpClient, HttpResponse } from '../../src/application/ports/HttpClient';
import { Logger } from '../../src/application/ports/Logger';
import { RetryPolicy, RetryDecision } from '../../src/application/ports/RetryPolicy';
import { UserAgentProvider } from '../../src/application/ports/UserAgentProvider';
import { ScraperError } from '../../src/domain/errors';
import type { ProductInfoItem } from '../../src/application/use-cases/CouponProductTypes';

const TEST_UA = 'Mozilla/5.0 TestBrowser/1.0';

function makeItem(asin: string, sortIdValue: number): ProductInfoItem {
  return {
    asin,
    title: `Product ${asin}`,
    priceInfo: {
      priceToPay: { displayString: 'R$ 10,00' },
      basicPrice: { displayString: 'R$ 20,00' },
    },
    prime: true,
    customerReviewsSummary: { rating: 4.5, count: 100 },
    badgeType: 'BEST_SELLER',
    detailPageLink: `/dp/${asin}`,
    sortId: [sortIdValue],
  };
}

function ok(data: string): HttpResponse {
  return { status: 200, data };
}

function page(items: ProductInfoItem[], reachBottom = false): HttpResponse {
  return ok(JSON.stringify({ viewModels: { PRODUCT_INFO_LIST: items }, reachBottom }));
}

function status(code: number): HttpResponse {
  return { status: code, data: '' };
}

function setup(overrides?: Partial<CouponProductPagerDeps>) {
  const httpClient: jest.Mocked<HttpClient> = { get: jest.fn(), post: jest.fn() };
  const logger: jest.Mocked<Logger> = { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  const userAgentProvider: jest.Mocked<UserAgentProvider> = { get: jest.fn().mockReturnValue(TEST_UA) };
  const retryPolicy: jest.Mocked<RetryPolicy> = {
    evaluate: jest.fn().mockReturnValue({ shouldRetry: false, delayMs: 0 } as RetryDecision),
  };
  const sleep = { fn: jest.fn().mockResolvedValue(undefined) };
  const pager = new CouponProductPager({
    httpClient,
    userAgentProvider,
    retryPolicy,
    logger,
    delay: (ms) => sleep.fn(ms),
    delayConfig: { min: 0, max: 0 },
    ...overrides,
  });
  return { pager, httpClient, logger, retryPolicy, sleep };
}

function makeOpts(overrides?: Partial<CollectOptions<string>>): CollectOptions<string> {
  return {
    session: { csrfToken: 'CSRF1', referer: 'https://ref/1' },
    payloadFields: {
      promotionId: 'PROMO1',
      redirectAsin: 'RASIN',
      redirectMerchantId: 'RMERCH',
      promotionMerchantId: 'PMERCH',
    },
    collect: (item) => item.asin,
    countKey: 'totalProducts',
    progressKey: 'totalSoFar',
    ...overrides,
  };
}

function postBody(mock: jest.Mocked<HttpClient>, call: number): Record<string, unknown> {
  return mock.post.mock.calls[call][1];
}

function postHeaders(mock: jest.Mocked<HttpClient>, call: number): Record<string, string> | undefined {
  return mock.post.mock.calls[call][3];
}

describe('CouponProductPager', () => {
  describe('delay injection', () => {
    it('routes every sleep through the delay function read at call time, never a real timer', async () => {
      const timerSpy = jest.spyOn(global, 'setTimeout');
      const { pager, httpClient, retryPolicy, sleep } = setup({ delayConfig: { min: 5, max: 5 } });
      const replaced = jest.fn().mockResolvedValue(undefined);
      sleep.fn = replaced;
      retryPolicy.evaluate.mockReturnValueOnce({ shouldRetry: true, delayMs: 777 });
      httpClient.post.mockResolvedValueOnce(status(503)).mockResolvedValueOnce(page([makeItem('A1', 1)], true));

      await pager.collect(makeOpts());

      expect(replaced).toHaveBeenCalledWith(5);
      expect(replaced).toHaveBeenCalledWith(777);
      expect(replaced).toHaveBeenCalledTimes(3);
      expect(timerSpy).not.toHaveBeenCalled();
      timerSpy.mockRestore();
    });
  });

  describe('dedup and limits', () => {
    it('collects each asin once across pages and excludes duplicates from the result', async () => {
      const { pager, httpClient } = setup();
      const collect = jest.fn((item: ProductInfoItem) => item.asin);
      httpClient.post
        .mockResolvedValueOnce(page([makeItem('A1', 1), makeItem('A2', 2)]))
        .mockResolvedValueOnce(page([makeItem('A2', 2), makeItem('A3', 3)], true));

      const result = await pager.collect(makeOpts({ collect }));

      expect(result).toEqual(['A1', 'A2', 'A3']);
      expect(collect).toHaveBeenCalledTimes(3);
    });

    it('stops at maxProducts and returns exactly that many items without another POST', async () => {
      const { pager, httpClient, logger } = setup({ paginationLimits: { maxProducts: 2 } });
      httpClient.post
        .mockResolvedValueOnce(page([makeItem('A1', 1), makeItem('A2', 2)]))
        .mockResolvedValueOnce(page([makeItem('A3', 3)]));

      const result = await pager.collect(makeOpts());

      expect(result).toEqual(['A1', 'A2']);
      expect(httpClient.post).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith('Max products reached, stopping pagination', {
        maxProducts: 2,
        totalProducts: 2,
      });
    });

    it('stops at maxPages without issuing a further POST', async () => {
      const { pager, httpClient, logger } = setup({ paginationLimits: { maxPages: 2 } });
      httpClient.post
        .mockResolvedValueOnce(page([makeItem('A1', 1)]))
        .mockResolvedValueOnce(page([makeItem('A2', 2)]))
        .mockResolvedValueOnce(page([makeItem('A3', 3)]));

      const result = await pager.collect(makeOpts());

      expect(result).toEqual(['A1', 'A2']);
      expect(httpClient.post).toHaveBeenCalledTimes(2);
      expect(logger.warn).toHaveBeenCalledWith('Max pages reached, stopping pagination', {
        maxPages: 2,
        totalProducts: 2,
      });
    });
  });

  describe('sortId and reachBottom', () => {
    it('ends on reachBottom without another POST and sends the previous sortId in the next POST', async () => {
      const { pager, httpClient } = setup();
      httpClient.post
        .mockResolvedValueOnce(page([makeItem('A1', 11.5)]))
        .mockResolvedValueOnce(page([makeItem('A2', 22)], true))
        .mockResolvedValueOnce(page([makeItem('A3', 33)]));

      const result = await pager.collect(makeOpts());

      expect(result).toEqual(['A1', 'A2']);
      expect(httpClient.post).toHaveBeenCalledTimes(2);
      expect(postBody(httpClient, 0).sortId).toBe('[]');
      expect(postBody(httpClient, 0).isFirstPageLoadRequest).toBe('true');
      expect(postBody(httpClient, 1).sortId).toBe('[11.5]');
      expect(postBody(httpClient, 1).isFirstPageLoadRequest).toBe('false');
    });
  });

  describe('payload', () => {
    it('sends the injected redirectAsin in the POST body', async () => {
      const { pager, httpClient } = setup();
      httpClient.post.mockResolvedValueOnce(page([makeItem('A1', 1)], true));

      await pager.collect(makeOpts());

      expect(postBody(httpClient, 0).redirectAsin).toBe('RASIN');
      expect(postBody(httpClient, 0).promotionId).toBe('PROMO1');
      expect(postBody(httpClient, 0)['anti-csrftoken-a2z']).toBe('CSRF1');
    });

    it('sends the injected redirectMerchantId in the POST body', async () => {
      const { pager, httpClient } = setup();
      httpClient.post.mockResolvedValueOnce(page([makeItem('A1', 1)], true));

      await pager.collect(makeOpts());

      expect(postBody(httpClient, 0).redirectMerchantId).toBe('RMERCH');
    });

    it('sends the injected promotionMerchantId in the POST body', async () => {
      const { pager, httpClient } = setup();
      httpClient.post.mockResolvedValueOnce(page([makeItem('A1', 1)], true));

      await pager.collect(makeOpts());

      expect(postBody(httpClient, 0).promotionMerchantId).toBe('PMERCH');
    });
  });

  describe('403 handling', () => {
    it('renews the session once through onForbidden and uses the new csrf and referer', async () => {
      const { pager, httpClient } = setup();
      const onForbidden = jest.fn().mockResolvedValue({ csrfToken: 'CSRF2', referer: 'https://ref/2' });
      httpClient.post.mockResolvedValueOnce(status(403)).mockResolvedValueOnce(page([makeItem('A1', 1)], true));

      const result = await pager.collect(makeOpts({ onForbidden }));

      expect(result).toEqual(['A1']);
      expect(onForbidden).toHaveBeenCalledTimes(1);
      expect(postBody(httpClient, 1)['anti-csrftoken-a2z']).toBe('CSRF2');
      expect(postHeaders(httpClient, 1)?.referer).toBe('https://ref/2');
    });

    it('throws session_expired on the second 403 after a renewal', async () => {
      const { pager, httpClient } = setup();
      const onForbidden = jest.fn().mockResolvedValue({ csrfToken: 'CSRF2', referer: 'https://ref/2' });
      httpClient.post.mockResolvedValue(status(403));

      const error = await pager.collect(makeOpts({ onForbidden })).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(ScraperError);
      expect((error as ScraperError).code).toBe('session_expired');
      expect(onForbidden).toHaveBeenCalledTimes(1);
      expect(httpClient.post).toHaveBeenCalledTimes(2);
    });

    it('propagates the error thrown by onForbidden without a second attempt', async () => {
      const { pager, httpClient } = setup();
      const expired = new ScraperError('session_expired', { phase: 'refresh' });
      const onForbidden = jest.fn().mockRejectedValue(expired);
      httpClient.post.mockResolvedValue(status(403));

      await expect(pager.collect(makeOpts({ onForbidden }))).rejects.toBe(expired);
      expect(httpClient.post).toHaveBeenCalledTimes(1);
    });

    it('throws session_expired on the first 403 when no onForbidden hook is given', async () => {
      const { pager, httpClient, retryPolicy } = setup();
      httpClient.post.mockResolvedValue(status(403));

      const error = await pager.collect(makeOpts({ errorContext: { promotionId: 'PROMO1' } })).catch((e: unknown) => e);

      expect((error as ScraperError).code).toBe('session_expired');
      expect((error as ScraperError).context).toEqual({ phase: 'pagination', status: 403, promotionId: 'PROMO1' });
      expect(retryPolicy.evaluate).not.toHaveBeenCalled();
      expect(httpClient.post).toHaveBeenCalledTimes(1);
    });
  });

  describe('captcha', () => {
    it('throws a blocked error and notifies onBlocked once when the response has a captcha marker', async () => {
      const onBlocked = jest.fn().mockResolvedValue(undefined);
      const { pager, httpClient } = setup({ onBlocked });
      httpClient.post.mockResolvedValueOnce(ok('<form action="/errors/validateCaptcha"'));

      const error = await pager.collect(makeOpts()).catch((e: unknown) => e);

      expect((error as ScraperError).code).toBe('blocked');
      expect((error as ScraperError).context).toEqual({ reason: 'CAPTCHA detected' });
      expect(onBlocked).toHaveBeenCalledTimes(1);
    });

    it('does not notify onBlocked when the response has no captcha marker', async () => {
      const onBlocked = jest.fn().mockResolvedValue(undefined);
      const { pager, httpClient } = setup({ onBlocked });
      httpClient.post.mockResolvedValueOnce(page([makeItem('A1', 1)], true));

      await pager.collect(makeOpts());

      expect(onBlocked).not.toHaveBeenCalled();
    });
  });

  describe('invalid JSON', () => {
    it('throws blocked with phase pagination and the original reason, adding promotionId only when injected', async () => {
      const { pager, httpClient } = setup();
      httpClient.post.mockResolvedValue(ok('not json {'));

      const withCtx = await pager.collect(makeOpts({ errorContext: { promotionId: 'PROMO1' } })).catch((e: unknown) => e);
      const withoutCtx = await pager.collect(makeOpts()).catch((e: unknown) => e);

      expect((withCtx as ScraperError).code).toBe('blocked');
      expect((withCtx as ScraperError).context).toEqual({
        phase: 'pagination',
        promotionId: 'PROMO1',
        reason: 'Invalid JSON response',
      });
      expect((withoutCtx as ScraperError).context).toEqual({
        phase: 'pagination',
        reason: 'Invalid JSON response',
      });
    });
  });

  describe('network and 503 retry', () => {
    it('retries per retryPolicy then throws, recording a request for each effective POST', async () => {
      const recycler = new SessionRecycler(
        { get: jest.fn(), post: jest.fn() },
        0,
        { info: jest.fn(), warn: jest.fn(), error: jest.fn() },
      );
      const recordRequest = jest.spyOn(recycler, 'recordRequest');
      const { pager, httpClient, retryPolicy, sleep } = setup({ sessionRecycler: recycler });
      retryPolicy.evaluate
        .mockReturnValueOnce({ shouldRetry: true, delayMs: 50 })
        .mockReturnValueOnce({ shouldRetry: false, delayMs: 0 });
      httpClient.post.mockResolvedValueOnce(status(503)).mockResolvedValueOnce(status(503));

      const error = await pager.collect(makeOpts({ errorContext: { promotionId: 'PROMO1' } })).catch((e: unknown) => e);

      expect((error as ScraperError).code).toBe('blocked');
      expect((error as ScraperError).retryable).toBe(true);
      expect((error as ScraperError).context).toEqual({ phase: 'pagination', status: 503, promotionId: 'PROMO1' });
      expect(sleep.fn).toHaveBeenCalledWith(50);
      expect(httpClient.post).toHaveBeenCalledTimes(2);
      expect(recordRequest).toHaveBeenCalledTimes(2);
    });

    it('retries a network error and throws blocked with the cause when the policy stops retrying', async () => {
      const { pager, httpClient, retryPolicy } = setup();
      retryPolicy.evaluate
        .mockReturnValueOnce({ shouldRetry: true, delayMs: 10 })
        .mockReturnValueOnce({ shouldRetry: false, delayMs: 0 });
      httpClient.post.mockRejectedValue(new Error('socket hang up'));

      const error = await pager.collect(makeOpts()).catch((e: unknown) => e);

      expect((error as ScraperError).code).toBe('blocked');
      expect((error as ScraperError).context).toEqual({
        phase: 'pagination',
        cause: 'Error: socket hang up',
      });
      expect(httpClient.post).toHaveBeenCalledTimes(2);
    });
  });

  describe('log keys', () => {
    it('logs the injected count keys with the right values and not the other one', async () => {
      const { pager, httpClient, logger } = setup();
      httpClient.post
        .mockResolvedValueOnce(page([makeItem('A1', 1)]))
        .mockResolvedValueOnce(page([makeItem('A2', 2)], true));

      await pager.collect(makeOpts({ countKey: 'totalAsins', progressKey: 'totalAsins', errorContext: { promotionId: 'P' } }));

      expect(logger.info).toHaveBeenCalledWith('Page fetched', {
        productsInPage: 1,
        newProducts: 1,
        totalAsins: 1,
      });
      expect(logger.info).toHaveBeenCalledWith('Pagination complete — reachBottom flag set', {
        totalAsins: 2,
        promotionId: 'P',
      });
      const allContexts = [...logger.info.mock.calls, ...logger.warn.mock.calls].map((c) => c[1]);
      for (const ctx of allContexts) {
        expect(ctx).not.toHaveProperty('totalProducts');
        expect(ctx).not.toHaveProperty('totalSoFar');
      }
    });

    it('logs totalProducts for limits and totalSoFar for progress when those keys are injected', async () => {
      const { pager, httpClient, logger } = setup();
      httpClient.post
        .mockResolvedValueOnce(page([makeItem('A1', 1)]))
        .mockResolvedValueOnce(page([makeItem('A1', 1)]));

      await pager.collect(makeOpts());

      expect(logger.info).toHaveBeenCalledWith('Page fetched', {
        productsInPage: 1,
        newProducts: 1,
        totalSoFar: 1,
      });
      expect(logger.warn).toHaveBeenCalledWith('All products in page already seen — API cycling detected, stopping', {
        totalProducts: 1,
        pageCount: 2,
      });
    });

    it('logs the empty page with no context argument when none is injected', async () => {
      const { pager, httpClient, logger } = setup();
      httpClient.post.mockResolvedValueOnce(page([]));

      const result = await pager.collect(makeOpts());

      expect(result).toEqual([]);
      expect(logger.info).toHaveBeenCalledWith('Pagination complete — empty page received');
    });
  });

  describe('defaults', () => {
    it('uses 1000 products and 500 pages by default and honors overrides', async () => {
      const defaults = setup({ delayConfig: undefined });
      defaults.httpClient.post.mockImplementation(async (_u, body) => {
        const n = Object.keys(body).length > 0 ? defaults.httpClient.post.mock.calls.length : 0;
        return page([makeItem(`D${n}`, n)]);
      });
      const countOnly = jest.spyOn(Math, 'random').mockReturnValue(0);
      const defaultsResult = await defaults.pager.collect(makeOpts());
      countOnly.mockRestore();

      const custom = setup({ paginationLimits: { maxProducts: 3, maxPages: 9 }, delayConfig: { min: 7, max: 7 } });
      custom.httpClient.post.mockImplementation(async () => {
        const n = custom.httpClient.post.mock.calls.length;
        return page([makeItem(`C${n}`, n)]);
      });
      const customResult = await custom.pager.collect(makeOpts());

      expect(defaultsResult).toHaveLength(500);
      expect(defaults.httpClient.post).toHaveBeenCalledTimes(500);
      expect(defaults.sleep.fn).toHaveBeenCalledWith(1000);
      expect(customResult).toHaveLength(3);
      expect(custom.sleep.fn).toHaveBeenCalledWith(7);
    });

    it('stops at 1000 products by default when pages are large', async () => {
      const { pager, httpClient } = setup();
      const first = Array.from({ length: 999 }, (_v, i) => makeItem(`B${i}`, i));
      httpClient.post
        .mockResolvedValueOnce(page(first))
        .mockResolvedValueOnce(page([makeItem('B999', 999)]))
        .mockResolvedValueOnce(page([makeItem('B1000', 1000)]));

      const result = await pager.collect(makeOpts());

      expect(result).toHaveLength(1000);
      expect(httpClient.post).toHaveBeenCalledTimes(2);
    });
  });

  describe('randomDelay', () => {
    it('draws within [min, max] and hands the value to the injected delay', async () => {
      const { pager, sleep } = setup({ delayConfig: { min: 100, max: 200 } });
      const random = jest.spyOn(Math, 'random');

      random.mockReturnValue(0);
      await pager.randomDelay();
      random.mockReturnValue(0.999999);
      await pager.randomDelay();
      random.mockRestore();

      expect(sleep.fn).toHaveBeenNthCalledWith(1, 100);
      expect(sleep.fn).toHaveBeenNthCalledWith(2, 200);
    });
  });
});
