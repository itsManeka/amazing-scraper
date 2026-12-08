import fs from 'fs';
import os from 'os';
import path from 'path';
import { Logger } from '../../src/application/ports/Logger';
import { ForensicDumpContext } from '../../src/application/ports/ForensicDumpWriter';
import { FsForensicDumpWriter } from '../../src/infrastructure/forensic/FsForensicDumpWriter';
import { ProductPage } from '../../src/domain/entities';

const PRODUCT_PAGE: ProductPage = {
  asin: 'B0TEST',
  title: 'Produto Teste',
  price: 'R$ 99,90',
  originalPrice: 'R$ 149,90',
  prime: true,
  rating: 4.5,
  reviewCount: 1234,
  hasCoupon: false,
  couponInfo: null,
  couponInfos: [],
  url: 'https://www.amazon.com.br/dp/B0TEST',
  offerId: undefined,
  inStock: true,
  imageUrl: 'https://m.media-amazon.com/images/I/71example.jpg',
  isPreOrder: false,
  format: 'Capa dura',
  publisher: 'Editora Exemplo',
  contributors: ['Autor Exemplo (Autor)'],
  productGroup: 'Book',
};

const EMPTY_PAGE: ProductPage = { ...PRODUCT_PAGE, title: '', price: null };

function createLogger(): jest.Mocked<Logger> {
  return { info: jest.fn(), warn: jest.fn(), error: jest.fn() };
}

function context(overrides: Partial<ForensicDumpContext> = {}): ForensicDumpContext {
  return {
    asin: 'B0DEGRADE',
    url: 'https://www.amazon.com.br/dp/B0DEGRADE',
    html: '<html><body>degraded page</body></html>',
    page: EMPTY_PAGE,
    isDegraded: true,
    ...overrides,
  };
}

describe('FsForensicDumpWriter', () => {
  let tmpDir: string;

  beforeEach(() => {
    delete process.env.FORENSIC_DEGRADE_CAPTURE_DIR;
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'forensic-writer-'));
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete process.env.FORENSIC_DEGRADE_CAPTURE_DIR;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('env absent does not touch fs and does not log', () => {
    const logger = createLogger();
    const writeSpy = jest.spyOn(fs, 'writeFileSync').mockImplementation();
    const mkdirSpy = jest.spyOn(fs, 'mkdirSync').mockImplementation();

    new FsForensicDumpWriter(logger).write(context());

    expect(writeSpy).not.toHaveBeenCalled();
    expect(mkdirSpy).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('reads the env on every call, not at construction', () => {
    const logger = createLogger();
    const writer = new FsForensicDumpWriter(logger);

    process.env.FORENSIC_DEGRADE_CAPTURE_DIR = tmpDir;
    writer.write(context());
    expect(fs.readdirSync(tmpDir)).toHaveLength(2);

    delete process.env.FORENSIC_DEGRADE_CAPTURE_DIR;
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.mkdirSync(tmpDir);
    writer.write(context());
    expect(fs.readdirSync(tmpDir)).toHaveLength(0);
  });

  it('page with price not null returns early and writes nothing even with env set', () => {
    process.env.FORENSIC_DEGRADE_CAPTURE_DIR = tmpDir;
    const logger = createLogger();

    new FsForensicDumpWriter(logger).write(context({ page: PRODUCT_PAGE }));

    expect(fs.readdirSync(tmpDir)).toHaveLength(0);
    expect(logger.warn).not.toHaveBeenCalledWith('Forensic degrade capture saved', expect.anything());
  });

  it('env set and price null writes html and json with the same names and fields, and logs', () => {
    process.env.FORENSIC_DEGRADE_CAPTURE_DIR = tmpDir;
    const logger = createLogger();
    const ctx = context();

    new FsForensicDumpWriter(logger).write(ctx);

    const files = fs.readdirSync(tmpDir);
    const htmlFiles = files.filter((f) => f.endsWith('.html'));
    const jsonFiles = files.filter((f) => f.endsWith('.json'));
    expect(htmlFiles).toHaveLength(1);
    expect(jsonFiles).toHaveLength(1);
    expect(htmlFiles[0]).toMatch(/^degrade-B0DEGRADE-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.html$/);
    expect(path.basename(jsonFiles[0], '.json')).toBe(path.basename(htmlFiles[0], '.html'));
    expect(fs.readFileSync(path.join(tmpDir, htmlFiles[0]), 'utf8')).toBe(ctx.html);

    const metadata = JSON.parse(fs.readFileSync(path.join(tmpDir, jsonFiles[0]), 'utf8')) as Record<string, unknown>;
    expect(metadata.asin).toBe('B0DEGRADE');
    expect(metadata.url).toBe('https://www.amazon.com.br/dp/B0DEGRADE');
    expect(metadata.isDegradedResult).toBe(true);
    expect(metadata.responseLength).toBe(ctx.html.length);
    expect(metadata.htmlStartSample).toBe(ctx.html);
    expect(metadata.htmlMidSample).toBe('');
    expect(metadata.htmlEndSample).toBe(ctx.html);
    expect(typeof metadata.timestamp).toBe('string');

    expect(logger.warn).toHaveBeenCalledWith(
      'forensic debug',
      expect.objectContaining({ asin: 'B0DEGRADE', dirSet: tmpDir, price: null, willCapture: true }),
    );
    expect(logger.warn).toHaveBeenCalledWith(
      'Forensic degrade capture saved',
      expect.objectContaining({ asin: 'B0DEGRADE' }),
    );
  });

  it('passes isDegraded false through to the json and samples a long html mid section', () => {
    process.env.FORENSIC_DEGRADE_CAPTURE_DIR = tmpDir;
    const html = 'x'.repeat(2000);

    new FsForensicDumpWriter(createLogger()).write(context({ html, isDegraded: false }));

    const jsonFile = fs.readdirSync(tmpDir).find((f) => f.endsWith('.json')) as string;
    const metadata = JSON.parse(fs.readFileSync(path.join(tmpDir, jsonFile), 'utf8')) as Record<string, unknown>;
    expect(metadata.isDegradedResult).toBe(false);
    expect(metadata.htmlStartSample).toHaveLength(500);
    expect(metadata.htmlMidSample).toHaveLength(500);
    expect(metadata.htmlEndSample).toHaveLength(500);
  });

  it('writeFileSync throwing does not propagate and logs Forensic capture failed', () => {
    process.env.FORENSIC_DEGRADE_CAPTURE_DIR = tmpDir;
    const logger = createLogger();
    jest.spyOn(fs, 'writeFileSync').mockImplementation(() => {
      throw new Error('Simulated write error');
    });

    expect(() => new FsForensicDumpWriter(logger).write(context({ asin: 'B0ERROR' }))).not.toThrow();

    expect(logger.warn).toHaveBeenCalledWith(
      'Forensic capture failed',
      expect.objectContaining({ asin: 'B0ERROR', error: expect.stringContaining('Simulated write error') }),
    );
  });

  it('mkdirSync throwing does not propagate and logs Forensic capture failed', () => {
    process.env.FORENSIC_DEGRADE_CAPTURE_DIR = tmpDir;
    const logger = createLogger();
    jest.spyOn(fs, 'mkdirSync').mockImplementation(() => {
      throw new Error('Simulated mkdir error');
    });

    expect(() => new FsForensicDumpWriter(logger).write(context())).not.toThrow();

    expect(logger.warn).toHaveBeenCalledWith(
      'Forensic capture failed',
      expect.objectContaining({ error: expect.stringContaining('Simulated mkdir error') }),
    );
  });
});
