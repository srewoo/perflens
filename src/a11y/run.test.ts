import { describe, it, expect, vi, beforeEach } from 'vitest';
import { runA11yScan } from './run';

describe('A11y Scan Runner (chrome.scripting execution)', () => {
  beforeEach(() => {
    globalThis.chrome = {
      scripting: {
        executeScript: vi.fn(),
      },
    } as unknown as typeof chrome;
  });

  it('injects axe.min.js and executes axeRunner, returning formatted scan results', async () => {
    const mockViolations = [
      {
        id: 'color-contrast',
        impact: 'serious',
        help: 'Elements must have sufficient color contrast',
        helpUrl: 'https://dequeuniversity.com/rules/axe/4.12/color-contrast',
        nodeCount: 3,
        targets: ['.btn-secondary', 'footer p'],
      },
    ];

    const mockExecuteScript = chrome.scripting.executeScript as unknown as ReturnType<typeof vi.fn>;

    mockExecuteScript
      .mockResolvedValueOnce([] as unknown as never)
      .mockResolvedValueOnce([
        {
          frameId: 0,
          result: {
            violations: mockViolations,
            passNodeCount: 42,
          },
        },
      ] as unknown as never);

    const res = await runA11yScan(101);

    expect(chrome.scripting.executeScript).toHaveBeenCalledTimes(2);
    expect(chrome.scripting.executeScript).toHaveBeenNthCalledWith(1, {
      target: { tabId: 101 },
      files: ['axe.min.js'],
    });

    expect(res.violations).toHaveLength(1);
    expect(res.violations[0]?.id).toBe('color-contrast');
    expect(res.passNodeCount).toBe(42);
  });

  it('returns empty violations and 0 passNodeCount when injection fails or result is undefined', async () => {
    const mockExecuteScript = chrome.scripting.executeScript as unknown as ReturnType<typeof vi.fn>;

    mockExecuteScript
      .mockResolvedValueOnce([] as unknown as never)
      .mockResolvedValueOnce([] as unknown as never);

    const res = await runA11yScan(101);

    expect(res).toEqual({
      violations: [],
      passNodeCount: 0,
    });
  });

  it('handles execution script promise rejections gracefully', async () => {
    vi.mocked(chrome.scripting.executeScript).mockRejectedValue(new Error('Cannot access tab'));

    await expect(runA11yScan(101)).rejects.toThrow('Cannot access tab');
  });
});
