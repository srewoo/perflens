import { getFieldSettings } from '../../field/settings';
import type { FieldScope, FormFactor } from '../../field/crux';
import { storageUsage, urlCount } from '../../history/store';
import { setWatch, watchEnabled } from '../../watch/settings';
import { fieldConsent, settingsView } from '../overlays';
import { getThemeMode, setThemeMode, toggleTheme, type ThemeMode } from '../theme';
import type { ActionMap, Surface } from './types';
import { hostOf } from './view';

const KEY_REQUIRED_NOTE =
  '<p class="ov-warn" role="alert">A CrUX API key is required — nothing was sent and nothing was saved.</p>';

/** Theme, field data, help pages and the pop-out window. */
export function settingsActions(s: Surface): ActionMap {
  async function open(): Promise<void> {
    const [mode, usage, count, field, watch] = await Promise.all([
      getThemeMode(), storageUsage(), urlCount(), getFieldSettings(), watchEnabled(),
    ]);
    s.show('settings', settingsView(mode, usage.bytes, count, field, {
      status: s.state.access, host: hostOf(s.state), watch,
    }));
  }

  return {
    settings: open,
    theme: async () => {
      await toggleTheme();
      if (s.state.overlay === 'settings') await open();
    },
    'theme-mode': async (el) => {
      await setThemeMode((el.dataset.mode as ThemeMode) ?? 'system');
      await open();
    },
    'watch-toggle': async () => {
      await setWatch(!(await watchEnabled()));
      await open();
    },
    'field-enable': () => s.show('field-consent', fieldConsent(s.state.origin)),
    // The key is read from the dialog itself, so consent and credential are one action.
    'field-consent-accept': async () => {
      const input = s.opts.root.querySelector<HTMLInputElement>('#crux-key');
      if (await s.field.acceptConsent(input?.value ?? '')) return s.back();
      s.show('field-consent', fieldConsent(s.state.origin) + KEY_REQUIRED_NOTE);
    },
    'field-disable': async () => { await s.field.disable(); await open(); },
    'field-scope': (el) => s.field.switchTo({ scope: (el.dataset.scope as FieldScope) ?? 'origin' }),
    'field-form-factor': (el) =>
      s.field.switchTo({ formFactor: (el.dataset.formFactor as FormFactor) ?? 'combined' }),
    // tabs.create, so these pages need not be web-accessible to every site.
    how: () => openPage('how-scoring.html'),
    privacy: () => openPage('privacy.html'),
    popout: () => popOut(s),
  };
}

async function openPage(file: string): Promise<void> {
  await chrome.tabs.create({ url: chrome.runtime.getURL(file) });
}

/** Opens the full report on the same tab, in its own window. */
async function popOut(s: Surface): Promise<void> {
  const target = chrome.runtime.getURL(
    `src/report/index.html?tabId=${s.state.tabId}&url=${encodeURIComponent(s.state.url)}`,
  );
  try {
    await chrome.windows.create({ url: target, type: 'popup', focused: true, width: 1040, height: 860 });
    window.close();
  } catch {
    await chrome.tabs.create({ url: target });
  }
}
