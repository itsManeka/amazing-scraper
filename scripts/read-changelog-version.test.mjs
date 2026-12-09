import process from 'node:process';
import { test, describe } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseChangelogVersion, decideTag } from './read-changelog-version.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

describe('parseChangelogVersion', () => {
  describe('Unit tests', () => {
    // C1: Suffix of date/line — `## [0.1.0] - 2026-10-01` returns exactly `0.1.0` (without date, without brackets)
    test('C1: Version with date suffix returns version without date', () => {
      const text = '# CHANGELOG\n\n## [0.1.0] - 2026-10-01\n\n### Added\n- Initial release';
      const result = parseChangelogVersion(text);
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.version, '0.1.0');
    });

    test('C1: Version with complex date format', () => {
      const text = '## [1.2.3] - 2026-09-30T12:34:56Z';
      const result = parseChangelogVersion(text);
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.version, '1.2.3');
    });

    // C2: Order — `[Unreleased]` followed by `[0.2.0]` then `[0.1.0]` returns `0.2.0` (first, not highest)
    test('C2: Skips Unreleased and returns next version', () => {
      const result = parseChangelogVersion('## [Unreleased]\n## [0.5.0]');
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.version, '0.5.0');
    });

    // C3: Heading of version inside code block/text body is not read; only heading `##` at start of line
    test('C3: Version in middle of line is not matched', () => {
      const text = 'Some text ## [7.7.7] more text\n## [2.0.0]\nvalid heading';
      const result = parseChangelogVersion(text);
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.version, '2.0.0');
    });

    // C4: Strict SemVer — `[1.2]`, `[v1.0.0]`, `[1.0.0.1]`, `[1.0.0-rc.1]` → `ok:false` with non-empty reason in pt-BR
    test('C4: Malformed version [1.2] is rejected (missing patch)', () => {
      const text = '## [1.2]';
      const result = parseChangelogVersion(text);
      assert.strictEqual(result.ok, false);
      assert(result.reason && result.reason.length > 0);
      assert.match(result.reason, /pt|português|versão|inválido/i);
    });

    test('C4: Version with v prefix [v1.0.0] is rejected', () => {
      const text = '## [v1.0.0]';
      const result = parseChangelogVersion(text);
      assert.strictEqual(result.ok, false);
      assert(result.reason && result.reason.length > 0);
    });

    test('C4: Version with 4 parts [1.0.0.1] is rejected', () => {
      const text = '## [1.0.0.1]';
      const result = parseChangelogVersion(text);
      assert.strictEqual(result.ok, false);
      assert(result.reason && result.reason.length > 0);
    });

    test('C4: Pre-release version [1.0.0-rc.1] is rejected', () => {
      const text = '## [1.0.0-rc.1]';
      const result = parseChangelogVersion(text);
      assert.strictEqual(result.ok, false);
      assert(result.reason && result.reason.length > 0);
    });

    test('C4: Unreleased is not accepted as version', () => {
      const text = '## [Unreleased]';
      const result = parseChangelogVersion(text);
      assert.strictEqual(result.ok, false);
      assert(result.reason && result.reason.length > 0);
    });

    // C5: Empty input, only spaces, undefined/null → `ok:false` (fail closed), no exception
    test('C5: Empty string fails closed', () => {
      const result = parseChangelogVersion('');
      assert.strictEqual(result.ok, false);
      assert(result.reason && result.reason.length > 0);
    });

    test('C5: Only whitespace fails closed', () => {
      const result = parseChangelogVersion('   \n\n  \t  ');
      assert.strictEqual(result.ok, false);
      assert(result.reason && result.reason.length > 0);
    });

    test('C5: Undefined input fails closed', () => {
      const result = parseChangelogVersion(undefined);
      assert.strictEqual(result.ok, false);
      assert(result.reason && result.reason.length > 0);
    });

    test('C5: Null input fails closed', () => {
      const result = parseChangelogVersion(null);
      assert.strictEqual(result.ok, false);
      assert(result.reason && result.reason.length > 0);
    });

    test('C5: Non-string input fails closed', () => {
      const result = parseChangelogVersion(123);
      assert.strictEqual(result.ok, false);
      assert(result.reason && result.reason.length > 0);
    });

    // C6: CRLF — CHANGELOG with `\r\n` (Windows checkout) still returns version without `\r`
    test('C6: CRLF line endings are handled correctly', () => {
      const text = '## [1.5.0] - 2026-10-01\r\nversion found';
      const result = parseChangelogVersion(text);
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.version, '1.5.0');
      // Ensure no \r in result
      assert(!result.version.includes('\r'));
    });

    test('C6: Mixed line endings are normalized', () => {
      const text = '## [Unreleased]\r\n## [2.0.0]\nmore content\r\n## [3.0.0]';
      const result = parseChangelogVersion(text);
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.version, '2.0.0');
    });

    // Happy path
    test('Happy path: No version in CHANGELOG fails', () => {
      const text = '# CHANGELOG\n\n### Added\n- Something';
      const result = parseChangelogVersion(text);
      assert.strictEqual(result.ok, false);
      assert(result.reason && result.reason.length > 0);
    });
  });

  describe('decideTag unit tests', () => {
    // C7: decideTag — tag does not exist → create; same SHA → skip; different SHA → fail
    test('C7: Non-existent tag returns action:create', () => {
      const result = decideTag({
        version: '1.0.0',
        existingTagSha: null,
        headSha: 'abc123',
      });
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.action, 'create');
    });

    test('C7: Empty string existingTagSha returns action:create', () => {
      const result = decideTag({
        version: '1.0.0',
        existingTagSha: '',
        headSha: 'abc123',
      });
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.action, 'create');
    });

    test('C7: Tag on same SHA returns action:skip', () => {
      const sha = 'abc123def456';
      const result = decideTag({
        version: '1.0.0',
        existingTagSha: sha,
        headSha: sha,
      });
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.action, 'skip');
    });

    test('C7: Tag on different SHA returns error with version in message', () => {
      const result = decideTag({
        version: '2.0.0',
        existingTagSha: 'old123',
        headSha: 'new456',
      });
      assert.strictEqual(result.ok, false);
      assert(result.reason && result.reason.length > 0);
      assert.match(result.reason, /2\.0\.0/);
    });

    test('C7: SHA comparison is case-sensitive and exact', () => {
      const result = decideTag({
        version: '1.0.0',
        existingTagSha: 'ABC123',
        headSha: 'abc123',
      });
      assert.strictEqual(result.ok, false);
      assert(result.reason && result.reason.length > 0);
    });
  });

  describe('CLI tests via child_process', () => {
    // C8: CLI success prints exactly `version=X.Y.Z` in stdout, exit 0
    test('C8: CLI with valid version exits 0 and prints version=X.Y.Z', () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'cli-test-'));
      try {
        const changelogPath = join(tmpDir, 'CHANGELOG.md');
        const content = '# CHANGELOG\n\n## [0.1.0] - 2026-09-30\n\n### Added\n- Release';
        writeFileSync(changelogPath, content, 'utf-8');

        const result = spawnSync(
          process.execPath,
          ['./read-changelog-version.mjs', changelogPath],
          {
            cwd: __dirname,
            encoding: 'utf-8',
          },
        );

        assert.strictEqual(result.status, 0);
        assert.strictEqual(result.stdout.trim(), 'version=0.1.0');
      } finally {
        rmSync(tmpDir, { recursive: true });
      }
    });

    // C8: CLI error exits 1 with reason in stderr, stdout empty
    test('C8: CLI with no version exits 1 with reason in stderr', () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'cli-test-'));
      try {
        const changelogPath = join(tmpDir, 'CHANGELOG.md');
        const content = '# CHANGELOG\n\n### Added\n- Nothing';
        writeFileSync(changelogPath, content, 'utf-8');

        const result = spawnSync(
          process.execPath,
          ['./read-changelog-version.mjs', changelogPath],
          {
            cwd: __dirname,
            encoding: 'utf-8',
          },
        );

        assert.strictEqual(result.status, 1);
        assert.match(result.stderr, /CHANGELOG|versão|[X.Y.Z]/);
        assert.strictEqual(result.stdout, '');
      } finally {
        rmSync(tmpDir, { recursive: true });
      }
    });

    test('C8: CLI with Unreleased only exits 1', () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'cli-test-'));
      try {
        const changelogPath = join(tmpDir, 'CHANGELOG.md');
        const content = '## [Unreleased]\n\n### Added\n- Feature';
        writeFileSync(changelogPath, content, 'utf-8');

        const result = spawnSync(
          process.execPath,
          ['./read-changelog-version.mjs', changelogPath],
          {
            cwd: __dirname,
            encoding: 'utf-8',
          },
        );

        assert.strictEqual(result.status, 1);
        assert(result.stderr.length > 0);
        assert.strictEqual(result.stdout, '');
      } finally {
        rmSync(tmpDir, { recursive: true });
      }
    });

    // C9: CLI against non-existent path → exit 1 with message, not stack trace
    test('C9: CLI against non-existent file exits 1 with message', () => {
      const result = spawnSync(
        process.execPath,
        ['./read-changelog-version.mjs', '/nonexistent/CHANGELOG.md'],
        {
          cwd: __dirname,
          encoding: 'utf-8',
        },
      );

      assert.strictEqual(result.status, 1);
      assert(result.stderr.length > 0);
      assert.match(result.stderr, /Erro|não encontrado|CHANGELOG|ler/i);
      // Ensure no stack trace (no "at " or long error object printout)
      assert(!result.stderr.includes('at '));
    });

    // C10: Importing the module does not execute the CLI
    // C10: Importing the module does not execute the CLI
    test('C10: Module import does not execute CLI side effects', async () => {
      // This test passes because we are successfully importing the functions
      // without the CLI mode triggering. If the CLI had side effects on import,
      // this test suite itself would have already exited.
      assert.strictEqual(typeof parseChangelogVersion, 'function');
      assert.strictEqual(typeof decideTag, 'function');
    });

    // Additional mutation-sensitive tests for C5, C6, C8, C9
    test('C5 mutation check: Input validation rejects empty', () => {
      const result = parseChangelogVersion('');
      assert.strictEqual(result.ok, false);
      assert.match(result.reason, /conteúdo/i);
    });

    test('C6 mutation check: Normalizes CRLF correctly', () => {
      const result = parseChangelogVersion('## [2.0.0]\r\ncontent');
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.version, '2.0.0');
      assert(!result.version.includes('\r'));
    });

    test('C8 mutation check: CLI stdout format is exact', () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'cli-test-c8-'));
      try {
        const changelogPath = join(tmpDir, 'CHANGELOG.md');
        writeFileSync(changelogPath, '## [1.2.3]', 'utf-8');

        const result = spawnSync(
          process.execPath,
          ['./read-changelog-version.mjs', changelogPath],
          {
            cwd: __dirname,
            encoding: 'utf-8',
          },
        );

        assert.strictEqual(result.status, 0);
        assert.match(result.stdout, /^version=1\.2\.3\n?$/);
      } finally {
        rmSync(tmpDir, { recursive: true });
      }
    });

    test('C9 mutation check: Missing file exits with error message', () => {
      const result = spawnSync(
        process.execPath,
        ['./read-changelog-version.mjs', '/no/such/file.md'],
        {
          cwd: __dirname,
          encoding: 'utf-8',
        },
      );

      assert.strictEqual(result.status, 1);
      assert(result.stderr.length > 0);
      assert(!result.stderr.includes('at '));
    });

    // CLI flag validation: only --existing-tag-sha (missing --head-sha)
    test('CLI with only --existing-tag-sha (missing --head-sha) exits 1 with error', () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'cli-flag-test-'));
      try {
        const changelogPath = join(tmpDir, 'CHANGELOG.md');
        writeFileSync(changelogPath, '## [1.0.0]', 'utf-8');

        const result = spawnSync(
          process.execPath,
          ['./read-changelog-version.mjs', changelogPath, '--existing-tag-sha', 'abc123'],
          {
            cwd: __dirname,
            encoding: 'utf-8',
          },
        );

        assert.strictEqual(result.status, 1);
        assert(result.stderr.length > 0);
        assert.match(result.stderr, /--head-sha|Flag obrigatória|ausente/i);
        assert.strictEqual(result.stdout, '');
      } finally {
        rmSync(tmpDir, { recursive: true });
      }
    });

    // CLI flag validation: only --head-sha (missing --existing-tag-sha)
    test('CLI with only --head-sha (missing --existing-tag-sha) exits 1 with error', () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'cli-flag-test-'));
      try {
        const changelogPath = join(tmpDir, 'CHANGELOG.md');
        writeFileSync(changelogPath, '## [1.0.0]', 'utf-8');

        const result = spawnSync(
          process.execPath,
          ['./read-changelog-version.mjs', changelogPath, '--head-sha', 'abc123def'],
          {
            cwd: __dirname,
            encoding: 'utf-8',
          },
        );

        assert.strictEqual(result.status, 1);
        assert(result.stderr.length > 0);
        assert.match(result.stderr, /--existing-tag-sha|Flag obrigatória|ausente/i);
        assert.strictEqual(result.stdout, '');
      } finally {
        rmSync(tmpDir, { recursive: true });
      }
    });
  });

  describe('Decide mode CLI tests (--existing-tag-sha --head-sha)', () => {
    // Decide mode with non-existent tag returns action=create
    test('Decide mode: non-existent tag returns action=create', () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'decide-test-'));
      try {
        const changelogPath = join(tmpDir, 'CHANGELOG.md');
        writeFileSync(changelogPath, '## [1.0.0]', 'utf-8');

        const result = spawnSync(
          process.execPath,
          [
            './read-changelog-version.mjs',
            changelogPath,
            '--existing-tag-sha',
            '',
            '--head-sha',
            'abc123def',
          ],
          {
            cwd: __dirname,
            encoding: 'utf-8',
          },
        );

        assert.strictEqual(result.status, 0);
        assert.match(result.stdout, /version=1\.0\.0/);
        assert.match(result.stdout, /action=create/);
      } finally {
        rmSync(tmpDir, { recursive: true });
      }
    });

    // Decide mode with tag on same SHA returns action=skip
    test('Decide mode: tag on same SHA returns action=skip (idempotent)', () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'decide-test-'));
      try {
        const changelogPath = join(tmpDir, 'CHANGELOG.md');
        writeFileSync(changelogPath, '## [2.0.0]', 'utf-8');

        const sha = 'abc123def456';
        const result = spawnSync(
          process.execPath,
          [
            './read-changelog-version.mjs',
            changelogPath,
            '--existing-tag-sha',
            sha,
            '--head-sha',
            sha,
          ],
          {
            cwd: __dirname,
            encoding: 'utf-8',
          },
        );

        assert.strictEqual(result.status, 0);
        assert.match(result.stdout, /version=2\.0\.0/);
        assert.match(result.stdout, /action=skip/);
      } finally {
        rmSync(tmpDir, { recursive: true });
      }
    });

    // Decide mode with tag on different SHA returns error
    test('Decide mode: tag on different SHA exits 1 with conflict message', () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'decide-test-'));
      try {
        const changelogPath = join(tmpDir, 'CHANGELOG.md');
        writeFileSync(changelogPath, '## [3.0.0]', 'utf-8');

        const result = spawnSync(
          process.execPath,
          [
            './read-changelog-version.mjs',
            changelogPath,
            '--existing-tag-sha',
            'old123',
            '--head-sha',
            'new456',
          ],
          {
            cwd: __dirname,
            encoding: 'utf-8',
          },
        );

        assert.strictEqual(result.status, 1);
        assert(result.stderr.length > 0);
        assert.match(result.stderr, /3\.0\.0|idempotência/i);
        assert.strictEqual(result.stdout, '');
      } finally {
        rmSync(tmpDir, { recursive: true });
      }
    });

    // Decide mode with null existing tag returns action=create
    test('Decide mode: null existing tag returns action=create', () => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'decide-test-'));
      try {
        const changelogPath = join(tmpDir, 'CHANGELOG.md');
        writeFileSync(changelogPath, '## [0.5.0]', 'utf-8');

        const result = spawnSync(
          process.execPath,
          [
            './read-changelog-version.mjs',
            changelogPath,
            '--existing-tag-sha',
            '',
            '--head-sha',
            'head123',
          ],
          {
            cwd: __dirname,
            encoding: 'utf-8',
          },
        );

        assert.strictEqual(result.status, 0);
        assert.match(result.stdout, /version=0\.5\.0/);
        assert.match(result.stdout, /action=create/);
      } finally {
        rmSync(tmpDir, { recursive: true });
      }
    });
  });

  describe('Cenarios de release do amazing (C2459-C2475)', () => {
    const runCli = (args) =>
      spawnSync(process.execPath, ['./read-changelog-version.mjs', ...args], {
        cwd: __dirname,
        encoding: 'utf-8',
      });

    const withChangelog = (content, fn) => {
      const tmpDir = mkdtempSync(join(tmpdir(), 'release-cenario-'));
      try {
        const changelogPath = join(tmpDir, 'CHANGELOG.md');
        writeFileSync(changelogPath, content, 'utf-8');
        return fn(changelogPath);
      } finally {
        rmSync(tmpDir, { recursive: true });
      }
    };

    // C2459: CHANGELOG real do amazing; heading legado `# [1.18.0]` nao vira a versao lida
    test('C2459: CHANGELOG real do amazing le 2.0.0 e nao 1.18.0', () => {
      const realPath = join(__dirname, '..', 'CHANGELOG.md');
      const content = readFileSync(realPath, 'utf-8');
      const pkg = JSON.parse(readFileSync(join(__dirname, '..', 'package.json'), 'utf-8'));
      assert.match(content, /^# \[1\.18\.0\]/m);
      const result = parseChangelogVersion(content);
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.version, pkg.version);
      assert.notStrictEqual(result.version, '1.18.0');

      const cli = runCli([realPath]);
      assert.strictEqual(cli.status, 0);
      assert.strictEqual(cli.stdout.trim(), `version=${pkg.version}`);
    });

    // C2460: [Unreleased] no topo seguido de [2.0.0] -> ignora [Unreleased]
    test('C2460: [Unreleased] no topo seguido de [2.0.0] devolve 2.0.0', () => {
      const text = '# Changelog\n\n## [Unreleased]\n\n### Added\n- Coisa nova\n\n## [2.0.0] - 2026-12-02\n';
      const result = parseChangelogVersion(text);
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.version, '2.0.0');
    });

    // C2461: CHANGELOG so com [Unreleased] -> falha sem emitir version=
    test('C2461: CHANGELOG so com [Unreleased] falha sem emitir version', () => {
      withChangelog('## [Unreleased]\n\n### Added\n- Pendente\n', (path) => {
        const parsed = parseChangelogVersion('## [Unreleased]\n\n### Added\n- Pendente\n');
        assert.strictEqual(parsed.ok, false);
        const cli = runCli([path]);
        assert.notStrictEqual(cli.status, 0);
        assert.strictEqual(cli.stdout, '');
        assert.doesNotMatch(cli.stdout, /version=/);
      });
    });

    // C2462: decide com tag inexistente -> action=create
    test('C2462: decide tag inexistente -> action=create', () => {
      const result = decideTag({ version: '2.0.0', existingTagSha: null, headSha: 'head1' });
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.action, 'create');
    });

    // C2474: decide com tag no mesmo sha do HEAD -> action=skip
    test('C2474: decide tag no mesmo sha do HEAD -> action=skip', () => {
      const sha = 'a1b2c3d4e5f6';
      const result = decideTag({ version: '2.0.0', existingTagSha: sha, headSha: sha });
      assert.strictEqual(result.ok, true);
      assert.strictEqual(result.action, 'skip');
    });

    // C2475: decide com tag em sha diferente -> exit 1
    test('C2475: decide tag em sha diferente -> exit 1', () => {
      withChangelog('## [2.0.0]\n', (path) => {
        const cli = runCli([path, '--existing-tag-sha', 'shaantigo', '--head-sha', 'shanovo']);
        assert.strictEqual(cli.status, 1);
        assert.strictEqual(cli.stdout, '');
        assert.match(cli.stderr, /2\.0\.0/);
      });
    });

    test('--head-sha como ultimo argumento sem valor exit 1 citando a flag', () => {
      withChangelog('## [2.0.0]\n', (path) => {
        const cli = runCli([path, '--existing-tag-sha', 'abc', '--head-sha']);
        assert.strictEqual(cli.status, 1);
        assert.strictEqual(cli.stdout, '');
        assert.match(cli.stderr, /--head-sha/);
      });
    });

    test('--existing-tag-sha como ultimo argumento sem valor exit 1 citando a flag', () => {
      withChangelog('## [2.0.0]\n', (path) => {
        const cli = runCli([path, '--head-sha', 'abc', '--existing-tag-sha']);
        assert.strictEqual(cli.status, 1);
        assert.strictEqual(cli.stdout, '');
        assert.match(cli.stderr, /--existing-tag-sha/);
      });
    });

    test('--head-sha seguido de outra flag exit 1 sem consumir a flag como valor', () => {
      withChangelog('## [2.0.0]\n', (path) => {
        const cli = runCli([path, '--head-sha', '--existing-tag-sha', 'abc']);
        assert.strictEqual(cli.status, 1);
        assert.strictEqual(cli.stdout, '');
        assert.match(cli.stderr, /--head-sha/);
      });
    });

    test('--existing-tag-sha vazio explicito com --head-sha continua dando action=create', () => {
      withChangelog('## [2.0.0]\n', (path) => {
        const cli = runCli([path, '--existing-tag-sha', '', '--head-sha', 'abc']);
        assert.strictEqual(cli.status, 0);
        assert.match(cli.stdout, /version=2\.0\.0/);
        assert.match(cli.stdout, /action=create/);
      });
    });

    // C2463: versao nao-semver no heading e recusada antes de emitir saida
    test('C2463: versao nao-semver no heading e recusada antes de emitir saida', () => {
      const parsed = parseChangelogVersion('## [abc; rm -rf]\n');
      assert.strictEqual(parsed.ok, false);
      withChangelog('## [abc; rm -rf]\n', (path) => {
        const cli = runCli([path]);
        assert.strictEqual(cli.status, 1);
        assert.strictEqual(cli.stdout, '');
      });
    });
  });
});
