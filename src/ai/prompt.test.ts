import { describe, it, expect } from 'vitest';
import { buildFixPrompt, buildRunPrompt } from './prompt';
import { buildRun } from '../scoring/build-run';
import type { CollectorSnapshot } from '../shared/messages';
import { env, head, snapshot } from '../test/fixtures';

function snap(over: Partial<CollectorSnapshot>): CollectorSnapshot {
  return snapshot({
    lcp: 4.2, fcp: 1.6, cls: 0.04, inp: 184, ttfb: 420, tbt: 340,
    resources: [
      { name: 'https://acme.com/img/hero.png', initiatorType: 'img', transferSize: 2100 * 1024, encodedBodySize: 2100 * 1024, decodedBodySize: 2100 * 1024, duration: 800, startTime: 5, renderBlocking: false, crossOrigin: false, redirected: false },
    ],
    headSignals: head({ imageCount: 1 }),
    ...over,
  });
}

describe('buildFixPrompt', () => {
  it('includes the finding, measured evidence, and affected resource', () => {
    const run = buildRun(snap({}), { id: 'r', timestamp: 1 });
    const finding = run.findings.find((f) => f.id === 'oversized-image')!;
    const prompt = buildFixPrompt(run, finding);
    expect(prompt).toContain('ISSUE: ');
    expect(prompt).toContain('LCP is 4.20s (poor)');
    expect(prompt).toContain('hero.png');
    expect(prompt).toMatch(/CONSTRAINTS/);
  });

  it('names the phase, element and conditions, so an agent need not guess the cause', () => {
    const run = buildRun(snap({
      lcpElement: { selector: '#hero img', label: 'img hero.png' },
    }), { id: 'r', timestamp: 1, label: 'v3' });
    const prompt = buildFixPrompt(run, run.findings.find((f) => f.id === 'oversized-image')!);
    expect(prompt).toContain('LCP element: #hero img');
    expect(prompt).toContain('render delay 1580ms (largest)');
    expect(prompt).toContain('run named "v3"');
    expect(prompt).toContain('VERIFY:');
  });

  it('strips credentials, because the text is about to leave the machine', () => {
    const run = buildRun(snap({ url: 'https://acme.com/?token=s3cret' }), { id: 'r', timestamp: 1 });
    expect(buildRunPrompt(run)).not.toContain('s3cret');
    expect(buildRunPrompt(run)).toContain('hero.png');
  });

  it('maps resources to local file paths on a dev build', () => {
    const run = buildRun(snap({ url: 'http://localhost:3000/', env: env({ frameworks: ['React'], hmr: true }) }), { id: 'r', timestamp: 1, forced: true });
    const finding = run.findings.find((f) => f.id === 'oversized-image')!;
    const prompt = buildFixPrompt(run, finding);
    expect(prompt).toContain('LIKELY FILES:');
    expect(prompt).toContain('./img/hero.png');
    expect(prompt).toContain('STACK: React');
  });
});
