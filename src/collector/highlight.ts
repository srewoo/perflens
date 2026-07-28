/**
 * In-page highlighting for the LCP element (PRD F1) and accessibility violation
 * targets (PRD F5). Runs in the content script's isolated world: it appends
 * absolutely-positioned overlay boxes to <body> and removes them again, so it
 * never touches the page's own nodes, styles, or layout.
 */
const HOST_ID = 'perflens-highlight-host';
const MAX_BOXES = 40;

export function highlight(selectors: readonly string[], label: string): void {
  clearHighlight();
  const nodes = resolve(selectors);
  if (nodes.length === 0) return;

  const host = document.createElement('div');
  host.id = HOST_ID;
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:absolute;inset:0;pointer-events:none;z-index:2147483646;';

  let first: DOMRect | null = null;
  for (const node of nodes.slice(0, MAX_BOXES)) {
    const r = node.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    if (!first) first = r;
    host.appendChild(box(r, label && nodes.length === 1 ? label : ''));
  }
  document.body?.appendChild(host);
  if (first && (first.top < 0 || first.top > window.innerHeight)) {
    window.scrollBy({ top: first.top - window.innerHeight / 3, behavior: 'smooth' });
  }
}

export function clearHighlight(): void {
  document.getElementById(HOST_ID)?.remove();
}

function resolve(selectors: readonly string[]): Element[] {
  const out: Element[] = [];
  for (const sel of selectors) {
    if (!sel) continue;
    try {
      out.push(...Array.from(document.querySelectorAll(sel)));
    } catch {
      /* selector from axe/collector didn't survive a DOM change — skip it */
    }
  }
  return out;
}

function box(r: DOMRect, label: string): HTMLElement {
  const el = document.createElement('div');
  el.style.cssText = [
    'position:absolute',
    `top:${r.top + window.scrollY}px`,
    `left:${r.left + window.scrollX}px`,
    `width:${r.width}px`,
    `height:${r.height}px`,
    'border:2px solid #E3A54A',
    'background:rgba(227,165,74,.14)',
    'border-radius:3px',
    'box-sizing:border-box',
    'pointer-events:none',
  ].join(';');
  if (label) {
    const tag = document.createElement('div');
    tag.textContent = label;
    tag.style.cssText = [
      'position:absolute',
      'top:-20px',
      'left:0',
      'max-width:320px',
      'overflow:hidden',
      'white-space:nowrap',
      'text-overflow:ellipsis',
      'font:11px/16px ui-monospace,Menlo,monospace',
      'padding:1px 5px',
      'border-radius:3px',
      'background:#E3A54A',
      'color:#1b1917',
    ].join(';');
    el.appendChild(tag);
  }
  return el;
}
