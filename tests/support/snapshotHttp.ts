import http from 'http';
import https from 'https';

/**
 * Records the current `http`/`https` request entry points and returns a function that puts them back.
 *
 * Core modules are shared by every test file of a Jest worker, while nock's state is per file:
 * a patch left behind by one file cannot be undone by `nock.restore()` from another one.
 */
export function snapshotHttp(): () => void {
  const originalHttp = { request: http.request, get: http.get, ClientRequest: http.ClientRequest };
  const originalHttps = { request: https.request, get: https.get };

  return () => {
    Object.assign(http, originalHttp);
    Object.assign(https, originalHttps);
  };
}
