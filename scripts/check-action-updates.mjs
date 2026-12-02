/**
 * Nucleo puro do verificador de versoes de GitHub Actions.
 * Sem efeito colateral no import e sem I/O: o relogio e a busca de releases entram por parametro.
 *
 * Exports (API):
 *   parseUses(content, file)            => { entries, unverifiable }
 *   collectActions(files)               => { actions, unverifiable }
 *   parseVersion(text)                  => { major, minor, patch, pre } | null
 *   compareVersions(a, b)               => number (comparacao numerica completa)
 *   isOutdated(current, target)         => boolean (tolerante a precisao do comentario)
 *   pickTarget({ releases, tags, now }) => { tag, publishedAt, url? } | null
 *   findOutdated({ actions, getReleases, now }) => Promise<Array<{ action, atual, alvo, publicadoEm, arquivos }>>
 *   ecosystemAdapters                   => registro por ecossistema (so github-actions)
 *   readActionFiles(root)               => [{ path, content }] (workflows e actions compostas do disco)
 *   main({ argv, env, fetch, now, root, out, err }) => Promise<number> (exit code)
 *
 * CLI: `node scripts/check-action-updates.mjs [--dry-run]`
 * Env: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_STEP_SUMMARY (opcional).
 */

import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient, fetchReleaseData, syncIssues } from './check-action-updates-github.mjs';

/** Dias minimos de vida de um release para ser considerado alvo. */
export const COOLDOWN_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;
const SHA_RE = /^[0-9a-f]{40}$/;
const VERSION_RE = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/;
const USES_RE = /^\s*(?:-\s*)?uses:\s*(\S+)(?:\s+#\s*(.*?))?\s*$/;

/**
 * Interpreta uma versao tolerante (`v7`, `v7.1`, `v7.1.0`). Minor/patch ausentes ficam `null`.
 * @param {string} text
 * @returns {{ major: number, minor: number | null, patch: number | null, pre: boolean } | null}
 */
export function parseVersion(text) {
  if (typeof text !== 'string') return null;
  const match = VERSION_RE.exec(text.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: match[2] === undefined ? null : Number(match[2]),
    patch: match[3] === undefined ? null : Number(match[3]),
    pre: match[4] !== undefined,
  };
}

/**
 * Compara duas versoes numericamente (componente ausente = 0).
 * @param {{ major: number, minor: number | null, patch: number | null }} a
 * @param {{ major: number, minor: number | null, patch: number | null }} b
 * @returns {number} negativo, 0 ou positivo
 */
export function compareVersions(a, b) {
  if (a.major !== b.major) return a.major - b.major;
  const minorA = a.minor ?? 0;
  const minorB = b.minor ?? 0;
  if (minorA !== minorB) return minorA - minorB;
  return (a.patch ?? 0) - (b.patch ?? 0);
}

/**
 * Alvo mais novo que o atual? So os componentes presentes no comentario atual contam
 * (`v7` vs `v7.2.0` = em dia; `v7` vs `v8.0.0` = desatualizada).
 * @param {{ major: number, minor: number | null, patch: number | null }} current
 * @param {{ major: number, minor: number | null, patch: number | null }} target
 * @returns {boolean}
 */
export function isOutdated(current, target) {
  const truncated = {
    major: target.major,
    minor: current.minor === null ? null : (target.minor ?? 0),
    patch: current.patch === null ? null : (target.patch ?? 0),
  };
  return compareVersions(truncated, current) > 0;
}

/**
 * Le os `uses:` de um arquivo YAML (workflow ou action composta).
 * @param {string} content
 * @param {string} file
 * @returns {{ entries: Array<{ owner: string, repo: string, ref: string, version: string, file: string }>, unverifiable: Array<{ uses: string, file: string, reason: string }> }}
 */
export function parseUses(content, file) {
  const entries = [];
  const unverifiable = [];
  for (const line of content.split(/\r?\n/)) {
    const match = USES_RE.exec(line);
    if (!match) continue;
    const value = match[1].replace(/^['"]|['"]$/g, '');
    const comment = (match[2] ?? '').trim();
    if (value.startsWith('./') || value.startsWith('docker://')) continue;
    const at = value.lastIndexOf('@');
    const target = at === -1 ? value : value.slice(0, at);
    const ref = at === -1 ? '' : value.slice(at + 1);
    const [owner, repo] = target.split('/');
    if (!owner || !repo) continue;
    if (!SHA_RE.test(ref)) {
      unverifiable.push({ uses: value, file, reason: 'sem pin por SHA' });
      continue;
    }
    const versionText = comment.split(/\s+/)[0] ?? '';
    const parsed = parseVersion(versionText);
    if (!parsed || parsed.pre) {
      unverifiable.push({ uses: value, file, reason: 'sem comentario de versao' });
      continue;
    }
    entries.push({ owner, repo, ref, version: versionText, file });
  }
  return { entries, unverifiable };
}

/**
 * Agrupa os `uses:` de varios arquivos por `owner/repo` (path de subaction fora da chave).
 * Com versoes diferentes para a mesma action, vale a mais antiga (a mais conservadora).
 * @param {Array<{ path: string, content: string }>} files
 * @returns {{ actions: Array<{ owner: string, repo: string, ref: string, version: string, files: string[] }>, unverifiable: Array<{ uses: string, file: string, reason: string }> }}
 */
export function collectActions(files) {
  const groups = new Map();
  const unverifiable = [];
  for (const { path, content } of files) {
    const parsed = parseUses(content, path);
    unverifiable.push(...parsed.unverifiable);
    for (const entry of parsed.entries) {
      const key = `${entry.owner}/${entry.repo}`;
      const group = groups.get(key);
      if (!group) {
        groups.set(key, {
          owner: entry.owner,
          repo: entry.repo,
          ref: entry.ref,
          version: entry.version,
          files: [entry.file],
        });
        continue;
      }
      if (!group.files.includes(entry.file)) group.files.push(entry.file);
      const current = parseVersion(group.version);
      const candidate = parseVersion(entry.version);
      if (current && candidate && compareVersions(candidate, current) < 0) {
        group.ref = entry.ref;
        group.version = entry.version;
      }
    }
  }
  return { actions: [...groups.values()], unverifiable };
}

/**
 * Escolhe o alvo: ultimo release estavel com >= COOLDOWN_DAYS; sem release estavel, a ultima tag estavel.
 * @param {Object} input
 * @param {Array<{ tag: string, publishedAt: string, prerelease?: boolean, draft?: boolean, url?: string }>} [input.releases]
 * @param {Array<{ tag: string, publishedAt: string }>} [input.tags]
 * @param {Date} input.now - relogio de referencia (injetado)
 * @returns {{ tag: string, publishedAt: string, url?: string } | null}
 */
export function pickTarget({ releases = [], tags = [], now }) {
  const stableReleases = releases.filter((r) => !r.prerelease && !r.draft);
  const source = stableReleases.length > 0 ? stableReleases : tags;
  let best = null;
  let bestVersion = null;
  for (const item of source) {
    const version = parseVersion(item.tag);
    if (!version || version.pre) continue;
    const age = now.getTime() - new Date(item.publishedAt).getTime();
    if (!(age >= COOLDOWN_DAYS * DAY_MS)) continue;
    if (!bestVersion || compareVersions(version, bestVersion) > 0) {
      best = item;
      bestVersion = version;
    }
  }
  if (!best) return null;
  return { tag: best.tag, publishedAt: best.publishedAt, url: best.url };
}

/**
 * Devolve as actions desatualizadas.
 * @param {Object} input
 * @param {Array<{ owner: string, repo: string, version: string, files: string[] }>} input.actions
 * @param {(owner: string, repo: string) => Promise<{ releases?: object[], tags?: object[] }>} input.getReleases
 * @param {Date} input.now
 * @returns {Promise<Array<{ action: string, atual: string, alvo: string, publicadoEm: string, arquivos: string[], url?: string }>>}
 */
export async function findOutdated({ actions, getReleases, now }) {
  const outdated = [];
  for (const action of actions) {
    const current = parseVersion(action.version);
    if (!current) continue;
    const { releases, tags } = await getReleases(action.owner, action.repo);
    const target = pickTarget({ releases, tags, now });
    if (!target) continue;
    const targetVersion = parseVersion(target.tag);
    if (!targetVersion || !isOutdated(current, targetVersion)) continue;
    outdated.push({
      action: `${action.owner}/${action.repo}`,
      atual: action.version,
      alvo: target.tag,
      publicadoEm: target.publishedAt,
      arquivos: action.files,
      url: target.url,
    });
  }
  return outdated;
}

/** Registro de adapters por ecossistema; npm fica como extensao futura. */
export const ecosystemAdapters = Object.freeze({
  'github-actions': Object.freeze({ collect: collectActions, findOutdated }),
});

/**
 * Le os workflows e as actions compostas do disco.
 * @param {string} root raiz do repositorio
 * @returns {Array<{ path: string, content: string }>}
 */
export function readActionFiles(root) {
  const files = [];
  const workflows = join(root, '.github', 'workflows');
  if (existsSync(workflows)) {
    for (const name of readdirSync(workflows)
      .filter((n) => /\.ya?ml$/.test(n))
      .sort()) {
      files.push({
        path: `.github/workflows/${name}`,
        content: readFileSync(join(workflows, name), 'utf8'),
      });
    }
  }
  const actions = join(root, '.github', 'actions');
  if (existsSync(actions)) {
    for (const dir of readdirSync(actions).sort()) {
      for (const name of ['action.yml', 'action.yaml']) {
        const file = join(actions, dir, name);
        if (existsSync(file)) {
          files.push({
            path: `.github/actions/${dir}/${name}`,
            content: readFileSync(file, 'utf8'),
          });
        }
      }
    }
  }
  return files;
}

/**
 * Orquestra o CLI. Retorna o exit code (0 = concluiu, com ou sem issues; 1 = falha de coleta/API/env).
 * Toda a coleta de releases acontece antes de qualquer escrita.
 * @param {Object} [input]
 * @param {string[]} [input.argv]
 * @param {Record<string, string | undefined>} [input.env]
 * @param {typeof fetch} [input.fetch]
 * @param {Date} [input.now]
 * @param {string} [input.root]
 * @param {(line: string) => void} [input.out]
 * @param {(line: string) => void} [input.err]
 * @returns {Promise<number>}
 */
export async function main({
  argv = process.argv.slice(2),
  env = process.env,
  fetch: fetchFn = globalThis.fetch,
  now = new Date(),
  root = join(dirname(fileURLToPath(import.meta.url)), '..'),
  out = (line) => process.stdout.write(`${line}\n`),
  err = (line) => process.stderr.write(`${line}\n`),
} = {}) {
  const dryRun = argv.includes('--dry-run');
  const token = env.GITHUB_TOKEN;
  const repository = env.GITHUB_REPOSITORY;
  if (!dryRun && (!token || !repository)) {
    err('GITHUB_TOKEN e GITHUB_REPOSITORY sao obrigatorios (fora do --dry-run).');
    return 1;
  }
  const summary = [];
  const log = (line) => {
    out(line);
    summary.push(line);
  };
  if (dryRun && !repository) {
    log("sem GITHUB_REPOSITORY: nao confere issues abertas; tudo aparece como 'abriria'");
  }
  const flushSummary = () => {
    if (!env.GITHUB_STEP_SUMMARY || summary.length === 0) return;
    try {
      appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary.map((l) => `- ${l}`).join('\n')}\n`);
    } catch (error) {
      err(`nao foi possivel escrever o summary: ${error?.message ?? error}`);
    }
  };

  const client = createClient({ fetch: fetchFn, token, repository });
  try {
    const { actions, unverifiable } = ecosystemAdapters['github-actions'].collect(
      readActionFiles(root),
    );
    for (const item of unverifiable) {
      log(`aviso: nao verificavel (${item.reason}): ${item.uses} em ${item.file}`);
    }
    const cache = new Map();
    const outdated = await findOutdated({
      actions,
      now,
      getReleases: async (owner, repo) => {
        const key = `${owner}/${repo}`;
        if (!cache.has(key)) cache.set(key, await fetchReleaseData(client, owner, repo));
        return cache.get(key);
      },
    });
    log(`${actions.length} action(s) avaliada(s), ${outdated.length} desatualizada(s).`);
    await syncIssues({ client, outdated, dryRun, log });
    flushSummary();
    return 0;
  } catch (error) {
    err(`falha: ${error?.message ?? error}`);
    flushSummary();
    return 1;
  }
}

// CLI: so quando executado direto; o import nao dispara nada.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exit(await main());
}
