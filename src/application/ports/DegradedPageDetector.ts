/**
 * Port: detects whether a product page HTML shows signs of session degradation
 * (200 OK but missing critical product data).
 */
export interface DegradedPageDetector {
  /**
   * @param html - The raw HTML string of the product page
   * @returns true if the page looks degraded, false otherwise
   */
  isDegraded(html: string): boolean;
}
