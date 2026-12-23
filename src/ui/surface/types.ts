import type { AccessStatus } from '../../access/grants';
import type { A11yResult } from '../../a11y/score';
import type { StoredBudgets } from '../../budgets/store';
import type { CoverageSummary } from '../../coverage/compute';
import type { FrameScan } from '../../frames/scan';
import type { HeaderFacts } from '../../scoring/categories';
import type { CollectorSnapshot, HeaderInfo } from '../../shared/messages';
import type { ThrottleProfile } from '../../shared/throttle';
import type { CategoryScore, PerfRun } from '../../shared/types';
import type { ExportActions } from '../export-actions';
import type { FieldController } from '../field-controller';
import type { HighlightController } from '../highlight-controller';
import type { WaterfallFilter } from '../panel/waterfall';
import type { PanelTab } from '../panel-view';

export interface SurfaceOptions {
  readonly root: HTMLElement;
  readonly showExport: boolean;
  readonly resolveTab: () => Promise<{ tabId: number; url: string; restricted: boolean } | null>;
  readonly getHeaders?: (tabId: number) => Promise<HeaderFacts | undefined>;
  /** Per-request response headers for the panel resource table. */
  readonly getHeaderMap?: () => Record<string, HeaderInfo>;
  /** 'panel' renders the tabbed depth surface; 'popup' the compact verdict. */
  readonly layout?: 'popup' | 'panel';
  /** Offer the full report window. True for the popup only. */
  readonly showPopout?: boolean;
  /** Tells the surface that its tab moved to a new page. */
  readonly onNavigated?: (listener: () => void) => void;
}

/** What the tab's last Cold Run looked like, as the service worker remembers it. */
export interface ColdState {
  readonly wasCold: boolean;
  /** The service worker already stored it, so the surface must not store it again. */
  readonly captured: boolean;
  readonly throttle: ThrottleProfile;
  readonly label?: string;
}

export const NOT_COLD: ColdState = { wasCold: false, captured: false, throttle: 'none' };

/** Everything a mounted surface remembers. One mutable object, owned by `mount.ts`. */
export interface SurfaceState {
  tabId: number;
  origin: string;
  /** URL of the tab as resolved, which can differ from the page that was measured. */
  url: string;
  run: PerfRun | null;
  snapshot: CollectorSnapshot | null;
  headers: Record<string, HeaderInfo>;
  /** Stored runs for this page, newest first. */
  history: PerfRun[];
  teamRuns: PerfRun[];
  delta: number | null;
  /** Why the last run was not stored, so an empty History can say so. */
  rejectReason: string | null;
  forced: boolean;
  cold: ColdState;
  accessibility: CategoryScore | null;
  a11yResult: A11yResult | null;
  access: AccessStatus;
  budgets: StoredBudgets;
  coverage: CoverageSummary | null;
  frames: FrameScan | null;
  diagnosticsNote: string | null;
  /** Non-null while an overlay owns the surface. Live refresh pauses then. */
  overlay: string | null;
  tab: PanelTab;
  filter: WaterfallFilter;
  showAll: boolean;
  refreshing: boolean;
  /** Remembered so the Cold Run dialog offers the last choices again. */
  lastThrottle: ThrottleProfile;
  lastLabel: string;
  /** Run staged for side-by-side comparison. */
  compareFrom: string | null;
}

/** What the action modules work with. */
export interface Surface {
  readonly opts: SurfaceOptions;
  readonly state: SurfaceState;
  readonly highlight: HighlightController;
  readonly exports: ExportActions;
  readonly field: FieldController;
  /** The key every history read must use: the measured page, not the tab URL. */
  readonly pageUrl: () => string;
  readonly load: () => Promise<void>;
  readonly stopLive: () => void;
  readonly render: () => void;
  readonly show: (overlay: string, html: string) => void;
  /** Leave whatever overlay is open and return to the run. */
  readonly back: () => void;
}

export type Action = (el: HTMLElement) => void | Promise<void>;
export type ActionMap = Readonly<Record<string, Action>>;
