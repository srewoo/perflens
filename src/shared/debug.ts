/**
 * Opt-in diagnostics for the paths that deliberately swallow errors.
 *
 * PerfLens degrades silently on purpose: it probes arbitrary pages, so a
 * cross-origin stylesheet that cannot be read, an opaque blob URL, a
 * PerformanceObserver entry type this Chrome does not support, and a collector on
 * a tab that has already navigated are all *expected*, and surfacing them as
 * errors would bury the reading in noise the user cannot act on.
 *
 * The cost of that is real, though: with nothing recorded anywhere, a genuine
 * failure is indistinguishable from ordinary degradation. So the interesting
 * catch blocks report through here, and this stays quiet unless the developer
 * turns it on:
 *
 *     chrome.storage.local.set({ 'perflens:debug': true })
 *
 * Off, it costs one boolean test. It is never on for a user, and nothing it prints
 * leaves the machine.
 */
const DEBUG_KEY = 'perflens:debug';

let enabled = false;

/**
 * Read the flag once per context. Fire-and-forget: until it resolves, `note` is a
 * no-op, which is the same behaviour as the flag being off.
 */
function loadFlag(): void {
  try {
    void chrome.storage.local.get(DEBUG_KEY).then((got: Record<string, unknown>) => {
      enabled = got[DEBUG_KEY] === true;
    });
  } catch {
    // No storage in this context (a bare test harness) — stay quiet.
  }
}
loadFlag();

/**
 * Record that a tolerated failure happened, and where.
 *
 * `context` should name the decision, not the error — "layout-shift observer
 * unsupported" tells you what degraded; "TypeError" does not.
 */
export function debugNote(context: string, detail?: unknown): void {
  if (!enabled) return;
  // eslint-disable-next-line no-console -- the entire purpose of this module
  console.warn(`[PerfLens] ${context}`, detail ?? '');
}

/** Turn diagnostics on or off for this browser profile. */
export async function setDebugEnabled(value: boolean): Promise<void> {
  enabled = value;
  await chrome.storage.local.set({ [DEBUG_KEY]: value });
}
