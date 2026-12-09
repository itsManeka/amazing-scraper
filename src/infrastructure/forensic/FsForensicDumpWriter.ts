import fs from 'fs';
import path from 'path';
import { ForensicDumpContext, ForensicDumpWriter } from '../../application/ports/ForensicDumpWriter';
import { Logger } from '../../application/ports/Logger';

/**
 * Filesystem adapter of {@link ForensicDumpWriter}.
 * Opt-in via the `FORENSIC_DEGRADE_CAPTURE_DIR` env var, read on every call.
 */
export class FsForensicDumpWriter implements ForensicDumpWriter {
  constructor(private readonly logger: Logger) {}

  write({ asin, url, html, page, isDegraded }: ForensicDumpContext): void {
    const forensicDir = process.env.FORENSIC_DEGRADE_CAPTURE_DIR;

    // DIAGNOSTIC: always log when env is set, to verify env reaches the process
    if (forensicDir) {
      try {
        this.logger.warn('forensic debug', {
          asin,
          dirSet: forensicDir,
          title: page.title,
          titleLen: page.title.length,
          price: page.price,
          willCapture: page.title === '' && page.price === null,
        });
      } catch {
        // the port never throws: a failing logger must not break the fetch
      }
    }

    // Broadened capture condition: price === null is sufficient (title may have whitespace)
    if (!forensicDir || page.price !== null) {
      return;
    }

    try {
      fs.mkdirSync(forensicDir, { recursive: true });

      const timestamp = new Date().toISOString().replace(/:/g, '-').slice(0, -5);
      // Only the file name uses the sanitized asin (path traversal guard); metadata and logs keep the raw one
      const safeAsin = asin.replace(/[^A-Za-z0-9_-]/g, '_');
      const baseFilename = `degrade-${safeAsin}-${timestamp}`;

      // Save raw HTML
      const htmlPath = path.join(forensicDir, `${baseFilename}.html`);
      fs.writeFileSync(htmlPath, html, 'utf8');

      // Save metadata JSON
      const htmlSample = html.slice(0, 500);
      const htmlMid = html.length > 1000 ? html.slice(html.length / 2 - 250, html.length / 2 + 250) : '';
      const htmlEnd = html.slice(-500);

      const metadata = {
        asin,
        url,
        timestamp: new Date().toISOString(),
        responseLength: html.length,
        isDegradedResult: isDegraded(),
        htmlStartSample: htmlSample,
        htmlMidSample: htmlMid,
        htmlEndSample: htmlEnd,
      };

      const jsonPath = path.join(forensicDir, `${baseFilename}.json`);
      fs.writeFileSync(jsonPath, JSON.stringify(metadata, null, 2), 'utf8');

      this.logger.warn('Forensic degrade capture saved', { asin, htmlPath, jsonPath });
    } catch (err) {
      try {
        this.logger.warn('Forensic capture failed', {
          asin,
          error: String(err),
        });
      } catch {
        // the port never throws: a failing logger must not break the fetch
      }
    }
  }
}
