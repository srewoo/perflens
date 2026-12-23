/**
 * The conditions a Cold Run can be taken under: a machine speed and a network speed,
 * chosen separately. Pure, so the UI, the history policy and the shared-file schema all
 * read the same list.
 */

export type CpuRate = 1 | 2 | 4 | 6;
export type NetworkId = 'full' | 'fast-4g' | 'slow-4g' | '3g';

/** Stored on every run. `none` is the machine and network exactly as they are. */
export type ThrottleProfile = 'none' | `${NetworkId}-${CpuRate}x`;

export interface MachineOption {
  readonly rate: CpuRate;
  readonly name: string;
  readonly detail: string;
}

export interface NetworkOption {
  readonly id: NetworkId;
  readonly name: string;
  readonly detail: string;
  /** Null leaves the connection alone. Throughput is in bytes per second. */
  readonly conditions: {
    readonly latencyMs: number; readonly downloadBps: number; readonly uploadBps: number;
  } | null;
}

export const MACHINES: readonly MachineOption[] = [
  { rate: 1, name: 'As it is', detail: 'This computer at full speed' },
  { rate: 2, name: '2× slower', detail: 'An older laptop' },
  { rate: 4, name: '4× slower', detail: 'A mid-range phone' },
  { rate: 6, name: '6× slower', detail: 'A low-end phone' },
];

/**
 * Chrome DevTools' own presets, so a run here matches the same choice there. DevTools
 * delays each request by a multiple of the round-trip time it names, because one request
 * costs several round trips on a real connection. Its Slow 4G is Lighthouse's too.
 */
const preset = (
  downKbps: number, upKbps: number, latencyMs: number, share: number,
): NetworkOption['conditions'] => ({
  latencyMs,
  downloadBps: Math.round((downKbps * 1000) / 8 * share),
  uploadBps: Math.round((upKbps * 1000) / 8 * share),
});

export const NETWORKS: readonly NetworkOption[] = [
  { id: 'full', name: 'As it is', detail: 'Your current connection', conditions: null },
  { id: 'fast-4g', name: 'Fast 4G', detail: '9 Mbps, 60 ms round trip', conditions: preset(9000, 1500, 165, 0.9) },
  { id: 'slow-4g', name: 'Slow 4G', detail: '1.6 Mbps, 150 ms round trip', conditions: preset(1600, 750, 562.5, 0.9) },
  { id: '3g', name: '3G', detail: '0.5 Mbps, 400 ms round trip', conditions: preset(500, 500, 2000, 0.8) },
];

export function profileOf(network: NetworkId, rate: CpuRate): ThrottleProfile {
  return network === 'full' && rate === 1 ? 'none' : `${network}-${rate}x`;
}

export const THROTTLE_PROFILES: readonly ThrottleProfile[] =
  NETWORKS.flatMap((n) => MACHINES.map((m) => profileOf(n.id, m.rate)));

export interface Conditions {
  readonly machine: MachineOption;
  readonly network: NetworkOption;
}

const BY_PROFILE = new Map<ThrottleProfile, Conditions>(NETWORKS.flatMap((network) =>
  MACHINES.map((machine) => [profileOf(network.id, machine.rate), { machine, network }] as const)));

export function conditionsOf(profile: ThrottleProfile): Conditions {
  return BY_PROFILE.get(profile) ?? BY_PROFILE.get('none') as Conditions;
}

/** Whether the processor was slowed. Only then does the mobile curve for TBT apply. */
export function cpuSlowed(profile: ThrottleProfile): boolean {
  return conditionsOf(profile).machine.rate > 1;
}

/** "Slow 4G, CPU 4× slower". */
export function describeThrottle(profile: ThrottleProfile): string {
  const { machine, network } = conditionsOf(profile);
  const parts = [
    ...(network.conditions ? [network.name] : []),
    ...(machine.rate > 1 ? [`CPU ${machine.name}`] : []),
  ];
  return parts.length > 0 ? parts.join(', ') : 'not slowed down';
}
