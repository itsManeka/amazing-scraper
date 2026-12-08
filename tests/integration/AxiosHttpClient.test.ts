import nock from 'nock';
import * as http from 'http';
import { AxiosHttpClient } from '../../src/infrastructure/http/AxiosHttpClient';
import { Logger } from '../../src/application/ports/Logger';

const TEST_BASE = 'http://test.example.com';

const logger: jest.Mocked<Logger> = {
  info: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
};

beforeEach(() => {
  jest.clearAllMocks();
  nock.cleanAll();
});

afterAll(() => {
  nock.restore();
});

describe('AxiosHttpClient', () => {
  describe('GET requests', () => {
    it('returns status and body', async () => {
      nock(TEST_BASE).get('/page').reply(200, '<html>Hello</html>');

      const client = new AxiosHttpClient(logger);
      const response = await client.get(`${TEST_BASE}/page`);

      expect(response.status).toBe(200);
      expect(response.data).toContain('Hello');
    });

    it('forwards custom headers', async () => {
      let receivedHeaders: Record<string, string | string[] | undefined> = {};

      nock(TEST_BASE)
        .get('/headers')
        .reply(function () {
          receivedHeaders = this.req.headers;
          return [200, 'ok'];
        });

      const client = new AxiosHttpClient(logger);
      await client.get(`${TEST_BASE}/headers`, {
        'x-custom-header': 'test-value',
        'accept-language': 'pt-BR',
      });

      expect(receivedHeaders['x-custom-header']).toContain('test-value');
      expect(receivedHeaders['accept-language']).toContain('pt-BR');
    });

    it('returns non-2xx status without throwing', async () => {
      nock(TEST_BASE).get('/forbidden').reply(403, 'Forbidden');

      const client = new AxiosHttpClient(logger);
      const response = await client.get(`${TEST_BASE}/forbidden`);

      expect(response.status).toBe(403);
      expect(response.data).toBe('Forbidden');
    });
  });

  describe('POST requests', () => {
    it('sends form-encoded body when formEncoded is true', async () => {
      let receivedBody = '';
      let receivedContentType = '';

      nock(TEST_BASE)
        .post('/form')
        .reply(function (_uri, body) {
          receivedContentType = String(this.req.headers['content-type'] ?? '');
          receivedBody = typeof body === 'string' ? body : JSON.stringify(body);
          return [200, '{"success":true}'];
        });

      const client = new AxiosHttpClient(logger);
      await client.post(`${TEST_BASE}/form`, { key1: 'value1', key2: 'value2' }, { formEncoded: true });

      expect(receivedContentType).toContain('application/x-www-form-urlencoded');
      expect(receivedBody).toContain('key1=value1');
      expect(receivedBody).toContain('key2=value2');
    });

    it('sends JSON body when formEncoded is false', async () => {
      let receivedBody = '';
      let receivedContentType = '';

      nock(TEST_BASE)
        .post('/json')
        .reply(function (_uri, body) {
          receivedContentType = String(this.req.headers['content-type'] ?? '');
          receivedBody = typeof body === 'string' ? body : JSON.stringify(body);
          return [200, '{"success":true}'];
        });

      const client = new AxiosHttpClient(logger);
      await client.post(`${TEST_BASE}/json`, { key1: 'value1' }, { formEncoded: false });

      expect(receivedContentType).toContain('application/json');
      expect(JSON.parse(receivedBody)).toEqual({ key1: 'value1' });
    });

    it('forwards custom headers on POST', async () => {
      let receivedXhr = '';

      nock(TEST_BASE)
        .post('/xhr')
        .reply(function () {
          receivedXhr = String(this.req.headers['x-requested-with'] ?? '');
          return [200, '{"ok":true}'];
        });

      const client = new AxiosHttpClient(logger);
      await client.post(
        `${TEST_BASE}/xhr`,
        { data: 'test' },
        { formEncoded: true },
        { 'x-requested-with': 'XMLHttpRequest' },
      );

      expect(receivedXhr).toBe('XMLHttpRequest');
    });
  });

  describe('error propagation', () => {
    it('GET propagates network errors', async () => {
      nock(TEST_BASE).get('/network-error').replyWithError('ECONNRESET');

      const client = new AxiosHttpClient(logger);
      await expect(client.get(`${TEST_BASE}/network-error`)).rejects.toThrow();
    });

    it('POST propagates network errors', async () => {
      nock(TEST_BASE).post('/network-error').replyWithError('ECONNREFUSED');

      const client = new AxiosHttpClient(logger);
      await expect(client.post(`${TEST_BASE}/network-error`, { x: '1' }, { formEncoded: true })).rejects.toThrow();
    });
  });

  describe('logging', () => {
    it('logs HTTP method and URL for GET', async () => {
      nock(TEST_BASE).get('/log-test').reply(200, 'ok');

      const client = new AxiosHttpClient(logger);
      await client.get(`${TEST_BASE}/log-test`);

      expect(logger.info).toHaveBeenCalledWith('HTTP GET', { url: `${TEST_BASE}/log-test` });
    });

    it('logs HTTP method and URL for POST', async () => {
      nock(TEST_BASE).post('/log-post').reply(200, 'ok');

      const client = new AxiosHttpClient(logger);
      await client.post(`${TEST_BASE}/log-post`, { x: '1' }, { formEncoded: true });

      expect(logger.info).toHaveBeenCalledWith('HTTP POST', {
        url: `${TEST_BASE}/log-post`,
        formEncoded: true,
      });
    });
  });

  describe('session cookie logging', () => {
    const SECRET_VALUES = ['111-SESSIONID', '222-UBID', '333-AT', '444-ST', '555-SST', 'VAL-UNKNOWN', 'SECRET-UPPER'];
    const COOKIE_NAMES = [
      'session-id',
      'ubid-acbbr',
      'at-acbbr',
      'session-token',
      'sst-acbbr',
      'foo-unknown',
      'Session-Token',
    ];
    const SET_COOKIE = [
      'session-id=111-SESSIONID; Path=/',
      'ubid-acbbr=222-UBID; Path=/',
      'at-acbbr=333-AT; Path=/',
      'session-token=444-ST; Path=/',
      'sst-acbbr=555-SST; Path=/',
      'foo-unknown=VAL-UNKNOWN; Path=/',
      'Session-Token=SECRET-UPPER; Path=/',
    ];

    const allLoggedArgs = (): string => JSON.stringify(logger.info.mock.calls);

    // nock intercepts http and the axios cookie jar then stores nothing, so Set-Cookie is
    // served by a real local server, as in AxiosHttpClient.resetSession.test.ts. nock is
    // deactivated only while this block runs, and reactivated afterwards for later describes.
    beforeAll(() => {
      nock.restore();
    });

    afterAll(() => {
      nock.activate();
    });

    const startCookieServer = async (
      method: string,
      path: string,
      setCookies: string[] | null,
    ): Promise<{ baseUrl: string; close: () => Promise<void> }> => {
      const server = http.createServer((req, res) => {
        if (req.method === method && req.url === path) {
          if (setCookies) {
            res.setHeader('Set-Cookie', setCookies);
          }
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('ok');
          return;
        }
        res.writeHead(404);
        res.end();
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = (server.address() as { port: number }).port;
      return {
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise<void>((resolve) => server.close(() => resolve())),
      };
    };

    it('GET: logs cookie names and never cookie values', async () => {
      const srv = await startCookieServer('GET', '/cookies-get', SET_COOKIE);
      try {
        const client = new AxiosHttpClient(logger);
        await client.get(`${srv.baseUrl}/cookies-get`);

        const payload = allLoggedArgs();
        for (const value of SECRET_VALUES) {
          expect(payload).not.toContain(value);
        }
        for (const name of COOKIE_NAMES) {
          expect(payload).toContain(name);
        }
        expect(payload).toContain('Session cookies');
        expect(logger.info).toHaveBeenCalledWith('Session cookies', {
          names: expect.arrayContaining(COOKIE_NAMES),
        });
      } finally {
        await srv.close();
      }
    });

    it('POST: logs cookie names and never cookie values', async () => {
      const srv = await startCookieServer('POST', '/cookies-post', SET_COOKIE);
      try {
        const client = new AxiosHttpClient(logger);
        await client.post(`${srv.baseUrl}/cookies-post`, { x: '1' }, { formEncoded: true });

        const payload = allLoggedArgs();
        for (const value of SECRET_VALUES) {
          expect(payload).not.toContain(value);
        }
        for (const name of COOKIE_NAMES) {
          expect(payload).toContain(name);
        }
        expect(payload).toContain('Session cookies');
        expect(logger.info).toHaveBeenCalledWith('Session cookies', {
          names: expect.arrayContaining(COOKIE_NAMES),
        });
      } finally {
        await srv.close();
      }
    });

    it('GET without Set-Cookie does not log Session cookies', async () => {
      const srv = await startCookieServer('GET', '/cookies-empty', null);
      try {
        const client = new AxiosHttpClient(logger);
        await client.get(`${srv.baseUrl}/cookies-empty`);

        expect(allLoggedArgs()).not.toContain('Session cookies');
      } finally {
        await srv.close();
      }
    });

    it('GET: a cookie with an empty name never leaks its value into the log', async () => {
      const srv = await startCookieServer('GET', '/cookies-nokey', SET_COOKIE);
      try {
        const client = new AxiosHttpClient(logger);
        const jar: unknown = Reflect.get(client, 'jar');
        if (
          typeof jar !== 'object' ||
          jar === null ||
          !('setCookieSync' in jar) ||
          typeof jar.setCookieSync !== 'function'
        ) {
          throw new Error('jar interno ausente: cookie de chave vazia nao pode ser injetado');
        }
        jar.setCookieSync('=SECRET-NOKEY', `${srv.baseUrl}/cookies-nokey`, { loose: true });
        await client.get(`${srv.baseUrl}/cookies-nokey`);

        expect(allLoggedArgs()).not.toContain('SECRET-NOKEY');
        expect(allLoggedArgs()).toContain('session-id');
      } finally {
        await srv.close();
      }
    });

    it('POST without Set-Cookie does not log Session cookies', async () => {
      const srv = await startCookieServer('POST', '/cookies-empty-post', null);
      try {
        const client = new AxiosHttpClient(logger);
        await client.post(`${srv.baseUrl}/cookies-empty-post`, { x: '1' }, { formEncoded: true });

        expect(allLoggedArgs()).not.toContain('Session cookies');
      } finally {
        await srv.close();
      }
    });
  });
});
