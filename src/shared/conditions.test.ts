import { describe, expect, it } from 'vitest';
import { describeConditions, needsDebugger, sameConditions, unchanged } from './conditions';

describe('run conditions', () => {
  it('need the debugger for a slowdown, a phone screen or a blocked file', () => {
    expect(needsDebugger({ throttle: 'none' })).toBe(false);
    expect(needsDebugger({ throttle: 'none', block: [] })).toBe(false);
    expect(needsDebugger({ throttle: '3g-1x' })).toBe(true);
    expect(needsDebugger({ throttle: 'none', phone: true })).toBe(true);
    expect(needsDebugger({ throttle: 'none', block: ['https://a.test/x.js'] })).toBe(true);
  });

  it('are described in the words the screens use', () => {
    expect(describeConditions({ throttle: 'none' })).toBe('not slowed down');
    expect(describeConditions({ throttle: 'none', phone: true })).toBe('phone screen');
    expect(describeConditions({ throttle: 'slow-4g-4x', phone: true }))
      .toBe('Slow 4G, CPU 4× slower, phone screen');
  });

  it('differ when only the screen differs', () => {
    expect(sameConditions({ throttle: '3g-1x' }, { throttle: '3g-1x', phone: false })).toBe(true);
    expect(sameConditions({ throttle: '3g-1x' }, { throttle: '3g-1x', phone: true })).toBe(false);
    expect(unchanged({ throttle: 'none', phone: true })).toBe(false);
    expect(unchanged({ throttle: 'none' })).toBe(true);
  });
});
