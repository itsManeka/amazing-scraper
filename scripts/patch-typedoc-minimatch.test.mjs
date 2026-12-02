import { test, describe, after } from 'node:test';
import assert from 'node:assert';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { patchTypedocFile } from './patch-typedoc-minimatch.mjs';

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
