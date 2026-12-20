#!/usr/bin/env node
/* global console */

/**
 * Decisoes do ciclo de vida de branches (workflows delete-merged-branch e restore-dev).
 * So decide; chamadas a API ficam no workflow. Dados entram so via env (nunca em shell).
 *
 * Usage (CLI):
 *   MERGED=true HEAD_REF=feature/x HEAD_REPO=o/r BASE_REPO=o/r AHEAD_BY=0 \
 *     OPEN_PRS_WITH_BASE_HEAD=0 OPEN_PRS_WITH_SAME_HEAD=0 node scripts/branch-lifecycle.mjs delete
 *     -> GITHUB_OUTPUT: delete=true|false, reason=... (HEAD_REPO vazio = fork apagado: keep, exit 0)
 *   ACTIVITY_BEFORE=<sha> ACTIVITY_TIMESTAMP=<ISO UTC> MAIN_SHA=<sha> node scripts/branch-lifecycle.mjs restore
 *     -> GITHUB_OUTPUT: sha=<40 hex>, source=activity|main, reason=... (exit 1 sem SHA valido)
 *   ACTIVITY_BEFORE=<sha> ACTIVITY_TIMESTAMP=<ISO UTC> node scripts/branch-lifecycle.mjs activity-fresh
 *     -> exit 0 = activity fresca (40 hex + timestamp na janela), exit 1 = nao
 *
 * Exports (API):
 *   shouldDeleteBranch({ merged, headRef, headRepo, baseRepo, aheadBy, openPrsWithBaseHead,
 *     openPrsWithSameHead }) => { delete, reason }
 *   isFreshActivity({ before, timestamp, now }) => boolean
 *   pickRestoreSha({ activityBefore, activityTimestamp, now, mainSha }) => { sha?, source?, reason }
 */

import process from 'node:process';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const PROTECTED_BRANCHES = new Set(['main', 'dev', 'master']);
const SHA_RE = /^[0-9a-f]{40}$/;
const ACTIVITY_MAX_AGE_MS = 30 * 60 * 1000;
const ACTIVITY_MAX_FUTURE_MS = 2 * 60 * 1000;
const ISO_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/**
 * Parse estrito de inteiro nao negativo: number inteiro ou string decimal canonica ("0", "12").
 * @param {unknown} value
 * @returns {number | null} null quando invalido
 */
function parseCount(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value === 'string' && /^(0|[1-9]\d*)$/.test(value)) {
    const n = Number(value);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}

/** @param {unknown} value */
function isMerged(value) {
  return value === true || value === 'true';
}

/** Remove quebras de linha para o valor caber em uma linha de GITHUB_OUTPUT. */
function oneLine(value) {
  return String(value).replace(/[\r\n]+/g, ' ');
}

/**
 * Nome normalizado so para a checagem de protecao (Dev, refs/heads/dev, "dev " valem dev).
 * @param {string} ref
 */
function protectedName(ref) {
  return ref
    .trim()
    .toLowerCase()
    .replace(/^(refs\/heads\/)+/, '');
}

/**
 * Decide se o head de um PR mergeado deve ser apagado. Fail closed em qualquer duvida.
 * @param {Object} input
 * @param {boolean|string} input.merged
 * @param {string} input.headRef
 * @param {string} input.headRepo
 * @param {string} input.baseRepo
 * @param {number|string} input.aheadBy - ahead_by de compare/{base}...{head}; ausente = invalido
 * @param {number|string} input.openPrsWithBaseHead - PRs abertos que usam o head como base
 * @param {number|string} input.openPrsWithSameHead - PRs abertos com o mesmo head (apagar os fecharia)
 * @returns {{ delete: boolean, reason: string }}
 */
export function shouldDeleteBranch({
  merged,
  headRef,
  headRepo,
  baseRepo,
  aheadBy,
  openPrsWithBaseHead,
  openPrsWithSameHead,
} = {}) {
  if (!isMerged(merged)) {
    return { delete: false, reason: 'PR closed without merge: nothing to do' };
  }
  if (typeof headRef !== 'string' || headRef.trim() === '') {
    return { delete: false, reason: 'Missing head ref: keeping branch' };
  }
  const ref = oneLine(headRef);
  if (PROTECTED_BRANCHES.has(protectedName(headRef))) {
    return { delete: false, reason: `Head '${ref}' is a protected branch: keeping it` };
  }
  if (!headRepo || !baseRepo || headRepo !== baseRepo) {
    return { delete: false, reason: `Head '${ref}' is from a fork or unknown repo: keeping it` };
  }
  const openPrs = parseCount(openPrsWithBaseHead);
  if (openPrs === null) {
    return { delete: false, reason: `Open PR count unknown for '${ref}': keeping it` };
  }
  if (openPrs > 0) {
    return {
      delete: false,
      reason: `Head '${ref}' is the base of ${openPrs} open PR(s): keeping it`,
    };
  }
  const samePrs = parseCount(openPrsWithSameHead);
  if (samePrs === null) {
    return { delete: false, reason: `Same-head open PR count unknown for '${ref}': keeping it` };
  }
  if (samePrs > 0) {
    return {
      delete: false,
      reason: `Head '${ref}' is the head of ${samePrs} other open PR(s): keeping it`,
    };
  }
  const ahead = parseCount(aheadBy);
  if (ahead === null) {
    return { delete: false, reason: `ahead_by unknown for '${ref}': keeping it` };
  }
  if (ahead > 0) {
    return { delete: false, reason: `ahead_by=${ahead} for '${ref}': keeping it` };
  }
  return { delete: true, reason: `Merged and ahead_by=0: deleting '${ref}'` };
}

const normalizeStr = (v) => (typeof v === 'string' ? v.trim().toLowerCase() : '');

/**
 * Classifica o frescor do timestamp da activity: janela [now - 30 min, now + 2 min].
 * @param {unknown} timestamp
 * @param {number} now - ms
 * @returns {'fresh'|'stale'|'invalid'}
 */
function timestampState(timestamp, now) {
  if (typeof timestamp !== 'string' || !ISO_UTC_RE.test(timestamp.trim())) {
    return 'invalid';
  }
  const t = Date.parse(timestamp.trim());
  if (Number.isNaN(t)) {
    return 'invalid';
  }
  if (t < now - ACTIVITY_MAX_AGE_MS || t > now + ACTIVITY_MAX_FUTURE_MS) {
    return 'stale';
  }
  return 'fresh';
}

/**
 * A activity so vale se `before` tem 40 hex e o timestamp esta na janela de frescor.
 * @param {Object} input
 * @param {string} [input.before]
 * @param {string} [input.timestamp] - ISO 8601 UTC com Z
 * @param {number} [input.now] - ms; default Date.now()
 * @returns {boolean}
 */
export function isFreshActivity({ before, timestamp, now = Date.now() } = {}) {
  return SHA_RE.test(normalizeStr(before)) && timestampState(timestamp, now) === 'fresh';
}

/**
 * Escolhe o SHA para recriar o dev: `before` da activity (40 hex, fresca) ou o main.
 * @param {Object} input
 * @param {string} [input.activityBefore]
 * @param {string} [input.activityTimestamp] - ISO 8601 UTC com Z
 * @param {number} [input.now] - ms; default Date.now()
 * @param {string} [input.mainSha]
 * @returns {{ sha?: string, source?: 'activity'|'main', reason: string }}
 */
export function pickRestoreSha({
  activityBefore,
  activityTimestamp,
  now = Date.now(),
  mainSha,
} = {}) {
  const before = normalizeStr(activityBefore);
  const state = timestampState(activityTimestamp, now);
  if (SHA_RE.test(before) && state === 'fresh') {
    return { sha: before, source: 'activity', reason: 'SHA from branch_deletion activity' };
  }
  let why = 'activity before is missing or not 40 hex';
  if (SHA_RE.test(before)) {
    why =
      state === 'stale'
        ? 'activity is stale (older than 30 min or in the future): likely a previous deletion'
        : 'activity timestamp is missing or invalid';
  }
  const main = normalizeStr(mainSha);
  if (SHA_RE.test(main)) {
    return { sha: main, source: 'main', reason: `Fallback to main: ${why}` };
  }
  return { reason: 'No valid SHA: activity before and main SHA are both invalid' };
}

function writeOutput(lines) {
  const text = lines.map(([k, v]) => `${k}=${oneLine(v)}`).join('\n') + '\n';
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, text);
  } else {
    process.stdout.write(text);
  }
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function runCli(mode) {
  const env = process.env;
  if (mode === 'delete') {
    // HEAD_REPO vazio (fork apagado) nao e erro: a decisao faz fail closed (keep)
    const required = ['MERGED', 'HEAD_REF', 'BASE_REPO'];
    const missing = required.filter((k) => !env[k]);
    if (missing.length > 0) {
      fail(`Missing required environment variables: ${missing.join(', ')}`);
    }
    const result = shouldDeleteBranch({
      merged: env.MERGED,
      headRef: env.HEAD_REF,
      headRepo: env.HEAD_REPO,
      baseRepo: env.BASE_REPO,
      aheadBy: env.AHEAD_BY,
      openPrsWithBaseHead: env.OPEN_PRS_WITH_BASE_HEAD,
      openPrsWithSameHead: env.OPEN_PRS_WITH_SAME_HEAD,
    });
    writeOutput([
      ['delete', result.delete ? 'true' : 'false'],
      ['reason', result.reason],
    ]);
    return;
  }
  if (mode === 'restore') {
    const result = pickRestoreSha({
      activityBefore: env.ACTIVITY_BEFORE,
      activityTimestamp: env.ACTIVITY_TIMESTAMP,
      mainSha: env.MAIN_SHA,
    });
    if (!result.sha) {
      fail(result.reason);
    }
    writeOutput([
      ['sha', result.sha],
      ['source', result.source],
      ['reason', result.reason],
    ]);
    return;
  }
  if (mode === 'activity-fresh') {
    const fresh = isFreshActivity({
      before: env.ACTIVITY_BEFORE,
      timestamp: env.ACTIVITY_TIMESTAMP,
    });
    process.exit(fresh ? 0 : 1);
  }
  fail(`Unknown mode: ${oneLine(mode ?? '')}. Use 'delete', 'restore' or 'activity-fresh'`);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  runCli(process.argv[2]);
}
