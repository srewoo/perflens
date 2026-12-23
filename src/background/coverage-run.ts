import { startCoverage } from '../coverage/collect';
import type { CoverageSummary } from '../coverage/compute';
import { withDebugger } from './debugger-client';
import { nextLoad } from './tab-load';
import { classifyAttachError, type AttachFailure } from './throttle';

/** Code that runs shortly after `load` still counts as used. */
const SETTLE_MS = 2500;

export interface CoverageOutcome {
  readonly summary: CoverageSummary | null;
  readonly reason?: AttachFailure;
}

/** Reload the tab while recording which code runs. Needs the `debugger` permission. */
export async function measureCoverage(tabId: number): Promise<CoverageOutcome> {
  if (!chrome.debugger) return { summary: null, reason: 'no-permission' };
  try {
    const summary = await withDebugger(tabId, async (client) => {
      const session = await startCoverage(client);
      const loaded = nextLoad(tabId);
      await chrome.tabs.reload(tabId);
      await loaded;
      await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
      return session.finish();
    });
    return { summary };
  } catch (error) {
    return { summary: null, reason: classifyAttachError(error) };
  }
}
