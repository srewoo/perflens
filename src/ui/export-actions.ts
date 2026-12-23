import type { CollectorSnapshot } from '../shared/snapshot';
import type { PerfRun } from '../shared/types';
import type { TeamBundle } from '../team/bundle';
import { toTrace } from '../export/trace';
import { toJSON, toCSV, toMarkdown } from '../export/serialize';
import { getRuns } from '../history/store';
import { redactDeep } from '../team/redact';
import { copyText, downloadText, timestampSlug } from './io';

/**
 * Export and clipboard actions (PRD F10), plus the toast that reports them.
 *
 * Separated from the surface controller because none of it touches the reading:
 * it takes a run, blanks credentials in its URLs, serialises it, and hands the bytes to
 * the clipboard or a Blob download. The toast lives here too — every caller of it is one of these actions.
 */
export interface ExportActions {
  /** Markdown evidence brief → clipboard. */
  readonly markdown: (run: PerfRun) => Promise<void>;
  /** Full run → JSON file. */
  readonly json: (run: PerfRun) => void;
  /**
   * Stored history for this URL → CSV file, falling back to just the run on
   * screen when nothing has been stored yet (a dev build, a page still loading) —
   * an empty CSV would look like a broken export rather than an empty history.
   */
  readonly csv: (historyKey: string, fallback: PerfRun | null) => Promise<void>;
  /** Copy the text of the AI fix prompt textarea. */
  readonly copyPrompt: () => Promise<void>;
  /** Save it, for an agent that reads files. */
  readonly savePrompt: () => void;
  readonly trace: (run: PerfRun, snapshot: CollectorSnapshot) => void;
  readonly bundle: (bundle: TeamBundle) => void;
  /** Transient confirmation, appended to the surface root. */
  readonly toast: (ok: boolean, message?: string) => void;
}

/** How long a toast stays on screen. */
const TOAST_MS = 1400;

export function createExportActions(root: HTMLElement): ExportActions {
  function toast(ok: boolean, message?: string): void {
    const note = document.createElement('div');
    note.className = 'toast';
    note.setAttribute('role', 'status');
    note.textContent = message ?? (ok ? 'Copied ✓' : 'Copy failed');
    root.appendChild(note);
    setTimeout(() => note.remove(), TOAST_MS);
  }

  const promptText = (): string | null =>
    root.querySelector<HTMLTextAreaElement>('#ai-text')?.value ?? null;
  const save = (kind: string, extension: string, mime: string, text: string): void =>
    downloadText(`perflens-${kind}-${timestampSlug(Date.now())}.${extension}`, mime, text);

  return {
    toast,

    markdown: async (run) => {
      toast(await copyText(toMarkdown(redactDeep(run))));
    },

    json: (run) => {
      downloadText(
        `perflens-${timestampSlug(run.timestamp)}.json`,
        'application/json',
        toJSON(redactDeep(run)),
      );
    },

    csv: async (historyKey, fallback) => {
      const runs = await getRuns(historyKey);
      const rows = runs.length > 0 ? runs : fallback ? [fallback] : [];
      downloadText(`perflens-${timestampSlug(Date.now())}.csv`, 'text/csv', toCSV(redactDeep(rows)));
    },

    copyPrompt: async () => {
      const text = promptText();
      if (text !== null) toast(await copyText(text));
    },

    savePrompt: () => {
      const text = promptText();
      if (text !== null) save('prompt', 'md', 'text/markdown', text);
    },

    trace: (run, snapshot) => save('trace', 'json', 'application/json', toTrace(redactDeep(run), redactDeep(snapshot))),

    bundle: (bundle) => save('team', 'json', 'application/json', JSON.stringify(bundle)),
  };
}
