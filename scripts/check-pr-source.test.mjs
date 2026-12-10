import process from 'node:process';
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { checkPrSource } from './check-pr-source.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-pr-source.mjs');
const REPO = 'itsManeka/amazing-scraper';

const check = (headRef, over = {}) =>
  checkPrSource({ headRef, baseRef: 'main', headRepo: REPO, baseRepo: REPO, ...over });

// Env explicito: nao herda HEAD_REF/BASE_REF etc. do runner
const runCli = (env) =>
  spawnSync(process.execPath, [SCRIPT], {
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf-8',
  });

const fullEnv = (over = {}) => ({
  HEAD_REF: 'dev',
  BASE_REF: 'main',
  HEAD_REPO: REPO,
  BASE_REPO: REPO,
  ...over,
});

describe('checkPrSource', () => {
  describe('Unit tests', () => {
    test('Passes: dev head to main base (same repo)', () => {
      assert.strictEqual(check('dev').allowed, true);
    });

    test('Passes: hotfix/fix-bug to main base (same repo)', () => {
      assert.strictEqual(check('hotfix/fix-bug').allowed, true);
    });

    test('Fails: feature/x to main with a reason', () => {
      const r = check('feature/x');
      assert.strictEqual(r.allowed, false);
      assert.match(r.reason, /Invalid head reference: feature\/x/);
    });

    test('Fails: hotfix/ with empty name and bare hotfix are rejected', () => {
      assert.strictEqual(check('hotfix/').allowed, false);
      assert.strictEqual(check('hotfix').allowed, false);
    });

    test('Fails: main to main and epic/x to main', () => {
      assert.strictEqual(check('main').allowed, false);
      assert.strictEqual(check('epic/x').allowed, false);
    });

    test('Passes: base dev accepts any head (feature/x)', () => {
      assert.strictEqual(check('feature/x', { baseRef: 'dev' }).allowed, true);
    });

    test('Fails closed: empty input in the API', () => {
      for (const field of ['headRef', 'baseRef', 'headRepo', 'baseRepo']) {
        const r = check('dev', { [field]: '' });
        assert.strictEqual(r.allowed, false, field);
        assert.match(r.reason, /Missing required/, field);
      }
    });

    test('Dev, DEV and Hotfix/x to main are rejected (case-sensitive match)', () => {
      for (const headRef of ['Dev', 'DEV', 'Hotfix/x', 'HOTFIX/x']) {
        assert.strictEqual(check(headRef).allowed, false, headRef);
      }
      assert.strictEqual(check('dev').allowed, true);
      assert.strictEqual(check('hotfix/x').allowed, true);
    });

    test('devx and hotfixes/x to main are rejected (no loose prefix match)', () => {
      for (const headRef of ['devx', 'xdev', 'dev/x', 'hotfixes/x', 'hotfix-x', 'xhotfix/y']) {
        assert.strictEqual(check(headRef).allowed, false, headRef);
      }
    });

    test('hotfix/ with only whitespace in the name is rejected', () => {
      for (const headRef of ['hotfix/ ', 'hotfix/   ', 'hotfix/\t']) {
        assert.strictEqual(check(headRef).allowed, false, JSON.stringify(headRef));
      }
      assert.strictEqual(check('hotfix/ a').allowed, true);
    });

    test('fork with valid dev head to main is rejected and the reason cites fork', () => {
      for (const headRef of ['dev', 'hotfix/x']) {
        const r = check(headRef, { headRepo: 'attacker/amazing-scraper' });
        assert.strictEqual(r.allowed, false, headRef);
        assert.match(r.reason, /fork/i, headRef);
      }
    });
  });

  describe('CLI tests via child_process', () => {
    test('CLI with each of the 4 envs missing exits 1 with the missing-env message', () => {
      for (const name of ['HEAD_REF', 'BASE_REF', 'HEAD_REPO', 'BASE_REPO']) {
        const env = fullEnv();
        delete env[name];
        const r = runCli(env);
        assert.strictEqual(r.status, 1, name);
        assert.match(r.stderr, /Missing required environment variables/, name);
        assert.strictEqual(r.stderr.trim().split('\n').length, 1, name);
      }
      assert.strictEqual(runCli({}).status, 1);
    });

    test('CLI dev to main (same repo) exits 0 and swapping the envs changes the result', () => {
      assert.strictEqual(runCli(fullEnv()).status, 0);
      assert.strictEqual(runCli(fullEnv({ HEAD_REF: 'main' })).status, 1);
      assert.strictEqual(runCli(fullEnv({ HEAD_REF: 'feature/x' })).status, 1);
      assert.strictEqual(runCli(fullEnv({ HEAD_REF: 'feature/x', BASE_REF: 'dev' })).status, 0);
      const fork = runCli(fullEnv({ HEAD_REPO: 'other/amazing-scraper' }));
      assert.strictEqual(fork.status, 1);
      assert.match(fork.stderr, /fork/i);
    });
  });
});
