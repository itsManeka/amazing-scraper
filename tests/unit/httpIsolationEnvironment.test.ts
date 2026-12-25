import { existsSync } from 'fs';
import http from 'http';
import https from 'https';
import { join, resolve } from 'path';
import type { EnvironmentContext, JestEnvironmentConfig } from '@jest/environment';
import HttpIsolationEnvironment from '../support/HttpIsolationEnvironment';

const root = resolve(__dirname, '..', '..');
const jestConfig = jest.requireActual<{ testEnvironment: string }>('../../jest.config.js');

function createEnvironment(): HttpIsolationEnvironment {
  const config = { projectConfig: { testEnvironmentOptions: {}, globals: {} }, globalConfig: {} };
  return new HttpIsolationEnvironment(
    config as unknown as JestEnvironmentConfig,
    {} as EnvironmentContext,
  );
}

describe('HttpIsolationEnvironment', () => {
  it('puts the http and https entry points back on teardown', async () => {
    const original = {
      request: http.request,
      get: http.get,
      ClientRequest: http.ClientRequest,
      secureRequest: https.request,
      secureGet: https.get,
    };
    const environment = createEnvironment();

    try {
      Object.assign(http, { request: jest.fn(), get: jest.fn(), ClientRequest: jest.fn() });
      Object.assign(https, { request: jest.fn(), get: jest.fn() });

      await environment.teardown();

      expect(http.request).toBe(original.request);
      expect(http.get).toBe(original.get);
      expect(http.ClientRequest).toBe(original.ClientRequest);
      expect(https.request).toBe(original.secureRequest);
      expect(https.get).toBe(original.secureGet);
    } finally {
      const { request, get, ClientRequest, secureRequest, secureGet } = original;
      Object.assign(http, { request, get, ClientRequest });
      Object.assign(https, { request: secureRequest, get: secureGet });
    }
  });

  it('is the environment that jest.config.js applies to every test file', () => {
    expect(jestConfig.testEnvironment).toBe('<rootDir>/tests/support/HttpIsolationEnvironment.ts');
    expect(existsSync(join(root, 'tests', 'support', 'HttpIsolationEnvironment.ts'))).toBe(true);
  });
});
