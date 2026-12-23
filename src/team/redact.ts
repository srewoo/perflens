/** Strips credentials from URLs before anything leaves the machine in a file. */

const SENSITIVE = /token|key|secret|auth|session|sig|passw|code|credential|email|jwt/i;

/**
 * Drop the fragment and any user info, and blank query values whose name suggests a
 * credential. The rest of the URL stays, since it identifies the page being compared.
 */
export function redactUrl(text: string): string {
  if (!/^https?:\/\//i.test(text)) return text;
  try {
    const url = new URL(text);
    url.hash = '';
    url.username = '';
    url.password = '';
    let changed = false;
    for (const name of [...url.searchParams.keys()]) {
      if (!SENSITIVE.test(name)) continue;
      url.searchParams.set(name, 'redacted');
      changed = true;
    }
    // Reading `href` normalises the URL, which would break its use as a history key.
    return changed || /[#@]/.test(text) ? url.href : text;
  } catch {
    return text;
  }
}

/** Clean every URL inside a longer text, such as an error message. */
export function redactText(text: string): string {
  if (/^https?:\/\/\S+$/i.test(text)) return redactUrl(text);
  return text.replace(/https?:\/\/[^\s)"'<>]+/gi, (url) => redactUrl(url));
}

/** Apply `redactText` to every string inside a plain-data value. */
export function redactDeep<T>(value: T): T {
  if (typeof value === 'string') return redactText(value) as T;
  if (Array.isArray(value)) return value.map((v: unknown) => redactDeep(v)) as T;
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, redactDeep(v as unknown)]),
    ) as T;
  }
  return value;
}
