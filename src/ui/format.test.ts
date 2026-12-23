import { describe, it, expect } from 'vitest';
import {
  esc,
  bytes,
  ms,
  shortUrl,
  gain,
  effortColor,
  GRADE_COLOR,
  SEVERITY_ORDER,
} from './format';
import type { Finding } from '../shared/types';

describe('esc', () => {
  it('escapes special HTML characters', () => {
    expect(esc('Hello & "World" <script>')).toBe('Hello &amp; &quot;World&quot; &lt;script&gt;');
    expect(esc("It's 'ok'")).toBe('It&#39;s &#39;ok&#39;');
  });

  it('leaves clean strings unchanged', () => {
    expect(esc('Normal string 123')).toBe('Normal string 123');
  });
});

describe('bytes', () => {
  it('returns 0 for zero or negative values', () => {
    expect(bytes(0)).toBe('0');
    expect(bytes(-10)).toBe('0');
  });

  it('formats bytes less than 1KB', () => {
    expect(bytes(500)).toBe('500 B');
  });

  it('formats kilobytes when below 1MB', () => {
    expect(bytes(1024)).toBe('1 KB');
    expect(bytes(1500)).toBe('1 KB');
    expect(bytes(102400)).toBe('100 KB');
  });

  it('formats megabytes with one decimal place', () => {
    expect(bytes(1048576)).toBe('1.0 MB');
    expect(bytes(2621440)).toBe('2.5 MB');
  });
});

describe('ms', () => {
  it('formats milliseconds under 1000ms as rounded integers', () => {
    expect(ms(45.6)).toBe('46ms');
    expect(ms(200)).toBe('200ms');
  });

  it('formats durations >= 1000ms as seconds with 1 decimal place', () => {
    expect(ms(1000)).toBe('1.0s');
    expect(ms(2500)).toBe('2.5s');
  });
});

describe('shortUrl', () => {
  it('shortens standard web URLs', () => {
    expect(shortUrl('https://example.com/static/js/bundle.js')).toBe('example.com/bundle.js');
  });

  it('handles root or pathless URLs', () => {
    expect(shortUrl('https://example.com')).toBe('example.com/example.com');
  });

  it('truncates very long non-URL or invalid strings', () => {
    const longString = 'not-a-valid-url-'.repeat(4);
    expect(shortUrl(longString)).toContain('…');
    expect(shortUrl(longString).length).toBeLessThanOrEqual(42);
  });
});

describe('gain', () => {
  it('formats time-ms estimated gains', () => {
    const finding: Finding = {
      id: 'f1',
      title: 'Reduce LCP',
      severity: 'high',
      effort: 'medium',
      why: 'Optimize image',
      affectedResources: [],
      suggestedFix: 'Compress image',
      estimatedGain: { kind: 'time-ms', value: 1200 },
      rank: 2,
    } as unknown as Finding;
    expect(gain(finding)).toBe('up to ~1.2s');
  });

  it('formats score-points estimated gains', () => {
    const finding: Finding = {
      id: 'f2',
      title: 'Fix lang attribute',
      severity: 'low',
      effort: 'low',
      why: 'Add lang to html',
      affectedResources: [],
      suggestedFix: 'Add lang="en"',
      estimatedGain: { kind: 'score-points', value: 5 },
      rank: 1,
    } as unknown as Finding;
    expect(gain(finding)).toBe('~5 pts');
  });
});

describe('effortColor', () => {
  it('maps effort levels to CSS variables', () => {
    expect(effortColor('low')).toBe('var(--good)');
    expect(effortColor('medium')).toBe('var(--warn)');
    expect(effortColor('high')).toBe('var(--poor)');
  });
});

describe('GRADE_COLOR and SEVERITY_ORDER', () => {
  it('has valid grade color variables', () => {
    expect(GRADE_COLOR.good).toBe('var(--good)');
    expect(GRADE_COLOR.average).toBe('var(--warn)');
    expect(GRADE_COLOR.poor).toBe('var(--poor)');
  });

  it('defines expected severity order', () => {
    expect(SEVERITY_ORDER).toEqual(['critical', 'high', 'medium', 'low']);
  });
});
