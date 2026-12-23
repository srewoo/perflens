import type { PageError } from '../shared/messages';
import { MAX_ERRORS } from './env-hints';

/**
 * Collects what went wrong on the page: uncaught errors, unhandled rejections and
 * subresources that failed to load.
 *
 * Listeners only. `console.error` is deliberately not wrapped, because replacing a
 * page's own functions is exactly the interference a measuring tool must avoid.
 */
export class PageErrors {
  private readonly list: PageError[] = [];
  /** Script failures seen, including any past the cap. */
  count = 0;

  constructor(target: Window) {
    target.addEventListener('error', (e) => this.onError(e), true);
    target.addEventListener('unhandledrejection', (e) => {
      this.count += 1;
      this.add('rejection', describe(e.reason), '', 0);
    });
  }

  entries(): readonly PageError[] {
    return this.list;
  }

  private onError(e: Event): void {
    if (e instanceof ErrorEvent) {
      this.count += 1;
      this.add('error', e.message, e.filename, e.lineno);
      return;
    }
    // A failed subresource fires a plain Event at the element; it reaches window only
    // in the capture phase.
    const el = e.target as (Element & { src?: string; href?: string }) | null;
    if (!el || typeof el.tagName !== 'string') return;
    this.add('resource', `<${el.tagName.toLowerCase()}> failed to load`, el.src || el.href || '', 0);
  }

  private add(kind: PageError['kind'], message: string, source: string, line: number): void {
    if (this.list.length >= MAX_ERRORS) return;
    this.list.push({
      kind, message, source, line: line || null, atMs: Math.round(performance.now()),
    });
  }
}

function describe(reason: unknown): string {
  if (reason instanceof Error) return `${reason.name}: ${reason.message}`;
  if (typeof reason === 'string') return reason;
  try {
    return JSON.stringify(reason) ?? String(reason);
  } catch {
    return 'unhandled rejection';
  }
}
