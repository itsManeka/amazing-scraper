/**
 * Patch do typedoc 0.28.20 para aceitar minimatch 11.
 *
 * O dist/node-utils.js do typedoc chama `mini.matchOne` em `expandGlobs`; com minimatch 11 isso quebra
 * `npm run docs`. Este script troca o trecho pela forma do TypeStrong/typedoc PR #3169 (issue #3150).
 *
 * Criterio de remocao: quando um release do typedoc incluir #3169/#3150, apague este script, o passo
 * `node scripts/patch-typedoc-minimatch.mjs` do `prepare` e o override `overrides.typedoc.minimatch` do package.json.
 *
 * Roda no `prepare` do repo (dev). O consumidor do pacote publicado nao roda `prepare`.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_TYPEDOC_FILE = join(
  HERE,
  '..',
  'node_modules',
  'typedoc',
  'dist',
  'node-utils.js',
);

const ORIGINAL_RE =
  /return\s+mini\.set\.some\(\s*\(row\)\s*=>\s*mini\.matchOne\(\s*childPath,\s*row,\s*(?:\/\*\s*partial\s*\*\/\s*)?true\s*\)\s*\);/;
const PATCHED_RE = /return\s+mini\.match\(childPath\.join\("\/"\),\s*true\)\s*!==\s*mini\.negate;/;
const PATCHED_LINE = 'return mini.match(childPath.join("/"), true) !== mini.negate;';

const MISSING_MESSAGE = (file) =>
  `trecho do typedoc nao encontrado em ${file}: confira se o typedoc ja aceita minimatch 11 ` +
  '(release com TypeStrong/typedoc #3169/#3150); se sim, remova scripts/patch-typedoc-minimatch.mjs, ' +
  'o passo do prepare e o override overrides.typedoc.minimatch do package.json';

/**
 * Funcao pura: devolve o status e o texto resultante para o source dado.
 * Status: 'aplicado' | 'ja-aplicado' | 'trecho-ausente'.
 */
export function transformTypedocSource(source) {
  if (ORIGINAL_RE.test(source)) {
    return { status: 'aplicado', text: source.replace(ORIGINAL_RE, PATCHED_LINE) };
  }
  if (PATCHED_RE.test(source)) return { status: 'ja-aplicado', text: source };
  return { status: 'trecho-ausente', text: source };
}

/**
 * Aplica o patch no arquivo dado (default: node_modules/typedoc/dist/node-utils.js).
 * Arquivo ausente = typedoc nao instalado: status 'ausente', nada e criado.
 * Trecho desconhecido = erro (nao silencioso), arquivo intacto.
 */
export function patchTypedocFile(file = DEFAULT_TYPEDOC_FILE) {
  if (!existsSync(file)) return { status: 'ausente', file };
  const result = transformTypedocSource(readFileSync(file, 'utf8'));
  if (result.status === 'trecho-ausente') throw new Error(MISSING_MESSAGE(file));
  if (result.status === 'aplicado') writeFileSync(file, result.text, 'utf8');
  return { status: result.status, file };
}

const MESSAGES = {
  aplicado: (file) => `patch do typedoc aplicado em ${file}`,
  'ja-aplicado': (file) => `patch do typedoc ja aplicado (no-op): ${file}`,
  ausente: (file) => `typedoc nao instalado (no-op): ${file}`,
};

function isEntrypoint() {
  return (
    process.argv[1] !== undefined &&
    import.meta.url === pathToFileURL(resolve(process.argv[1])).href
  );
}

/**
 * CLI: argv[0] opcional = caminho do node-utils.js (default: DEFAULT_TYPEDOC_FILE).
 * io = { stdout, stderr } com write(). Devolve o exit code (0 ou 1).
 */
export function run(argv, io) {
  const target = argv[0] ?? DEFAULT_TYPEDOC_FILE;
  try {
    const { status, file } = patchTypedocFile(target);
    io.stdout.write(`${MESSAGES[status](file)}\n`);
    return 0;
  } catch (error) {
    io.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

if (isEntrypoint()) {
  process.exitCode = run(process.argv.slice(2), {
    stdout: process.stdout,
    stderr: process.stderr,
  });
}
