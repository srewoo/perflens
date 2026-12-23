import type { Budget } from '../budgets/budget';
import type { PerfRun } from '../shared/types';
import { redactDeep } from './redact';

/**
 * A file of runs to hand to a teammate or attach to a ticket.
 *
 * Sharing is a file and not a service: PerfLens has no server, so nobody has to trust
 * one with the URLs of internal pages.
 */
export interface TeamBundle {
  readonly format: 'perflens-bundle';
  readonly version: 1;
  /** Who or what produced it, as they chose to be named. */
  readonly from: string;
  readonly createdAt: number;
  readonly runs: readonly PerfRun[];
  /** Limits per origin, so a team can agree on them once. */
  readonly budgets?: Readonly<Record<string, Budget>>;
}

/** Larger than any real bundle; stops a mistaken file from freezing the popup. */
export const MAX_BUNDLE_BYTES = 20 * 1024 * 1024;

export function createBundle(input: {
  readonly from: string;
  readonly createdAt: number;
  readonly runs: readonly PerfRun[];
  readonly budgets?: Readonly<Record<string, Budget>>;
}): TeamBundle {
  return redactDeep({ format: 'perflens-bundle' as const, version: 1 as const, ...input });
}

/**
 * Read a bundle file. The schema is loaded on demand, so opening the popup does not
 * pay for it.
 */
export async function parseBundle(json: string): Promise<TeamBundle> {
  if (json.length > MAX_BUNDLE_BYTES) throw new Error('This file is too large to be a PerfLens bundle.');
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('This file is not valid JSON.');
  }
  const { bundleSchema, describeIssue } = await import('./run-schema');
  const result = bundleSchema.safeParse(data);
  if (!result.success) {
    throw new Error(`This is not a PerfLens bundle this version can read (${describeIssue(result.error)}).`);
  }
  const { from, runs } = result.data;
  return {
    ...result.data,
    // Re-sharing keeps the name of whoever took the reading.
    runs: runs.map((run): PerfRun => ({ ...run, importedFrom: run.importedFrom ?? from })),
  } as TeamBundle;
}
