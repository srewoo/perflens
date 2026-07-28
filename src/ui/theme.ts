/**
 * Theme preference (PRD R-U3): light, dark, or follow the OS / DevTools theme.
 * The stored mode is stamped as `data-theme` on <html> (which the token CSS
 * treats as the winning signal in both directions); `system` removes the
 * attribute so `prefers-color-scheme` takes over again.
 */
const KEY = 'perflens:theme';
export type ThemeMode = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

export const THEME_MODES: readonly ThemeMode[] = ['system', 'light', 'dark'];

/** Apply any stored preference. Call before first render to avoid a flash. */
export async function initTheme(): Promise<void> {
  apply(await getThemeMode());
}

export async function getThemeMode(): Promise<ThemeMode> {
  try {
    const got = await chrome.storage.local.get(KEY);
    const mode = got[KEY] as ThemeMode | undefined;
    return mode && THEME_MODES.includes(mode) ? mode : 'system';
  } catch {
    return 'system'; // storage unavailable — fall back to prefers-color-scheme
  }
}

/** The theme currently in effect (explicit override, else the OS preference). */
export function effectiveTheme(): ResolvedTheme {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'light' || attr === 'dark') return attr;
  return systemTheme();
}

export function systemTheme(): ResolvedTheme {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

/** Set an explicit mode (used by the settings screen). */
export async function setThemeMode(mode: ThemeMode): Promise<void> {
  apply(mode);
  try {
    await chrome.storage.local.set({ [KEY]: mode });
  } catch {
    /* ignore */
  }
}

/**
 * Cycle system → light → dark → system, so a user who pinned a theme can always
 * get back to following the OS from the header button alone.
 */
export async function toggleTheme(): Promise<ThemeMode> {
  const current = await getThemeMode();
  const next = THEME_MODES[(THEME_MODES.indexOf(current) + 1) % THEME_MODES.length] as ThemeMode;
  await setThemeMode(next);
  return next;
}

function apply(mode: ThemeMode): void {
  if (mode === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', mode);
}
