/**
 * Element description helpers for the LCP element (PRD F1 highlight-on-hover).
 * Kept tiny and dependency-free — this runs inside the always-on collector.
 */

/**
 * A best-effort, reasonably stable CSS selector for a node. Prefers an id,
 * then a nth-child path bounded to 6 levels. Never throws.
 */
export function selectorFor(el: Element): string {
  try {
    if (el.id) return `#${cssEscape(el.id)}`;
    const parts: string[] = [];
    let node: Element | null = el;
    let depth = 0;
    while (node && node.nodeType === 1 && depth < 6 && node !== document.documentElement) {
      const tag = node.tagName.toLowerCase();
      const parent: Element | null = node.parentElement;
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const siblings = Array.from(parent.children).filter((c) => c.tagName === node!.tagName);
      const index = siblings.indexOf(node) + 1;
      parts.unshift(siblings.length > 1 ? `${tag}:nth-of-type(${index})` : tag);
      if (parent.id) {
        parts.unshift(`#${cssEscape(parent.id)}`);
        break;
      }
      node = parent;
      depth += 1;
    }
    return parts.join(' > ');
  } catch {
    return '';
  }
}

/** Short human label: `<img> hero-banner.png` or `<h1> "Welcome to Acme"`. */
export function describeElement(el: Element): string {
  const tag = `<${el.tagName.toLowerCase()}>`;
  const src = (el as HTMLImageElement).currentSrc || el.getAttribute('src') || '';
  if (src) {
    const file = src.split('?')[0]?.split('/').filter(Boolean).pop() ?? src;
    return `${tag} ${file}`;
  }
  const text = (el.textContent ?? '').trim().replace(/\s+/g, ' ');
  return text ? `${tag} "${truncate(text, 40)}"` : tag;
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
}

/** Minimal CSS.escape fallback — ids with odd characters are rare but real. */
function cssEscape(value: string): string {
  const esc = (globalThis as { CSS?: { escape?: (s: string) => string } }).CSS?.escape;
  return esc ? esc(value) : value.replace(/[^\w-]/g, (c) => `\\${c}`);
}
