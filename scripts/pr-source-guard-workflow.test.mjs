import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const WORKFLOW = join(here, '..', '.github', 'workflows', 'pr-source-guard.yml');

// Sem parser YAML no repo: leitura por linhas (secao de nivel 0, chaves por indentacao). Comentario de linha inteira sai.
const readLines = () =>
  readFileSync(WORKFLOW, 'utf8')
    .split(/\r?\n/)
    .filter((l) => !/^\s*#/.test(l));

/** Corpo (sem o cabecalho) de uma secao de nivel 0, ate a proxima chave de nivel 0. */
function section(lines, name) {
  const start = lines.findIndex((l) => l === `${name}:`);
  assert.ok(start >= 0, `secao ${name}: ausente`);
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    body.push(line);
  }
  return body;
}

/** Passos do job `pr-source-guard`: cada passo e a lista de linhas a partir de `      - `. */
function steps(lines) {
  const jobs = section(lines, 'jobs');
  const start = jobs.findIndex((l) => l === '    steps:');
  assert.ok(start >= 0, 'steps: ausente no job');
  const result = [];
  for (const line of jobs.slice(start + 1)) {
    if (/^ {6}- /.test(line)) result.push([line]);
    else if (result.length > 0) result[result.length - 1].push(line);
  }
  return result;
}

/** Comando do `run:` do passo (valor em linha ou bloco `|`/`>`); null se o passo nao tem `run:`. */
function runOf(step) {
  const idx = step.findIndex((l) => /^ {8}run:/.test(l));
  if (idx < 0) return null;
  const value = step[idx].replace(/^ {8}run:\s*/, '');
  if (!/^[|>]/.test(value)) return value.trim();
  const body = [];
  for (const line of step.slice(idx + 1)) {
    if (line.trim() !== '' && !/^ {9,}/.test(line)) break;
    body.push(line.trim());
  }
  return body.join('\n').trim();
}

const usesOf = (step) => {
  const line = step.find((l) => /^\s*(?:- )?uses:/.test(l));
  return line ? line.replace(/^\s*(?:- )?uses:\s*/, '').trim() : null;
};

const flowList = (lines, key) => {
  const line = lines.find((l) => new RegExp(`^ {4}${key}:`).test(l));
  assert.ok(line, `${key} ausente no gatilho`);
  const m = /\[(.*)\]\s*$/.exec(line);
  assert.ok(m, `${key} deve ser lista em linha unica`);
  return m[1].split(',').map((s) => s.trim());
};

test('C2539 trigger is only pull_request_target (no pull_request key under on)', () => {
  const on = section(readLines(), 'on');
  const keys = on.map((l) => /^ {2}([\w-]+):/.exec(l)?.[1]).filter(Boolean);
  assert.deepStrictEqual(keys, ['pull_request_target']);
  assert.ok(!keys.includes('pull_request'), 'pull_request nao pode ser gatilho');
});

test('C2540 no checkout step sets ref/repository or references the PR head', () => {
  const lines = readLines();
  const checkouts = steps(lines).filter((s) => (usesOf(s) ?? '').startsWith('actions/checkout@'));
  assert.ok(checkouts.length >= 1, 'passo actions/checkout ausente');
  for (const step of checkouts) {
    const text = step.join('\n');
    assert.doesNotMatch(text, /^\s*ref:/m, 'checkout com ref:');
    assert.doesNotMatch(text, /^\s*repository:/m, 'checkout com repository:');
    assert.doesNotMatch(text, /github\.event\.pull_request\.head/, 'checkout referencia o head do PR');
  }
});

test('checkout does not persist the token (persist-credentials: false)', () => {
  const checkouts = steps(readLines()).filter((s) => (usesOf(s) ?? '').startsWith('actions/checkout@'));
  assert.ok(checkouts.length >= 1, 'passo actions/checkout ausente');
  for (const step of checkouts) {
    assert.match(step.join('\n'), /^\s*persist-credentials:\s*false\s*$/m, 'checkout sem persist-credentials: false');
  }
});

test('C2541 no step installs dependencies (npm/npx/yarn/pnpm/bun)', () => {
  const all = steps(readLines());
  assert.ok(all.length >= 3, 'passos ausentes');
  for (const step of all) {
    const run = runOf(step);
    if (run === null) continue;
    assert.doesNotMatch(run, /\b(npm|npx|yarn|pnpm|bunx?)\b/, `passo com install/exec de pacote: ${run}`);
  }
});

test('C2542 permissions is exactly contents: read, declared once and nothing writes', () => {
  const lines = readLines();
  const body = section(lines, 'permissions')
    .map((l) => l.trim())
    .filter(Boolean);
  assert.deepStrictEqual(body, ['contents: read']);
  assert.strictEqual(lines.filter((l) => /^\s*permissions:/.test(l)).length, 1, 'permissions so no topo');
  assert.doesNotMatch(lines.join('\n'), /:\s*write\b/);
});

test('C2543 no run interpolates expressions; head reaches the script only through env', () => {
  const all = steps(readLines());
  for (const step of all) {
    const run = runOf(step);
    if (run === null) continue;
    assert.doesNotMatch(run, /\$\{\{/, `run interpola expressao: ${run}`);
    assert.doesNotMatch(run, /github\.head_ref|github\.event\.pull_request\.head/);
  }
  const validate = all.find((s) => runOf(s) !== null);
  assert.ok(validate, 'passo com run ausente');
  const envKeys = validate
    .map((l) => /^ {10}([A-Z_]+):/.exec(l)?.[1])
    .filter(Boolean)
    .sort();
  assert.deepStrictEqual(envKeys, ['BASE_REF', 'BASE_REPO', 'HEAD_REF', 'HEAD_REPO']);
  const envText = validate.join('\n');
  assert.match(envText, /HEAD_REF: \$\{\{ github\.head_ref \}\}/);
  assert.match(envText, /BASE_REF: \$\{\{ github\.base_ref \}\}/);
  assert.match(envText, /HEAD_REPO: \$\{\{ github\.event\.pull_request\.head\.repo\.full_name \}\}/);
  assert.match(envText, /BASE_REPO: \$\{\{ github\.repository \}\}/);
});

test('C2544 job is named pr-source-guard and the step runs exactly node scripts/check-pr-source.mjs', () => {
  const lines = readLines();
  const jobs = section(lines, 'jobs');
  const jobKeys = jobs.map((l) => /^ {2}([\w-]+):\s*$/.exec(l)?.[1]).filter(Boolean);
  assert.deepStrictEqual(jobKeys, ['pr-source-guard']);
  assert.ok(jobs.includes('    name: pr-source-guard'), 'name do job ausente');
  const runs = steps(lines)
    .map(runOf)
    .filter((r) => r !== null);
  assert.deepStrictEqual(runs, ['node scripts/check-pr-source.mjs']);
});

test('C2545 trigger filters base to main and covers opened/synchronize/reopened/edited', () => {
  const on = section(readLines(), 'on');
  assert.deepStrictEqual(flowList(on, 'branches'), ['main']);
  assert.deepStrictEqual(flowList(on, 'types').sort(), ['edited', 'opened', 'reopened', 'synchronize']);
});

test('C2546 every action is pinned to a 40-hex SHA (checkout and setup-node as in ci.yml)', () => {
  const uses = steps(readLines())
    .map(usesOf)
    .filter((u) => u !== null);
  assert.ok(uses.length >= 2, 'actions ausentes');
  for (const u of uses) {
    assert.match(u, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}(\s+#.*)?$/, `action sem SHA de 40 hex: ${u}`);
  }
  assert.ok(uses.some((u) => u.startsWith('actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1')));
  assert.ok(uses.some((u) => u.startsWith('actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1')));
});
