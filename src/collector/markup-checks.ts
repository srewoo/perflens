/** Page-audit checks on the document's markup. Each one is stateless. */

/**
 * `target="_blank"` without `rel="noopener"` lets the opened page reach back
 * through `window.opener`. Modern Chrome implies noopener for `_blank`, but the
 * markup is still a real portability and security defect, and the check costs
 * one selector.
 */
export function unsafeBlankLinks(): number {
  const links = document.querySelectorAll<HTMLAnchorElement>('a[target="_blank"][href]');
  let unsafe = 0;
  for (const link of links) {
    const rel = (link.getAttribute('rel') ?? '').toLowerCase();
    if (!rel.includes('noopener') && !rel.includes('noreferrer')) unsafe += 1;
  }
  return unsafe;
}

/**
 * Deepest element nesting under `root`. Iterative, not recursive: a pathological
 * DOM is exactly the case this check exists to find, and recursing it would blow
 * the stack in the collector — inside an always-on content script on every page.
 */
export function maxDepth(root: Element | null): number {
  if (!root) return 0;
  let depth = 0;
  let level: Element[] = [root];
  while (level.length > 0 && depth < 1000) {
    depth += 1;
    const next: Element[] = [];
    for (const el of level) {
      // Pushed one at a time, not spread: `next.push(...el.children)` passes every
      // child as a separate argument, and a node with tens of thousands of
      // children exceeds the engine's argument limit and throws RangeError — in
      // the function whose whole purpose is to survive a pathological DOM.
      for (const child of el.children) next.push(child);
    }
    level = next;
  }
  return depth;
}

/** Duplicate `id` attributes — they break aria references and `getElementById`. */
export function countDuplicateIds(): number {
  const seen = new Set<string>();
  let duplicates = 0;
  for (const el of document.querySelectorAll('[id]')) {
    const id = el.id;
    if (!id) continue;
    if (seen.has(id)) duplicates += 1;
    else seen.add(id);
  }
  return duplicates;
}

/**
 * A `lang` value that is present but not a plausible BCP-47 tag. Deliberately
 * permissive — this catches `lang="english"` and `lang=""`, not exotic-but-valid
 * subtags, because a false failure on a correct tag is worse than a missed one.
 */
export function invalidLangTag(lang: string | null): boolean {
  if (lang === null) return false; // absence is the `lang` check's business
  return !/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/i.test(lang.trim());
}

/** Anything other than utf-8 invites mojibake and an extra parser restart. */
export function nonUtf8(characterSet: string): boolean {
  const set = characterSet.trim().toLowerCase();
  return set !== '' && set !== 'utf-8' && set !== 'utf8';
}

/**
 * JSON-LD blocks that do not parse, or carry no `@type`. Search engines silently
 * ignore both, so a broken block looks like working structured data until it is
 * parsed — which is exactly what this does.
 */
export function countInvalidJsonLd(): number {
  let invalid = 0;
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    const text = script.textContent ?? '';
    if (text.trim() === '') {
      invalid += 1;
      continue;
    }
    try {
      const parsed = JSON.parse(text) as unknown;
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const typed = items.some(
        (item) => typeof item === 'object' && item !== null && '@type' in item,
      );
      if (!typed) invalid += 1;
    } catch {
      invalid += 1;
    }
  }
  return invalid;
}
