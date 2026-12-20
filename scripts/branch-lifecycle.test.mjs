import process from 'node:process';
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { shouldDeleteBranch, pickRestoreSha, isFreshActivity } from './branch-lifecycle.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO = 'itsManeka/gibipromo';
const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const MIN = 60 * 1000;
const NOW = Date.parse('2026-11-08T12:00:00Z');
const ago = (ms) => new Date(NOW - ms).toISOString().replace('.000Z', 'Z');
const FRESH_TS = ago(MIN);

const base = (over = {}) => ({
  merged: true,
  headRef: 'feature/x',
  headRepo: REPO,
  baseRepo: REPO,
  aheadBy: 0,
  openPrsWithBaseHead: 0,
  openPrsWithSameHead: 0,
  ...over,
});

describe('shouldDeleteBranch', () => {
  test('merge commit (aheadBy 0) deletes feature/x, epic/a and hotfix/b', () => {
    for (const headRef of ['feature/x', 'epic/a', 'hotfix/b']) {
      assert.strictEqual(shouldDeleteBranch(base({ headRef })).delete, true, headRef);
    }
  });

  test('dependabot branch with aheadBy 0 deletes; other open PRs at 0 with aheadBy 2 keeps', () => {
    assert.strictEqual(
      shouldDeleteBranch(base({ headRef: 'dependabot/npm_and_yarn/x' })).delete,
      true,
    );
    assert.strictEqual(
      shouldDeleteBranch(base({ openPrsWithSameHead: 0, aheadBy: 2 })).delete,
      false,
    );
  });

  test('head that is base of an open PR keeps branch and reason cites open PR', () => {
    const r = shouldDeleteBranch(base({ openPrsWithBaseHead: 1 }));
    assert.strictEqual(r.delete, false);
    assert.match(r.reason, /open PR/);
  });

  test('PR closed without merge keeps branch', () => {
    const r = shouldDeleteBranch(base({ merged: false }));
    assert.strictEqual(r.delete, false);
    assert.match(r.reason, /without merge/);
  });

  test('C2778: boundary aheadBy 1 keeps, aheadBy 0 deletes, reason cites the exact ahead_by', () => {
    assert.strictEqual(shouldDeleteBranch(base({ aheadBy: 0 })).delete, true);
    assert.strictEqual(shouldDeleteBranch(base({ aheadBy: 1 })).delete, false);
    const r3 = shouldDeleteBranch(base({ aheadBy: 3 }));
    assert.strictEqual(r3.delete, false);
    assert.match(r3.reason, /ahead_by=3/);
    assert.match(shouldDeleteBranch(base({ aheadBy: 7 })).reason, /ahead_by=7/);
  });

  test('C2779: main, dev and their variants as head never delete even with aheadBy 0', () => {
    for (const headRef of [
      'main',
      'dev',
      'Dev',
      'DEV',
      'Main',
      'dev ',
      ' dev',
      'refs/heads/dev',
      'refs/heads/main',
    ]) {
      assert.strictEqual(shouldDeleteBranch(base({ headRef })).delete, false, headRef);
    }
  });

  test('C3200: head master, Master and refs/heads/master never delete even with aheadBy 0', () => {
    for (const headRef of ['master', 'Master', 'refs/heads/master']) {
      const r = shouldDeleteBranch(base({ headRef }));
      assert.strictEqual(r.delete, false, headRef);
      assert.match(r.reason, /protected branch/, headRef);
    }
  });

  test('C3201: head feature/x that is base of an open PR keeps the branch (openPrsWithBaseHead > 0)', () => {
    const r = shouldDeleteBranch(base({ headRef: 'feature/x', openPrsWithBaseHead: 2 }));
    assert.strictEqual(r.delete, false);
    assert.match(r.reason, /base of 2 open PR/);
  });

  test('C3202: head feature/x with another open PR on the same head keeps the branch (openPrsWithSameHead > 0)', () => {
    const r = shouldDeleteBranch(base({ headRef: 'feature/x', openPrsWithSameHead: 1 }));
    assert.strictEqual(r.delete, false);
    assert.match(r.reason, /head of 1 other open PR/);
  });

  test('C2780: fork, closed without merge and head of another open PR keep the branch citing the cause', () => {
    const fork = shouldDeleteBranch(base({ headRepo: 'attacker/gibipromo' }));
    assert.strictEqual(fork.delete, false);
    assert.match(fork.reason, /fork/i);
    const closed = shouldDeleteBranch(base({ merged: false }));
    assert.strictEqual(closed.delete, false);
    assert.match(closed.reason, /without merge/);
    const same = shouldDeleteBranch(base({ openPrsWithSameHead: 1 }));
    assert.strictEqual(same.delete, false);
    assert.match(same.reason, /head of 1 other open PR\(s\)/);
    assert.strictEqual(shouldDeleteBranch(base({ openPrsWithSameHead: 2 })).delete, false);
    assert.strictEqual(shouldDeleteBranch(base({ openPrsWithSameHead: '0' })).delete, true);
  });

  test('C2781: missing or invalid aheadBy and openPrsWithSameHead fail closed without throwing', () => {
    for (const aheadBy of [undefined, null, '', Number.NaN, 'abc', -1, 1.5]) {
      let r;
      assert.doesNotThrow(() => {
        r = shouldDeleteBranch(base({ aheadBy }));
      });
      assert.strictEqual(r.delete, false, String(aheadBy));
    }
    for (const openPrsWithSameHead of [undefined, null, '', 'abc', -1]) {
      let r;
      assert.doesNotThrow(() => {
        r = shouldDeleteBranch(base({ openPrsWithSameHead }));
      });
      assert.strictEqual(r.delete, false, String(openPrsWithSameHead));
      assert.match(r.reason, /count unknown/);
    }
    assert.strictEqual(shouldDeleteBranch(base({ aheadBy: '0' })).delete, true);
    for (const aheadBy of [' 0', '0x0', '00']) {
      assert.strictEqual(shouldDeleteBranch(base({ aheadBy })).delete, false, aheadBy);
    }
  });
});

describe('pickRestoreSha', () => {
  const MAIN_SHA = 'fedcba0987654321fedcba0987654321fedcba09';
  const pick = (activityTimestamp) =>
    pickRestoreSha({ activityBefore: SHA_A, activityTimestamp, now: NOW, mainSha: SHA_B });

  test('C2782: fresh valid activity wins over main; bad SHAs fall back; uppercase is normalized', () => {
    const win = pickRestoreSha({
      activityBefore: '1234567890abcdef1234567890abcdef12345678',
      activityTimestamp: FRESH_TS,
      now: NOW,
      mainSha: MAIN_SHA,
    });
    assert.strictEqual(win.sha, '1234567890abcdef1234567890abcdef12345678');
    assert.strictEqual(win.source, 'activity');
    for (const activityBefore of [
      'a'.repeat(39),
      'a'.repeat(41),
      'g'.repeat(40),
      'null',
      '',
      undefined,
      null,
    ]) {
      const r = pickRestoreSha({
        activityBefore,
        activityTimestamp: FRESH_TS,
        now: NOW,
        mainSha: MAIN_SHA,
      });
      assert.strictEqual(r.sha, MAIN_SHA, String(activityBefore));
      assert.strictEqual(r.source, 'main', String(activityBefore));
    }
    const upper = pickRestoreSha({
      activityBefore: 'A'.repeat(40),
      activityTimestamp: FRESH_TS,
      now: NOW,
      mainSha: SHA_B,
    });
    assert.strictEqual(upper.sha, SHA_A);
    assert.strictEqual(upper.source, 'activity');
  });

  test('C2783: freshness window: 30 min valid, 31 min stale, 3 min in the future invalid, bad timestamp distinct', () => {
    assert.strictEqual(pick(ago(30 * MIN)).source, 'activity');
    assert.strictEqual(pick(ago(-2 * MIN)).source, 'activity');
    const stale = pick(ago(31 * MIN));
    assert.strictEqual(stale.source, 'main');
    assert.strictEqual(stale.sha, SHA_B);
    assert.match(stale.reason, /stale/);
    const future = pick(ago(-3 * MIN));
    assert.strictEqual(future.source, 'main');
    assert.match(future.reason, /stale/);
    for (const ts of ['', 'abc', undefined, null, '2026-13-45T99:99:99Z', 'Nov 8 2026']) {
      const r = pick(ts);
      assert.strictEqual(r.source, 'main', String(ts));
      assert.strictEqual(r.sha, SHA_B, String(ts));
      assert.match(r.reason, /missing or invalid/, String(ts));
      assert.doesNotMatch(r.reason, /stale/, String(ts));
    }
    assert.strictEqual(isFreshActivity({ before: SHA_A, timestamp: FRESH_TS, now: NOW }), true);
    assert.strictEqual(
      isFreshActivity({ before: SHA_A, timestamp: ago(31 * MIN), now: NOW }),
      false,
    );
    assert.strictEqual(isFreshActivity({ before: 'bad', timestamp: FRESH_TS, now: NOW }), false);
    assert.strictEqual(isFreshActivity({ before: SHA_A, timestamp: '', now: NOW }), false);
  });

  test('isFreshActivity rejects an empty before', () => {
    assert.strictEqual(isFreshActivity({ before: '', timestamp: FRESH_TS, now: NOW }), false);
  });

  test('no valid SHA at all yields no sha', () => {
    for (const mainSha of ['', undefined, 'zzz']) {
      const r = pickRestoreSha({ activityBefore: 'bad', mainSha });
      assert.strictEqual(r.sha, undefined);
      assert.strictEqual(r.source, undefined);
    }
  });
});

describe('CLI', () => {
  let dir;
  before(() => {
    dir = mkdtempSync(join(tmpdir(), 'branch-lifecycle-'));
  });
  after(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  let n = 0;
  function run(args, env) {
    const out = join(dir, `out-${n++}.txt`);
    writeFileSync(out, '');
    const res = spawnSync(process.execPath, [join(__dirname, 'branch-lifecycle.mjs'), ...args], {
      env: { PATH: process.env.PATH, GITHUB_OUTPUT: out, ...env },
      encoding: 'utf-8',
    });
    return { ...res, output: readFileSync(out, 'utf-8') };
  }

  const delEnv = (over = {}) => ({
    MERGED: 'true',
    HEAD_REF: 'feature/a',
    HEAD_REPO: REPO,
    BASE_REPO: REPO,
    AHEAD_BY: '0',
    OPEN_PRS_WITH_BASE_HEAD: '0',
    OPEN_PRS_WITH_SAME_HEAD: '0',
    ...over,
  });
  const realFresh = () => new Date(Date.now() - MIN).toISOString();
  const realStale = () => new Date(Date.now() - 31 * MIN).toISOString();

  test('delete mode wires env to decision for two distinct refs', () => {
    const a = run(['delete'], delEnv({ HEAD_REF: 'feature/a' }));
    const b = run(['delete'], delEnv({ HEAD_REF: 'epic/b' }));
    assert.strictEqual(a.status, 0);
    assert.strictEqual(b.status, 0);
    assert.match(a.output, /^delete=true$/m);
    assert.match(b.output, /^delete=true$/m);
    assert.match(a.output, /reason=.*feature\/a/);
    assert.match(b.output, /reason=.*epic\/b/);
    assert.match(run(['delete'], delEnv({ HEAD_REF: 'dev' })).output, /^delete=false$/m);
    const squash = run(['delete'], delEnv({ AHEAD_BY: '4' }));
    assert.match(squash.output, /^delete=false$/m);
    assert.match(squash.output, /ahead_by=4/);
  });

  test('restore mode wires activityBefore and mainSha from env (activity and main sources)', () => {
    const act = run(['restore'], {
      ACTIVITY_BEFORE: SHA_A,
      ACTIVITY_TIMESTAMP: realFresh(),
      MAIN_SHA: SHA_B,
    });
    assert.strictEqual(act.status, 0);
    assert.match(act.output, new RegExp(`^sha=${SHA_A}$`, 'm'));
    assert.match(act.output, /^source=activity$/m);
    const main = run(['restore'], { ACTIVITY_BEFORE: '', MAIN_SHA: SHA_B });
    assert.strictEqual(main.status, 0);
    assert.match(main.output, new RegExp(`^sha=${SHA_B}$`, 'm'));
    assert.match(main.output, /^source=main$/m);
    const stale = run(['restore'], {
      ACTIVITY_BEFORE: SHA_A,
      ACTIVITY_TIMESTAMP: realStale(),
      MAIN_SHA: SHA_B,
    });
    assert.strictEqual(stale.status, 0);
    assert.match(stale.output, /^source=main$/m);
    assert.match(stale.output, new RegExp(`^sha=${SHA_B}$`, 'm'));
    assert.match(stale.output, /^reason=.*stale/m);
  });

  test('restore CLI without ACTIVITY_TIMESTAMP picks main and says timestamp is missing', () => {
    const r = run(['restore'], { ACTIVITY_BEFORE: SHA_A, MAIN_SHA: SHA_B });
    assert.strictEqual(r.status, 0);
    assert.match(r.output, new RegExp(`^sha=${SHA_B}$`, 'm'));
    assert.match(r.output, /^reason=.*timestamp is missing or invalid/m);
  });

  test('C2784: restore CLI without any valid SHA exits non-zero and writes no sha', () => {
    const r = run(['restore'], { ACTIVITY_BEFORE: 'null', MAIN_SHA: '' });
    assert.notStrictEqual(r.status, 0);
    assert.doesNotMatch(r.output, /sha=/);
    assert.match(r.stderr, /No valid SHA/);
  });

  test('C2785: delete CLI with empty HEAD_REPO exits 0 with delete=false citing fork; same-head PRs come from env', () => {
    const r = run(['delete'], delEnv({ HEAD_REPO: '' }));
    assert.strictEqual(r.status, 0);
    assert.match(r.output, /^delete=false$/m);
    assert.match(r.output, /reason=.*fork/i);
    const same = run(['delete'], delEnv({ OPEN_PRS_WITH_SAME_HEAD: '1' }));
    assert.strictEqual(same.status, 0);
    assert.match(same.output, /^delete=false$/m);
    assert.match(same.output, /reason=.*head of 1 other open PR/);
    const unset = run(['delete'], delEnv({ OPEN_PRS_WITH_SAME_HEAD: '' }));
    assert.match(unset.output, /^delete=false$/m);
    assert.match(unset.output, /reason=.*Same-head open PR count unknown/);
  });

  test('C2786: activity-fresh CLI exits 0 only when fresh and 1 otherwise', () => {
    const fresh = run(['activity-fresh'], {
      ACTIVITY_BEFORE: SHA_A,
      ACTIVITY_TIMESTAMP: realFresh(),
    });
    assert.strictEqual(fresh.status, 0);
    const stale = run(['activity-fresh'], {
      ACTIVITY_BEFORE: SHA_A,
      ACTIVITY_TIMESTAMP: realStale(),
    });
    assert.strictEqual(stale.status, 1);
    const badSha = run(['activity-fresh'], {
      ACTIVITY_BEFORE: 'bad',
      ACTIVITY_TIMESTAMP: realFresh(),
    });
    assert.strictEqual(badSha.status, 1);
    const empty = run(['activity-fresh'], { ACTIVITY_BEFORE: '', ACTIVITY_TIMESTAMP: '' });
    assert.strictEqual(empty.status, 1);
  });

  test('C2787: hostile branch names do not inject lines into GITHUB_OUTPUT', () => {
    const hostile = [
      'a"; rm -rf /; echo "',
      '$(id)',
      'x\ndelete=true\nreason=pwn',
      'y\r\nsha=evil',
      'z=key=val',
    ];
    for (const HEAD_REF of hostile) {
      const r = run(['delete'], delEnv({ HEAD_REF }));
      assert.strictEqual(r.status, 0);
      const lines = r.output.split('\n').filter((l) => l !== '');
      assert.strictEqual(lines.length, 2, JSON.stringify(r.output));
      assert.match(lines[0], /^delete=(true|false)$/);
      assert.match(lines[1], /^reason=/);
    }
  });

  test('C2788: unknown mode or missing required env exits non-zero with message; the 3 modes exist', () => {
    const unknown = run(['frobnicate'], delEnv());
    assert.notStrictEqual(unknown.status, 0);
    assert.match(unknown.stderr, /Unknown mode/);
    assert.doesNotMatch(unknown.output, /delete=true/);
    const nomode = run([], delEnv());
    assert.notStrictEqual(nomode.status, 0);
    const missing = run(['delete'], delEnv({ HEAD_REF: '' }));
    assert.notStrictEqual(missing.status, 0);
    assert.match(missing.stderr, /Missing required/);
    assert.doesNotMatch(missing.output, /delete=true/);
    // Nomes de modo que o workflow chama: nenhum deles pode cair em "Unknown mode"
    for (const mode of ['delete', 'restore', 'activity-fresh']) {
      const r = run([mode], delEnv({ ACTIVITY_BEFORE: SHA_A, MAIN_SHA: SHA_B }));
      assert.doesNotMatch(r.stderr, /Unknown mode/, mode);
    }
  });
});
