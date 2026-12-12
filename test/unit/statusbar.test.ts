import { afterEach, describe, expect, it, vi } from 'vitest';

const item = { text: '', tooltip: '', command: '', color: undefined as unknown, show: vi.fn(), dispose: vi.fn() };
vi.mock('vscode', () => ({
  window: { createStatusBarItem: () => item },
  StatusBarAlignment: { Right: 2 },
  ThemeColor: class {
    constructor(public id: string) {}
  }
}));
const { StatusBarController } = await import('../../src/ui/statusbar');

// 14:00 and 23:00 in UTC+8: the hours of the day and of the discount.
const DAY = Date.parse('2026-12-11T06:00:00Z');
const NIGHT = Date.parse('2026-12-11T15:00:00Z');

afterEach(() => vi.useRealTimers());

describe('the badge of the status bar', () => {
  it('names the state and the rest of the 5-hour window, a click opens the numbers', () => {
    vi.useFakeTimers();
    const bar = new StatusBarController(() => DAY);
    expect(item.command).toBe('minimax.showUsage');
    expect(item.text).toBe('$(sparkle) MiniMax');
    bar.setState('thinking');
    expect(item.text).toBe('$(sync~spin) MiniMax thinking');
    bar.setQuota({ remainingPercent: 76 } as never);
    bar.setState('idle');
    expect(item.text).toBe('$(sparkle) MiniMax (76%)');
    expect(item.color).toBeUndefined();
    bar.dispose();
    expect(item.dispose).toHaveBeenCalled();
  });

  it('names each reset once in the tooltip', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-26T12:00:00'));
    const bar = new StatusBarController(() => DAY);
    bar.setQuota({ remainingPercent: 50, resetsAt: Date.now() + 3_600_000, weeklyResetsAt: Date.now() + 86_400_000 } as never);
    const tooltip = String(item.tooltip);
    expect(tooltip.match(/The 5-hour window resets/g)).toHaveLength(1);
    expect(tooltip.match(/The weekly limit resets/g)).toHaveLength(1);
    bar.dispose();
  });

  it('shows the limit the setting names', () => {
    vi.useFakeTimers();
    const bar = new StatusBarController(() => DAY);
    bar.setQuota({ remainingPercent: 76, weeklyRemainingPercent: 85 } as never);
    expect(item.text).toBe('$(sparkle) MiniMax (76%)');
    bar.setLimits('weekly');
    expect(item.text).toBe('$(sparkle) MiniMax (85%)');
    bar.setLimits('both');
    expect(item.text).toBe('$(sparkle) MiniMax 5h 76% · 7d 85%');
    bar.setLimits('fiveHour');
    expect(item.text).toBe('$(sparkle) MiniMax (76%)');
    bar.dispose();
  });

  it('leaves out a limit the server did not send', () => {
    vi.useFakeTimers();
    const bar = new StatusBarController(() => DAY);
    bar.setLimits('weekly');
    expect(item.text).toBe('$(sparkle) MiniMax');
    bar.setQuota({ remainingPercent: 76 } as never);
    bar.setLimits('both');
    expect(item.text).toBe('$(sparkle) MiniMax 5h 76%');
    bar.dispose();
  });

  it('turns green while the discount works and keeps the badge short', () => {
    vi.useFakeTimers();
    const bar = new StatusBarController(() => NIGHT);
    bar.setQuota({ remainingPercent: 76, weeklyRemainingPercent: 85 } as never);
    bar.setLimits('both');
    expect(item.text).toBe('$(sparkle) MiniMax 5h 76% · 7d 85%');
    expect((item.color as { id: string }).id).toBe('testing.iconPassed');
    expect(String(item.tooltip)).toContain('Off-peak discount for text models (0.5×): active now');
    bar.dispose();
  });

  it('keeps the badge quiet while the discount waits for its hours', () => {
    vi.useFakeTimers();
    const bar = new StatusBarController(() => DAY);
    bar.setQuota({ remainingPercent: 76 } as never);
    expect(item.text).toBe('$(sparkle) MiniMax (76%)');
    expect(item.color).toBeUndefined();
    expect(String(item.tooltip)).toContain('Off-peak discount for text models (1×): starts at 23:00 UTC+8');
    bar.dispose();
  });
});
