import { test, describe, after } from 'node:test';
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import process from 'node:process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { patchTypedocFile, run, transformTypedocSource } from './patch-typedoc-minimatch.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'patch-typedoc-minimatch.mjs');

// Trecho do dist/node-utils.js do typedoc 0.28.20, formatado em varias linhas (como no pacote publicado).
const ORIGINAL_DIST = [
  'function expandGlobs(childPath, mini) {',
  '  if (childPath.length > 0) {',
  '    return mini.set.some((row) => mini.matchOne(',
  '      childPath,',
  '      row,',
  '      /* partial */',
  '      true',
  '    ));',
  '  }',
  '  return false;',
  '}',
  '',
].join('\n');

const PATCHED_LINE = 'return mini.match(childPath.join("/"), true) !== mini.negate;';

const scratch = [];
after(() => {
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true });
});

/** Cria um diretorio temporario com node-utils.js(conteudo); devolve o caminho do arquivo. */
function makeFixture(content) {
  const dir = mkdtempSync(join(tmpdir(), 'patch-typedoc-'));
  scratch.push(dir);
  const file = join(dir, 'node-utils.js');
  writeFileSync(file, content, 'utf8');
  return file;
}

describe('patch-typedoc-minimatch: patchTypedocFile', () => {
  test('vazio/default: arquivo ausente (typedoc nao instalado) = no-op, nada criado', () => {
    const dir = mkdtempSync(join(tmpdir(), 'patch-typedoc-'));
    scratch.push(dir);
    const file = join(dir, 'node-utils.js');
    const result = patchTypedocFile(file);
    assert.strictEqual(result.status, 'ausente');
    assert.strictEqual(existsSync(file), false);
  });

  test('comum: aplica o trecho original (multilinha com /* partial */) pela linha do PR #3169', () => {
    const file = makeFixture(ORIGINAL_DIST);
    const result = patchTypedocFile(file);
    assert.strictEqual(result.status, 'aplicado');
    const text = readFileSync(file, 'utf8');
    assert.ok(text.includes(PATCHED_LINE), 'linha do patch ausente apos aplicar');
    assert.ok(!text.includes('mini.matchOne'), 'trecho original ainda presente');
    assert.ok(text.includes('return false;'), 'codigo vizinho foi alterado');
  });

  test('idempotente: segunda rodada e no-op (ja-aplicado) sem reescrever o arquivo', () => {
    const file = makeFixture(ORIGINAL_DIST);
    patchTypedocFile(file);
    const depois1 = readFileSync(file, 'utf8');
    const result = patchTypedocFile(file);
    assert.strictEqual(result.status, 'ja-aplicado');
    assert.strictEqual(readFileSync(file, 'utf8'), depois1);
  });

  test('degenerado: trecho desconhecido = erro com instrucao de remocao, arquivo intacto', () => {
    const content = 'function outra() {\n  return mini.set.some((row) => row.test());\n}\n';
    const file = makeFixture(content);
    assert.throws(() => patchTypedocFile(file), (error) => {
      assert.ok(error instanceof Error);
      assert.ok(error.message.includes('nao encontrado'), error.message);
      assert.ok(error.message.includes('remova'), error.message);
      return true;
    });
    assert.strictEqual(readFileSync(file, 'utf8'), content);
  });

  test('degenerado: arquivo vazio = erro (nao e no-op), nada escrito', () => {
    const file = makeFixture('');
    assert.throws(() => patchTypedocFile(file), /nao encontrado/);
    assert.strictEqual(readFileSync(file, 'utf8'), '');
  });
});

const ORIGINAL_ONE_LINE =
  'function expandGlobs(childPath, mini) {\n' +
  '  return mini.set.some((row) => mini.matchOne(childPath, row, /* partial */ true));\n' +
  '}\n';

const ORIGINAL_NO_COMMENT =
  'function expandGlobs(childPath, mini) {\n' +
  '  return mini.set.some((row) => mini.matchOne(childPath, row, true));\n' +
  '}\n';

describe('patch-typedoc-minimatch: transformTypedocSource', () => {
  test('comum: trecho em linha unica com /* partial */ e aplicado', () => {
    const result = transformTypedocSource(ORIGINAL_ONE_LINE);
    assert.strictEqual(result.status, 'aplicado');
    assert.ok(result.text.includes(PATCHED_LINE), 'linha do patch ausente');
    assert.ok(!result.text.includes('mini.matchOne'), 'trecho original ainda presente');
  });

  test('comum: trecho em linha unica sem o comentario e aplicado', () => {
    const result = transformTypedocSource(ORIGINAL_NO_COMMENT);
    assert.strictEqual(result.status, 'aplicado');
    assert.ok(result.text.includes(PATCHED_LINE), 'linha do patch ausente');
    assert.ok(!result.text.includes('mini.matchOne'), 'trecho original ainda presente');
  });

  test('degenerado: original e patchado no mesmo source -> aplicado (original tem precedencia), sem mini.matchOne', () => {
    const source = `${ORIGINAL_ONE_LINE}\n${PATCHED_LINE}\n`;
    const result = transformTypedocSource(source);
    assert.strictEqual(result.status, 'aplicado');
    assert.ok(!result.text.includes('mini.matchOne'), 'trecho original ainda presente');
    assert.ok(result.text.includes(PATCHED_LINE), 'linha do patch ausente');
  });
});

function fakeIo() {
  const out = [];
  const err = [];
  return {
    out,
    err,
    io: {
      stdout: {
        write: (s) => {
          out.push(s);
        },
      },
      stderr: {
        write: (s) => {
          err.push(s);
        },
      },
    },
  };
}

describe('patch-typedoc-minimatch: run (CLI)', () => {
  test('comum: arquivo com trecho original -> exit 0 e stdout com "aplicado"', () => {
    const file = makeFixture(ORIGINAL_DIST);
    const { out, err, io } = fakeIo();
    assert.strictEqual(run([file], io), 0);
    assert.ok(out.join('').includes('patch do typedoc aplicado'), out.join(''));
    assert.strictEqual(err.length, 0);
  });

  test('idempotente: segunda rodada -> exit 0 e stdout com "no-op"', () => {
    const file = makeFixture(ORIGINAL_DIST);
    run([file], fakeIo().io);
    const { out, io } = fakeIo();
    assert.strictEqual(run([file], io), 0);
    assert.ok(out.join('').includes('ja aplicado (no-op)'), out.join(''));
  });

  test('vazio/default: arquivo ausente -> exit 0 e stdout com "nao instalado", nada criado', () => {
    const dir = mkdtempSync(join(tmpdir(), 'patch-typedoc-'));
    scratch.push(dir);
    const file = join(dir, 'node-utils.js');
    const { out, io } = fakeIo();
    assert.strictEqual(run([file], io), 0);
    assert.ok(out.join('').includes('nao instalado'), out.join(''));
    assert.strictEqual(existsSync(file), false);
  });

  test('degenerado: trecho desconhecido -> exit 1, stderr com instrucao de remocao, arquivo intacto', () => {
    const content = 'function outra() {\n  return mini.set.some((row) => row.test());\n}\n';
    const file = makeFixture(content);
    const { out, err, io } = fakeIo();
    assert.strictEqual(run([file], io), 1);
    assert.ok(err.join('').includes('remova scripts/patch-typedoc-minimatch.mjs'), err.join(''));
    assert.strictEqual(out.length, 0);
    assert.strictEqual(readFileSync(file, 'utf8'), content);
  });

  test('fio de producao: node <script> <fixture desconhecida> -> status 1 e stderr com a mensagem', () => {
    const content = 'function outra() {\n  return mini.set.some((row) => row.test());\n}\n';
    const file = makeFixture(content);
    const result = spawnSync(process.execPath, [SCRIPT, file], { encoding: 'utf8' });
    assert.strictEqual(result.status, 1, result.stderr);
    assert.ok(result.stderr.includes('remova scripts/patch-typedoc-minimatch.mjs'), result.stderr);
    assert.strictEqual(readFileSync(file, 'utf8'), content);
  });
});
