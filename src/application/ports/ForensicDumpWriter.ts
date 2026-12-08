import { ProductPage } from '../../domain/entities';

/**
 * Context handed to a {@link ForensicDumpWriter} when a product page was parsed.
 * `isDegraded` is a thunk supplied by the caller, so adapters do not depend on the degrade detector.
 * The adapter must evaluate it only when it is actually going to capture, because it can be costly
 * (full HTML parse) and runs on every product fetch otherwise.
 */
export interface ForensicDumpContext {
  asin: string;
  url: string;
  html: string;
  page: ProductPage;
  isDegraded: () => boolean;
}

/**
 * Port for the opt-in forensic capture of degraded product pages.
 * Implementations decide whether to capture and must never throw or reject.
 */
export interface ForensicDumpWriter {
  write(context: ForensicDumpContext): void;
}
