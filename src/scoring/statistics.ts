/**
 * Log-normal scoring statistics.
 *
 * Web Vitals are distributed log-normally across real sites, so a metric's score
 * should be its position in that distribution — "better than 90% of the web" —
 * not its position between two hand-picked anchors. PerfLens used to interpolate
 * linearly in log space with an invented easing exponent, which produced a
 * self-consistent number that meant nothing outside PerfLens: there was no
 * population it referred to.
 *
 * This is the same log-normal CDF Lighthouse uses. The two tools still differ: PerfLens
 * measures a real session and uses its own control points for INP. Each metric is
 * described by two points on the curve — `p10` (the value the 10th-percentile
 * fastest sites hit, which scores 0.9) and `median` (which scores 0.5) — both
 * derived from HTTP Archive data and baked in at build time. Nothing is fetched.
 */

/** Curve anchors for one metric, in that metric's native unit. */
export interface MetricCurve {
  /** Value achieved by the fastest 10% of sites. Scores 0.90. */
  readonly p10: number;
  /** Population median. Scores 0.50. */
  readonly median: number;
}

/**
 * √2 · erfc⁻¹(2 × 0.1) — the standard-normal z for the 10th percentile, which
 * converts the p10/median ratio into the distribution's shape parameter σ.
 */
const INVERSE_ERFC_ONE_FIFTH = 0.9061938024368232;

/**
 * Complementary error function, Numerical Recipes' rational approximation
 * (|ε| < 1.2e-7 — far tighter than the 1-point resolution of a 0–100 score).
 */
export function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + z / 2);
  const r =
    t *
    Math.exp(
      -z * z -
        1.26551223 +
        t *
          (1.00002368 +
            t *
              (0.37409196 +
                t *
                  (0.09678418 +
                    t *
                      (-0.18628806 +
                        t *
                          (0.27886807 +
                            t *
                              (-1.13520398 +
                                t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))),
    );
  return x >= 0 ? r : 2 - r;
}

/**
 * Score `value` against a log-normal curve, as a fraction in [0, 1].
 * Lower values score higher — every metric here is a cost.
 */
export function logNormalScore(curve: MetricCurve, value: number): number {
  // A zero or negative measurement is as good as it gets; ln(0) is -Infinity.
  if (value <= 0) return 1;
  const location = Math.log(curve.median);
  const shape = Math.abs(Math.log(curve.p10 / curve.median)) / (Math.SQRT2 * INVERSE_ERFC_ONE_FIFTH);
  if (shape === 0) return value <= curve.median ? 1 : 0;
  const standardized = (Math.log(value) - location) / (Math.SQRT2 * shape);
  return clamp01(erfc(standardized) / 2);
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}
