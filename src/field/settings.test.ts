import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  disableField, fieldEnabled, getFieldSettings, setFieldApiKey, setFieldConsent,
} from './settings';

let store: Record<string, unknown>;

beforeEach(() => {
  store = {};
  globalThis.chrome = {
    storage: {
      local: {
        get: vi.fn(async (keys: string | string[]) => {
          const arr = Array.isArray(keys) ? keys : [keys];
          const out: Record<string, unknown> = {};
          for (const k of arr) out[k] = store[k];
          return out;
        }),
        set: vi.fn(async (items: Record<string, unknown>) => {
          Object.assign(store, items);
        }),
        remove: vi.fn(async (keys: string | string[]) => {
          for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k];
        }),
      },
    },
  } as unknown as typeof chrome;
});

describe('field settings', () => {
  it('is off with nothing stored', async () => {
    const settings = await getFieldSettings();
    expect(settings).toEqual({ consented: false, apiKey: null });
    expect(fieldEnabled(settings)).toBe(false);
  });

  it('requires both consent and a key', async () => {
    await setFieldConsent(true);
    expect(fieldEnabled(await getFieldSettings())).toBe(false);

    await setFieldApiKey('abc123');
    expect(fieldEnabled(await getFieldSettings())).toBe(true);
  });

  it('does not enable itself from a key alone', async () => {
    // A key could be left behind by an earlier session; it is not consent.
    await setFieldApiKey('abc123');
    expect(fieldEnabled(await getFieldSettings())).toBe(false);
  });

  it('treats a whitespace-only key as no key', async () => {
    await setFieldConsent(true);
    await setFieldApiKey('   ');
    const settings = await getFieldSettings();
    expect(settings.apiKey).toBeNull();
    expect(fieldEnabled(settings)).toBe(false);
  });

  it('trims a pasted key', async () => {
    await setFieldApiKey('  abc123\n');
    expect((await getFieldSettings()).apiKey).toBe('abc123');
  });

  it('only accepts literal true as consent', async () => {
    // Guards against a truthy value from a corrupted or migrated store reading
    // as agreement.
    store['perflens:field:consent'] = 'yes';
    expect((await getFieldSettings()).consented).toBe(false);
  });

  it('forgets the key when disabled, not just the consent', async () => {
    await setFieldConsent(true);
    await setFieldApiKey('abc123');
    await disableField();

    const settings = await getFieldSettings();
    expect(settings).toEqual({ consented: false, apiKey: null });
    expect(store['perflens:field:key']).toBeUndefined();
  });

  it('fails closed when storage throws', async () => {
    // A read error must never be interpreted as consent.
    (chrome.storage.local.get as unknown as { mockImplementation: (f: unknown) => void })
      .mockImplementation(async () => {
        throw new Error('storage unavailable');
      });
    const settings = await getFieldSettings();
    expect(fieldEnabled(settings)).toBe(false);
  });
});
