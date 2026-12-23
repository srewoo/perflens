import type { ExperimentResult, RepeatSummary } from '../lab/summary';
import type { ThrottleProfile } from './throttle';
import type { Finding } from './types';

/** Several reloads of one tab, run by the service worker as one job. */
export type LabRequest =
  | {
      readonly kind: 'repeat';
      readonly runs: number;
      readonly throttle: ThrottleProfile;
      readonly phone?: boolean;
      readonly label?: string;
      /** The user chose to score a development build, so these runs are scored too. */
      readonly forced?: boolean;
    }
  | {
      readonly kind: 'experiment';
      readonly title: string;
      /** Addresses to refuse in half of the runs. */
      readonly block: readonly string[];
      readonly estimate: Finding['estimatedGain'];
    };

export interface LabJob {
  readonly kind: LabRequest['kind'];
  readonly phase: 'running' | 'done' | 'failed';
  /** Reloads finished, of `total`. */
  readonly step: number;
  readonly total: number;
  /** Why it failed, in words for the user. */
  readonly message?: string;
  readonly repeat?: RepeatSummary;
  readonly experiment?: ExperimentResult;
}

export const MAX_REPEAT = 5;
/** Each side of an experiment is loaded this many times, taking turns. */
export const RUNS_EACH = 2;
