/**
 * Lado GitHub do verificador de GitHub Actions: coleta de releases/tags e issues idempotentes.
 * Sem efeito colateral no import; `fetch` e injetado (testavel sem rede).
 *
 * Exports (API):
 *   LABEL, GithubApiError
 *   createClient({ fetch, token, repository })        => client com request(method, path, body, opts)
 *   fetchReleaseData(client, owner, repo)             => { releases, tags } (erro de API/rede = throw)
 *   buildIssueTitle(item), buildIssueBody(item)       => string
 *   syncIssues({ client, outdated, dryRun, log })     => { created, updated, unchanged }
 */

import { URL } from 'node:url';

/** Label das issues de dependencia. */
export const LABEL = 'dependencias';

const TITLE_PREFIX = 'deps(actions): ';
const MAX_TAGS_WITH_DATE = 10;
const MAX_PAGES = 50;
/** Autor das issues criadas com o `GITHUB_TOKEN` do workflow. */
const BOT_LOGIN = 'github-actions[bot]';

/** Erro de chamada a API do GitHub (status HTTP ou falha de rede). */
export class GithubApiError extends Error {
  /**
   * @param {string} message
   * @param {number} [status] 0 = erro de rede
   * @param {string} [detail]
   */
  constructor(message, status = 0, detail = '') {
    super(message);
    this.name = 'GithubApiError';
    this.status = status;
    this.detail = detail;
  }
}

/**
 * @param {Object} input
 * @param {typeof fetch} input.fetch
 * @param {string} [input.token]
 * @param {string} [input.repository] `owner/repo` onde as issues vivem
 * @param {string} [input.apiBase]
 */
export function createClient({
  fetch: fetchFn,
  token,
  repository,
  apiBase = 'https://api.github.com',
}) {
  /**
   * @param {string} method
   * @param {string} path
   * @param {unknown} [body]
   * @param {{ allow?: number[] }} [opts] status que voltam como resposta em vez de erro
   * @returns {Promise<{ status: number, data: any, link: string | null }>}
   */
  async function request(method, path, body, opts = {}) {
    return send(method, `${apiBase}${path}`, path, body, opts);
  }

  /**
   * GET de uma URL absoluta vinda de paginacao (header Link): so a origem do apiBase; o token nunca sai dela.
   * @param {string} url
   */
  async function requestAbsolute(url) {
    let origin;
    try {
      origin = new URL(url).origin;
    } catch {
      throw new GithubApiError(`URL de paginacao invalida: ${String(url).slice(0, 80)}`);
    }
    if (origin !== new URL(apiBase).origin) {
      throw new GithubApiError(`URL de paginacao fora de ${apiBase}: recusada (${origin})`);
    }
    return send('GET', url, url, undefined, {});
  }

  async function send(method, url, path, body, opts) {
    const headers = {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
    };
    if (token) headers.Authorization = `Bearer ${token}`;
    const init = { method, headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let response;
    try {
      response = await fetchFn(url, init);
    } catch (error) {
      throw new GithubApiError(`${method} ${path}: falha de rede (${error?.message ?? error})`);
    }
    let data;
    let raw = '';
    try {
      raw = await response.text();
      data = raw ? JSON.parse(raw) : null;
    } catch {
      data = null;
    }
    if (!response.ok && !(opts.allow ?? []).includes(response.status)) {
      throw new GithubApiError(`${method} ${path}: HTTP ${response.status}`, response.status, raw);
    }
    return { status: response.status, data, link: response.headers?.get?.('link') ?? null };
  }
  return { request, requestAbsolute, repository };
}

/**
 * Releases estaveis (com fallback para tags) de uma action. Qualquer falha propaga: nunca vira "em dia".
 * @param {{ request: Function }} client
 * @param {string} owner
 * @param {string} repo
 * @returns {Promise<{ releases: object[], tags: object[] }>}
 */
export async function fetchReleaseData(client, owner, repo) {
  const base = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const { data } = await client.request('GET', `${base}/releases?per_page=30`);
  const releases = (Array.isArray(data) ? data : [])
    .filter((r) => r && !r.draft && !r.prerelease && r.tag_name && r.published_at)
    .map((r) => ({
      tag: String(r.tag_name),
      publishedAt: String(r.published_at),
      prerelease: false,
      draft: false,
      url: typeof r.html_url === 'string' ? r.html_url : undefined,
    }));
  if (releases.length > 0) return { releases, tags: [] };

  const { data: tagData } = await client.request('GET', `${base}/tags?per_page=30`);
  const tags = [];
  for (const tag of (Array.isArray(tagData) ? tagData : []).slice(0, MAX_TAGS_WITH_DATE)) {
    const sha = tag?.commit?.sha;
    if (!tag?.name || !sha) continue;
    const { data: commit } = await client.request(
      'GET',
      `${base}/commits/${encodeURIComponent(String(sha))}`,
    );
    const date = commit?.commit?.committer?.date ?? commit?.commit?.author?.date;
    if (!date) continue;
    tags.push({
      tag: String(tag.name),
      publishedAt: String(date),
      url: `https://github.com/${owner}/${repo}/releases/tag/${encodeURIComponent(String(tag.name))}`,
    });
  }
  return { releases: [], tags };
}

/** Texto vindo de terceiro entra so em code span: tira tudo fora de um alfabeto seguro. */
function safeToken(text) {
  return String(text).replace(/[^0-9A-Za-z.+_-]/g, '');
}

function safeUrl(url, fallback) {
  return typeof url === 'string' && /^https:\/\/github\.com\/[\w./%+-]+$/.test(url)
    ? url
    : fallback;
}

function safePath(path) {
  return String(path).replace(/[^0-9A-Za-z._/-]/g, '');
}

/** @param {{ action: string, atual: string, alvo: string }} item */
export function buildIssueTitle(item) {
  return `${TITLE_PREFIX}${safePath(item.action)} ${safeToken(item.atual)} -> ${safeToken(item.alvo)}`;
}

/**
 * Corpo so com dados validados e em code span; o texto livre do release (notas) nunca entra.
 * @param {{ action: string, atual: string, alvo: string, publicadoEm: string, arquivos: string[], url?: string }} item
 */
export function buildIssueBody(item) {
  const date = new Date(item.publicadoEm);
  const published = Number.isNaN(date.getTime()) ? 'desconhecida' : date.toISOString().slice(0, 10);
  const link = safeUrl(item.url, `https://github.com/${safePath(item.action)}/releases`);
  return [
    `A action \`${item.action}\` tem versao mais nova que a fixada no repositorio.`,
    '',
    `- Versao atual: \`${safeToken(item.atual)}\``,
    `- Versao alvo: \`${safeToken(item.alvo)}\``,
    `- Publicada em: ${published}`,
    `- Release: ${link}`,
    '- Arquivos que usam:',
    ...item.arquivos.map((file) => `  - \`${safePath(file)}\``),
    '',
    'Como tratar: entregue como feature numa epic escolhida pelo dono ou, se urgente, via `hotfix/*`.',
    'Mantenha o pin por SHA com o comentario `# vX.Y.Z` no `uses:`. Esta issue nao abre PR automatico.',
    '',
    '_Aberta pelo verificador semanal de actions (`scripts/check-action-updates.mjs`)._',
  ].join('\n');
}

/** Proximo link do header `Link` (`<url>; rel="next"`), ou null. */
function nextLink(link) {
  if (typeof link !== 'string') return null;
  const match = /<([^>]+)>\s*;\s*rel="next"/.exec(link);
  return match ? match[1] : null;
}

function hasLabel(issue) {
  return (
    Array.isArray(issue.labels) &&
    issue.labels.some((label) => (typeof label === 'string' ? label : label?.name) === LABEL)
  );
}

/**
 * Issues abertas do repo (todas as paginas, sem filtro de label) criadas pelo bot do workflow.
 * Guarda de origem e teto de paginas: estourar = GithubApiError, nunca "sem issues".
 */
async function listOpenIssues(client) {
  const all = [];
  let page = await client.request(
    'GET',
    `/repos/${client.repository}/issues?state=open&per_page=100`,
  );
  for (let n = 1; ; n += 1) {
    if (Array.isArray(page.data)) all.push(...page.data);
    const next = nextLink(page.link);
    if (!next) break;
    if (n >= MAX_PAGES) {
      throw new GithubApiError(`listagem de issues passou de ${MAX_PAGES} paginas`);
    }
    page = await client.requestAbsolute(next);
  }
  return all.filter((issue) => issue && !issue.pull_request && issue.user?.login === BOT_LOGIN);
}

function makeLabelEnsurer(client) {
  let ensured = false;
  return async function ensureLabel() {
    if (ensured) return;
    const { status } = await client.request(
      'GET',
      `/repos/${client.repository}/labels/${LABEL}`,
      undefined,
      {
        allow: [404],
      },
    );
    if (status === 404) {
      try {
        await client.request('POST', `/repos/${client.repository}/labels`, {
          name: LABEL,
          color: '0366d6',
          description: 'Atualizacao de dependencia pendente',
        });
      } catch (error) {
        const exists =
          error instanceof GithubApiError &&
          error.status === 422 &&
          /already_exists/.test(error.detail);
        if (!exists) throw error;
      }
    }
    ensured = true;
  };
}

/**
 * 1 issue aberta por action desatualizada: cria, atualiza (alvo novo) ou mantem (mesmo titulo).
 * @param {Object} input
 * @param {{ request: Function, repository?: string }} input.client
 * @param {Array<{ action: string, atual: string, alvo: string, publicadoEm: string, arquivos: string[], url?: string }>} input.outdated
 * @param {boolean} [input.dryRun]
 * @param {(line: string) => void} [input.log]
 */
export async function syncIssues({ client, outdated, dryRun = false, log = () => {} }) {
  const result = { created: 0, updated: 0, unchanged: 0 };
  if (outdated.length === 0) return result;
  const open = client.repository ? await listOpenIssues(client) : [];
  const ensureLabel = makeLabelEnsurer(client);

  for (const item of outdated) {
    const title = buildIssueTitle(item);
    const body = buildIssueBody(item);
    const prefix = `${TITLE_PREFIX}${safePath(item.action)} `;
    const existing = open.find(
      (issue) =>
        typeof issue.title === 'string' && issue.title.startsWith(prefix) && hasLabel(issue),
    );
    if (existing && existing.title === title) {
      result.unchanged += 1;
      log(`em dia com a issue #${existing.number}: ${title}`);
    } else if (existing) {
      result.updated += 1;
      if (dryRun) {
        log(`[dry-run] atualizaria #${existing.number}: ${title}`);
      } else {
        await client.request('PATCH', `/repos/${client.repository}/issues/${existing.number}`, {
          title,
          body,
        });
        log(`atualizada #${existing.number}: ${title}`);
      }
    } else {
      result.created += 1;
      if (dryRun) {
        log(`[dry-run] abriria: ${title}`);
      } else {
        await ensureLabel();
        await client.request('POST', `/repos/${client.repository}/issues`, {
          title,
          body,
          labels: [LABEL],
        });
        log(`aberta: ${title}`);
      }
    }
  }
  return result;
}
