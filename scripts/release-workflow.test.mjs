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

test('C2464 release.yml has no npm view in any step', () => {
  const text = readWorkflow();
  assert.doesNotMatch(text, /npm view/);
  const jobs = parseJobs(text);
  for (const [name, body] of Object.entries(jobs)) {
    assert.doesNotMatch(body, /npm view/, `job ${name} nao deve usar npm view`);
  }
});

test('C2465 publish keeps environment, id-token and provenance publish; should_publish comes from the script action', () => {
  const text = readWorkflow();
  const jobs = parseJobs(text);
  const publishLines = jobs.publish.split('\n');
  assert.ok(publishLines.includes('    environment: npm-publish'), 'environment: npm-publish ausente');
  assert.match(jobs.publish, /^ {6}id-token: write\b/m);
  assert.ok(
    publishLines.some((l) => /run: npm publish --provenance --access public\s*$/.test(l)),
    'npm publish --provenance --access public ausente',
  );
  const decide = parseSteps(jobs.check)['Decide release by tag'];
  assert.ok(decide, 'passo Decide release by tag ausente no job check');
  assert.match(decide, /id: tag_check/);
  assert.match(decide, /read-changelog-version\.mjs CHANGELOG\.md --existing-tag-sha "\$TAG_SHA" --head-sha "\$HEAD_SHA"/);
  assert.match(decide, /grep -qx "action=create"/);
  assert.match(decide, /should_publish=true/);
  assert.doesNotMatch(decide, /package\.json/, 'decisao nao pode vir do package.json');
  assert.match(jobs.check, /should_publish: \$\{\{ steps\.tag_check\.outputs\.should_publish \}\}/);
  assert.match(jobs.check, /version: \$\{\{ steps\.changelog\.outputs\.version \}\}/);
});

test('publish job serializes runs with concurrency group npm-publish and never cancels in progress', () => {
  const publish = parseJobs(readWorkflow()).publish;
  assert.match(publish, /^ {4}concurrency:\s*\n {6}group: npm-publish\s*\n {6}cancel-in-progress: false\s*$/m);
});

test('C2466 check job compares package.json version with the CHANGELOG version and fails citing both', () => {
  const jobs = parseJobs(readWorkflow());
  const steps = parseSteps(jobs.check);
  const names = Object.keys(steps);
  const readIdx = names.indexOf('Read CHANGELOG version');
  const compareIdx = names.indexOf('Compare package.json version with CHANGELOG');
  assert.ok(readIdx >= 0, 'passo Read CHANGELOG version ausente');
  assert.ok(compareIdx > readIdx, 'comparacao deve vir depois da leitura do CHANGELOG');
  assert.match(steps['Read CHANGELOG version'], /scripts\/read-changelog-version\.mjs CHANGELOG\.md >> "\$GITHUB_OUTPUT"/);
  const compare = steps['Compare package.json version with CHANGELOG'];
  assert.match(compare, /require\('\.\/package\.json'\)\.version/);
  assert.match(compare, /\[ "\$PKG_VERSION" != "\$CHANGELOG_VERSION" \]/);
  assert.match(compare, /::error::.*\$PKG_VERSION.*\$CHANGELOG_VERSION/);
  assert.match(compare, /exit 1/);
});

test('C2467 tag sha comes from ls-remote with peeled ref and lightweight fallback; tag is annotated after publish', () => {
  const jobs = parseJobs(readWorkflow());
  const decide = parseSteps(jobs.check)['Decide release by tag'];
  assert.ok(decide, 'passo Decide release by tag ausente no job check');
  assert.match(decide, /git ls-remote --tags origin "refs\/tags\/\$\{TAG\}\^\{\}"/);
  assert.match(decide, /git ls-remote --tags origin "refs\/tags\/\$\{TAG\}"/);
  assert.ok(
    decide.indexOf('refs/tags/${TAG}^{}') < decide.indexOf('refs/tags/${TAG}"'),
    'ref peeled deve ser tentada antes do fallback',
  );
  assert.match(decide, /if \[ -z "\$TAG_SHA" \]/);
  const tagStep = parseSteps(jobs.publish)['Create and push tag'];
  assert.ok(tagStep, 'passo Create and push tag ausente');
  assert.match(tagStep, /git tag -a "\$TAG" -m /);
});

const CI_WORKFLOW = join(here, '..', '.github', 'workflows', 'ci.yml');
const readCi = () => readFileSync(CI_WORKFLOW, 'utf8');

test('C3207 ci.yml triggers: no wildcard branches, push only on dev, pull_request on dev and main', () => {
  const top = topLevel(readCi());
  assert.doesNotMatch(top, /branches:\s*\[\s*'\*\*'\s*\]/);
  assert.doesNotMatch(top, /'\*\*'/);
  assert.match(top, /^ {2}pull_request:\n {4}branches: \[dev, main\]$/m);
  assert.match(top, /^ {2}push:\n {4}branches: \[dev\]$/m);
  assert.match(top, /^ {2}workflow_call:/m);
});

test('C3208 release check needs ci, ci job calls ci.yml, publish keeps environment npm-publish and id-token write', () => {
  const jobs = parseJobs(readWorkflow());
  assert.ok(jobs.ci, 'job ci ausente');
  assert.match(jobs.ci, /^ {4}uses: \.\/\.github\/workflows\/ci\.yml\s*$/m);
  assert.ok(jobs.check.split('\n').includes('    needs: ci'), 'needs: ci ausente no job check');
  assert.ok(jobs.publish.split('\n').includes('    environment: npm-publish'), 'environment npm-publish ausente');
  assert.match(jobs.publish, /^ {6}id-token: write\b/m);
});

test('C3209 check and publish keep the checkout credential; ci.yml checkouts drop it', () => {
  const jobs = parseJobs(readWorkflow());
  assert.doesNotMatch(jobs.check, /persist-credentials/);
  assert.doesNotMatch(jobs.publish, /persist-credentials/);
  const ciJobs = parseJobs(readCi());
  for (const [name, body] of Object.entries(ciJobs)) {
    assert.match(body, /^ {10}persist-credentials: false\s*$/m, `job ${name} do ci.yml sem persist-credentials: false`);
  }
});

test('release notes reach GITHUB_OUTPUT with a random delimiter, never a fixed one', () => {
  const notes = parseSteps(parseJobs(readWorkflow()).check)['Extract release notes from CHANGELOG'];
  assert.ok(notes, 'passo Extract release notes from CHANGELOG ausente no job check');
  assert.match(notes, /DELIM="[A-Z_]*\$\(openssl rand -hex 16\)"/, 'delimitador aleatorio ausente');
  assert.match(notes, /echo "notes<<\$DELIM"/);
  assert.doesNotMatch(notes, /notes<<[A-Z_]+"/, 'delimitador fixo no GITHUB_OUTPUT');
});
