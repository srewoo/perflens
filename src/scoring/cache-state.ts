import type { CacheState } from '../shared/types';
import type { CollectorSnapshot } from '../shared/snapshot';

/** Fewer resources than this say more about the page than about the cache. */
const MIN_EVIDENCE = 3;
const MOSTLY = 0.8;

/**
 * HTTP cache state, judged by where the page's bytes came from.
 *
 * A reading used to be called warm whenever it was not a Cold Run, which mislabelled
 * every first visit. Resources whose origin is hidden by the browser are not evidence
 * either way and are left out.
 */
export function cacheStateOf(snapshot: CollectorSnapshot): CacheState {
  if (!snapshot.loaded || snapshot.softNav || snapshot.restoredFromCache) return 'unknown';
  const known = snapshot.resources
    .map((r) => r.delivery)
    .filter((d) => d === 'network' || d === 'cache');
  if (known.length < MIN_EVIDENCE) return 'unknown';
  const cached = known.filter((d) => d === 'cache').length / known.length;
  if (cached >= MOSTLY) return 'warm';
  return cached <= 1 - MOSTLY ? 'cold' : 'mixed';
}
