/**
 * Replaces the surface's HTML while keeping what the user owns.
 *
 * The surface re-renders every second to keep values live. A bare `innerHTML =` would
 * collapse sections the user opened, jump the scroll position and take the caret out
 * of a field mid-word. Unchanged HTML is not written at all; otherwise that state is
 * put back.
 */
export function createPainter(root: HTMLElement): (html: string) => void {
  const open = new Map<string, boolean>();
  let last = '';

  return (html) => {
    if (html === last) return;
    const scroller = document.scrollingElement;
    const scrollTop = scroller?.scrollTop ?? 0;
    for (const el of keyedDetails(root)) open.set(el.dataset.key ?? '', el.open);
    const restoreFocus = rememberFocus(root);

    root.innerHTML = html;
    last = html;

    for (const el of keyedDetails(root)) {
      const remembered = open.get(el.dataset.key ?? '');
      if (remembered !== undefined) el.open = remembered;
    }
    restoreFocus();
    if (scroller && scrollTop > 0) scroller.scrollTop = scrollTop;
  };
}

function keyedDetails(root: HTMLElement): NodeListOf<HTMLDetailsElement> {
  return root.querySelectorAll<HTMLDetailsElement>('details[data-key]');
}

/** Finds the focused control again after a repaint, by id or by its action. */
function rememberFocus(root: HTMLElement): () => void {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !root.contains(active)) return () => undefined;
  const selector = active.id ? `#${CSS.escape(active.id)}` : actionSelector(active);
  if (!selector) return () => undefined;
  const typed = active instanceof HTMLInputElement ? active : null;
  const caret = typed?.type === 'search' || typed?.type === 'text' ? typed.selectionStart : null;
  return () => {
    const next = root.querySelector<HTMLElement>(selector);
    next?.focus({ preventScroll: true });
    if (caret !== null && next instanceof HTMLInputElement) next.setSelectionRange(caret, caret);
  };
}

function actionSelector(el: HTMLElement): string | null {
  const attributes = Object.entries(el.dataset)
    .map(([k, v]) => `[data-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}="${CSS.escape(v ?? '')}"]`);
  return el.dataset.action ? attributes.join('') : null;
}
