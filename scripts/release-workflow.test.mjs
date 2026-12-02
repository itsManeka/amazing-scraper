import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const WORKFLOW = join(here, '..', '.github', 'workflows', 'release.yml');

/** Texto do workflow antes da secao `jobs:` (permissoes de nivel de workflow). */
function topLevel(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf('jobs:');
  assert.ok(start >= 0, 'secao jobs: ausente');
  return lines.slice(0, start).join('\n');
}

/** Divide `jobs:` em blocos por job (chave com 2 espacos de indentacao). */
function parseJobs(text) {
  const lines = text.split(/\r?\n/);
  const start = lines.indexOf('jobs:');
  assert.ok(start >= 0, 'secao jobs: ausente');
  const blocks = {};
  let current = null;
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const header = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (header) {
      current = header[1];
      blocks[current] = [];
      continue;
    }
    if (current) blocks[current].push(line);
  }
  return Object.fromEntries(Object.entries(blocks).map(([name, body]) => [name, body.join('\n')]));
}

/** Divide o corpo de um job em passos (`- name:` com 6 espacos). Chave = nome do passo. */
function parseSteps(job) {
  const steps = {};
  let current = null;
  for (const line of job.split('\n')) {
    const header = /^ {6}- name:\s*(.+?)\s*$/.exec(line);
    if (header) {
      current = header[1];
      steps[current] = [];
      continue;
    }
    if (current) steps[current].push(line);
  }
  return Object.fromEntries(Object.entries(steps).map(([name, body]) => [name, body.join('\n')]));
}

const readWorkflow = () => readFileSync(WORKFLOW, 'utf8');

test('C2418 id-token write only in publish job, absent at workflow level and in check', () => {
  const text = readWorkflow();
  const jobs = parseJobs(text);
  assert.match(jobs.publish, /^ {6}id-token: write\b/m);
  assert.doesNotMatch(topLevel(text), /id-token/);
  assert.doesNotMatch(jobs.check, /id-token/);
  for (const [name, body] of Object.entries(jobs)) {
    if (name !== 'publish') assert.doesNotMatch(body, /id-token/, `job ${name} nao deve ter id-token`);
  }
});

test('C2419 publish job needs check and is created only when should_publish is true', () => {
  const lines = parseJobs(readWorkflow()).publish.split('\n');
  assert.ok(lines.includes('    needs: check'), 'needs: check ausente no job publish');
  const cond = lines.find((l) => /^ {4}if:/.test(l));
  assert.ok(cond, 'if: ausente no job publish');
  assert.match(cond, /should_publish == 'true'/);
});

test('C2420 tag step lives in publish after Publish to npm and check has no tag step', () => {
  const jobs = parseJobs(readWorkflow());
  const names = Object.keys(parseSteps(jobs.publish));
  const publishIdx = names.indexOf('Publish to npm');
  const tagIdx = names.indexOf('Create and push tag');
  assert.ok(publishIdx >= 0, 'passo Publish to npm ausente no job publish');
  assert.ok(tagIdx >= 0, 'passo Create and push tag ausente no job publish');
  assert.ok(tagIdx > publishIdx, 'tag deve vir depois do Publish to npm');
  assert.doesNotMatch(jobs.check, /git tag|git push|Create and push tag/);
});

test('C2421 publish job pins npm 11.21.3, installs with --ignore-scripts, publishes with provenance, uses environment and no token', () => {
  const text = readWorkflow();
  const publish = parseJobs(text).publish;
  const lines = publish.split('\n');
  assert.ok(lines.includes('    environment: npm-publish'), 'environment: npm-publish ausente');
  assert.ok(lines.some((l) => /run: npm install -g npm@11\.21\.3\s*$/.test(l)), 'npm@11.21.3 exato ausente');
  assert.ok(lines.some((l) => /run: npm ci --ignore-scripts\s*$/.test(l)), 'npm ci --ignore-scripts ausente');
  assert.ok(
    lines.some((l) => /run: npm publish --provenance --access public\s*$/.test(l)),
    'npm publish --provenance --access public ausente',
  );
  assert.doesNotMatch(text, /NPM_TOKEN/);
  assert.doesNotMatch(text, /NODE_AUTH_TOKEN/);
});

test('release notes reach GITHUB_OUTPUT with a random delimiter, never a fixed one', () => {
  const notes = parseSteps(parseJobs(readWorkflow()).check)['Extract release notes from CHANGELOG'];
  assert.ok(notes, 'passo Extract release notes from CHANGELOG ausente no job check');
  assert.match(notes, /DELIM="[A-Z_]*\$\(openssl rand -hex 16\)"/, 'delimitador aleatorio ausente');
  assert.match(notes, /echo "notes<<\$DELIM"/);
  assert.doesNotMatch(notes, /notes<<[A-Z_]+"/, 'delimitador fixo no GITHUB_OUTPUT');
});
