import { debugNote } from '../shared/debug';

/**
 * Consent and credentials for the CrUX field lookup (PRD R-P1).
 *
 * This is the one feature that sends anything off the machine, so its state is
 * modelled explicitly rather than inferred. Both conditions must hold before a
 * request is made: the user consented, *and* they supplied their own API key.
 * There is no bundled key — shipping one would let the feature switch itself on
 * by accident, and a key in an extension bundle is a published secret anyway.
 */
const CONSENT_KEY = 'perflens:field:consent';
const API_KEY = 'perflens:field:key';

export interface FieldSettings {
  /** The user explicitly agreed to send origins to Google. Never defaulted true. */
  readonly consented: boolean;
  /** The user's own CrUX API key, or null. */
  readonly apiKey: string | null;
}

export const NO_FIELD_ACCESS: FieldSettings = { consented: false, apiKey: null };

export async function getFieldSettings(): Promise<FieldSettings> {
  try {
    // Typed as unknown, not left as chrome's `any`: this reads a credential, and
    // the shape checks below are the only thing standing between stored junk and
    // a request that thinks it has a key.
    const got: Record<string, unknown> = await chrome.storage.local.get([
      CONSENT_KEY, API_KEY,
    ]);
    const key = got[API_KEY];
    return {
      consented: got[CONSENT_KEY] === true,
      apiKey: typeof key === 'string' && key.trim() !== '' ? key.trim() : null,
    };
  } catch (error) {
    // Storage unavailable: fail closed. A read error must never be read as consent.
    debugNote('field settings unreadable — failing closed', error);
    return NO_FIELD_ACCESS;
  }
}

/** Settings that have passed `fieldEnabled` — the key is known to be present. */
export interface AuthorisedFieldSettings extends FieldSettings {
  readonly apiKey: string;
}

/**
 * True when a lookup is permitted. The only gate callers should consult.
 *
 * Written as a type predicate so passing the gate also narrows `apiKey` to a
 * string. Callers used to assert `settings.apiKey as string` right after checking
 * this, which is the same reasoning with none of the enforcement — and it would
 * have sent the literal string "null" as a credential if the gate ever changed.
 */
export function fieldEnabled(settings: FieldSettings): settings is AuthorisedFieldSettings {
  return settings.consented && settings.apiKey !== null;
}

export async function setFieldConsent(consented: boolean): Promise<void> {
  await chrome.storage.local.set({ [CONSENT_KEY]: consented });
}

export async function setFieldApiKey(apiKey: string): Promise<void> {
  const trimmed = apiKey.trim();
  if (trimmed === '') {
    await chrome.storage.local.remove(API_KEY);
    return;
  }
  await chrome.storage.local.set({ [API_KEY]: trimmed });
}

/**
 * Revoke everything in one action.
 *
 * Withdrawing consent also discards the key: leaving a credential behind after
 * the user has said "stop" is not what "off" means to anyone.
 */
export async function disableField(): Promise<void> {
  await chrome.storage.local.remove([CONSENT_KEY, API_KEY]);
}
