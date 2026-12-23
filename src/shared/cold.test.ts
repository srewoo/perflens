import { describe, expect, it } from 'vitest';
import { isColdReading } from './cold';

const view = (visitId: string): { visitId: string } => ({ visitId });

describe('isColdReading', () => {
  it('never mistakes the page on screen before the reload for the new one', () => {
    const loading = { phase: 'loading', before: 'old', captured: false } as const;
    expect(isColdReading(loading, view('old'))).toBe(false);
    expect(isColdReading(loading, view('new'))).toBe(true);
  });

  it('covers only the view that was measured once the run is done', () => {
    const done = { phase: 'done', visit: 'new', captured: true } as const;
    expect(isColdReading(done, view('new'))).toBe(true);
    expect(isColdReading(done, view('next-route'))).toBe(false);
    expect(isColdReading(null, view('new'))).toBe(false);
  });
});
