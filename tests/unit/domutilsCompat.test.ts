import { readFileSync, realpathSync } from 'fs';
import { createRequire } from 'module';
import { dirname, join, resolve } from 'path';
import * as cheerio from 'cheerio';
import { parseDocument } from 'htmlparser2';

const root = resolve(__dirname, '..', '..');
const compatDir = realpathSync(join(root, 'vendor', 'domutils-compat'));
const rootRequire = createRequire(join(root, 'package.json'));
const DEPENDENTS = ['cheerio', 'cheerio-select', 'css-select', 'htmlparser2'];
const HELPERS = ['isTag', 'isCDATA', 'isText', 'isComment', 'isDocument', 'hasChildren'] as const;

type Exports = Record<string, unknown>;

interface Manifest {
  name?: string;
  version?: string;
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

function manifestOf(entry: string, name: string): Manifest {
  let dir = dirname(entry);
  while (dir !== dirname(dir)) {
    try {
      const manifest = readJson<Manifest>(join(dir, 'package.json'));
      if (manifest.name === name) return manifest;
    } catch (error) {
      if ((error as { code?: string }).code !== 'ENOENT') throw error;
    }
    dir = dirname(dir);
  }
  throw new Error(`package.json of ${name} not found above ${entry}`);
}

function domutilsSeenBy(dependent: string): { entry: string; exports: Exports } {
  const dependentRequire = createRequire(rootRequire.resolve(dependent));
  return {
    entry: realpathSync(dependentRequire.resolve('domutils')),
    exports: dependentRequire('domutils') as Exports,
  };
}

describe('domutils local compat package', () => {
  it('C4232: every cheerio dependent loads the vendored domutils backed by domutils-fixed >= 4.1.2', () => {
    for (const dependent of DEPENDENTS) {
      const { entry, exports } = domutilsSeenBy(dependent);
      expect(dirname(entry)).toBe(compatDir);

      const compatRequire = createRequire(entry);
      const fixed = compatRequire('domutils-fixed') as Exports;
      expect(fixed.textContent).toEqual(expect.any(Function));
      expect(exports.textContent).toBe(fixed.textContent);

      const { version = '' } = manifestOf(compatRequire.resolve('domutils-fixed'), 'domutils');
      const [major, minor, patch] = version.split('.').map(Number);
      expect(major * 1_000_000 + minor * 1_000 + patch).toBeGreaterThanOrEqual(4_001_002);
    }
  });

  it('C4233: the six helpers are the domhandler 5 references and classify real htmlparser2 nodes', () => {
    const { entry, exports } = domutilsSeenBy('css-select');
    const compatRequire = createRequire(entry);
    const domhandler = compatRequire('domhandler') as Exports;
    expect(manifestOf(compatRequire.resolve('domhandler'), 'domhandler').version).toMatch(/^5\./);

    for (const helper of HELPERS) {
      expect(domhandler[helper]).toEqual(expect.any(Function));
      expect(exports[helper]).toBe(domhandler[helper]);
    }

    const document = parseDocument('<p>text</p><!--note--><![CDATA[raw]]>', { recognizeCDATA: true });
    const [element, comment, cdata] = document.children;
    const text = parseDocument('plain').children[0];
    const check = (helper: (typeof HELPERS)[number], node: unknown): boolean =>
      (exports[helper] as (value: unknown) => boolean)(node);

    expect([check('isTag', element), check('isTag', text)]).toEqual([true, false]);
    expect([check('isCDATA', cdata), check('isCDATA', comment)]).toEqual([true, false]);
    expect([check('isText', text), check('isText', element)]).toEqual([true, false]);
    expect([check('isComment', comment), check('isComment', text)]).toEqual([true, false]);
    expect([check('isDocument', document), check('isDocument', element)]).toEqual([true, false]);
    expect([check('hasChildren', element), check('hasChildren', text)]).toEqual([true, false]);
  });

  it('C4234: selectors and traversal keep document order without duplicates', () => {
    const $ = cheerio.load(
      '<div id="outer"><a id="a1">one</a><div id="inner"><b id="b1">two</b><!--hidden--><a id="a2">three</a></div></div>' +
        '<div id="plain"><span><a id="a3">four</a></span></div>' +
        '<ul><li id="l1">x</li><li id="l2">y</li><li id="l3">z</li></ul>',
    );
    const ids = (selection: ReturnType<typeof $>): string[] =>
      selection.toArray().map((element) => $(element).attr('id') ?? '');

    expect(ids($('div:has(> a)'))).toEqual(['outer', 'inner']);
    expect(ids($('li + li'))).toEqual(['l2', 'l3']);
    expect(ids($('a:first-child'))).toEqual(['a1', 'a3']);
    expect(ids($('b, a'))).toEqual(['a1', 'b1', 'a2', 'a3']);
    expect(ids($('#inner, #outer').find('a'))).toEqual(['a1', 'a2']);
    expect($('#outer').text()).toBe('onetwothree');
  });

  it('C4235: parse5 8 escapes "<" and ">" inside serialized attributes', () => {
    const $ = cheerio.load('<div id="w"><span data-x="a<b>c">x</span></div>');

    expect($('#w').html()).toBe('<span data-x="a&lt;b&gt;c">x</span>');
  });

  it('C4236: the lock links every domutils to vendor and keeps domutils-fixed 4.1.2 as a production package', () => {
    interface LockEntry {
      version?: string;
      resolved?: string;
      link?: boolean;
      dev?: boolean;
    }
    const { packages } = readJson<{ packages: Record<string, LockEntry> }>(join(root, 'package-lock.json'));
    const entriesNamed = (name: string): LockEntry[] =>
      Object.entries(packages)
        .filter(([path]) => path.endsWith(`node_modules/${name}`))
        .map(([, entry]) => entry);

    const domutils = entriesNamed('domutils');
    expect(domutils.length).toBeGreaterThan(0);
    for (const entry of domutils) {
      expect(entry).toMatchObject({ link: true, resolved: 'vendor/domutils-compat' });
    }

    const fixed = entriesNamed('domutils-fixed');
    expect(fixed.length).toBeGreaterThan(0);
    for (const entry of fixed) {
      const [major, minor, patch] = (entry.version ?? '').split('.').map(Number);
      expect(major * 1_000_000 + minor * 1_000 + patch).toBeGreaterThanOrEqual(4_001_002);
      expect(entry.resolved).toMatch(/^https:\/\/registry\.npmjs\.org\//);
      expect(entry.dev).toBeUndefined();
    }
  });

  it('C4237: package.json declares the vendored domutils only for development and publishes no vendor file', () => {
    const manifest = readJson<{
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
      overrides: Record<string, unknown>;
      files: string[];
    }>(join(root, 'package.json'));

    expect(manifest.dependencies).not.toHaveProperty('domutils');
    expect(manifest.devDependencies.domutils).toBe('file:vendor/domutils-compat');
    expect(manifest.overrides.domutils).toBe('$domutils');
    expect(manifest.files.length).toBeGreaterThan(0);
    expect(manifest.files.filter((entry) => /^(\.\/)?(vendor|\*)/.test(entry))).toEqual([]);
  });
});
