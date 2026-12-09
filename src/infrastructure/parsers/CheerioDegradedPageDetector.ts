import { DegradedPageDetector } from '../../application/ports/DegradedPageDetector';
import { isDegradedProductPage } from './isDegradedProductPage';

/**
 * Adapter that implements the DegradedPageDetector port by delegating to the
 * Cheerio-based isDegradedProductPage heuristic.
 */
export class CheerioDegradedPageDetector implements DegradedPageDetector {
  isDegraded(html: string): boolean {
    return isDegradedProductPage(html);
  }
}
