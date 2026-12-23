import { canCompare } from '../../history/policy';
import type { MetricId, PerfRun } from '../../shared/types';
import { DISPLAY_ORDER, bandFor } from '../../shared/thresholds';
import { esc } from '../format';

/** Metric cards with sparklines, across the top of the panel. */
export function metricRail(run: PerfRun, history: readonly PerfRun[]): string {
  // Only runs taken the same way: a slowed-down run beside a normal one is not a trend.
  const chronological = [...history].reverse()
    .filter((r) => r.id !== run.id && canCompare(r, run).ok);
  const cards = DISPLAY_ORDER.slice(0, 5).map((id) => railCard(id, run, chronological));
  return `<div class="rail">${cards.join('')}</div>`;
}

function railCard(id: MetricId, run: PerfRun, chronological: readonly PerfRun[]): string {
  const m = run.metrics[id];
  const series = [...chronological, run]
    .map((r) => r.metrics[id].value)
    .filter((v): v is number => v !== null);
  if (m.value === null) {
    return `<div class="rcard"><div class="rk">${id}</div><div class="rv mut">—</div><div class="rd mut">${esc(m.unavailableReason ?? '')}</div></div>`;
  }
  const band = m.band ?? bandFor(id, m.value);
  const bandClass = band === 'good' ? 'good' : band === 'poor' ? 'poor' : 'warn';
  const prev = chronological.length > 0 ? chronological[chronological.length - 1]!.metrics[id].value : null;
  const delta = prev !== null ? m.value - prev : null;
  const unit = m.unit === 'score' ? '' : m.unit;
  const shown = m.unit === 'score' ? m.value.toFixed(3) : m.unit === 's' ? m.value.toFixed(2) : String(Math.round(m.value));
  return `<div class="rcard">
    <div class="rk">${id} <span class="mband bg-${bandClass} g-${bandClass}">${band === 'needs-improvement' ? 'needs work' : band}</span></div>
    <div class="rv g-${bandClass}">${shown}<small>${unit}</small></div>
    ${sparkline(series, `var(--${bandClass === 'good' ? 'good' : bandClass === 'poor' ? 'poor' : 'warn'})`)}
    ${delta === null ? '' : delta !== 0 ? `<div class="rd ${delta > 0 ? 'g-poor' : 'g-good'}">${delta > 0 ? '▲' : '▼'} ${fmtDelta(id, Math.abs(delta))}</div>` : `<div class="rd mut">no change</div>`}
  </div>`;
}

function fmtDelta(id: MetricId, v: number): string {
  const unit = id === 'CLS' ? '' : id === 'LCP' || id === 'FCP' ? 's' : 'ms';
  return id === 'CLS' ? v.toFixed(3) : id === 'LCP' || id === 'FCP' ? `${v.toFixed(2)}${unit}` : `${Math.round(v)}${unit}`;
}

function sparkline(values: readonly number[], stroke: string): string {
  if (values.length < 2) return `<svg class="spark" width="100%" height="24" viewBox="0 0 120 24"></svg>`;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * 118 + 1;
      const y = 22 - ((v - min) / span) * 20;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
  const last = pts.split(' ').pop() ?? '';
  const [lx, ly] = last.split(',');
  return `<svg class="spark" width="100%" height="24" viewBox="0 0 120 24" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${stroke}" stroke-width="1.5"/><circle cx="${lx}" cy="${ly}" r="2.2" fill="${stroke}"/></svg>`;
}
