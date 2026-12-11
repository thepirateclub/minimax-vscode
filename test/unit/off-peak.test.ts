import { describe, expect, it } from 'vitest';
import {
  OFF_PEAK_FACTOR,
  isOffPeak,
  offPeakHour,
  offPeakNote,
  offPeakState
} from '../../src/ui/offPeak';

// The offer of the plan: the text models cost 50% less quota from 23:00
// to 09:00 UTC+8, every day.
describe('the off-peak offer', () => {
  it('halves the quota of the text models', () => {
    expect(OFF_PEAK_FACTOR).toBe(0.5);
  });

  it('names the coefficient and the window', () => {
    expect(offPeakNote()).toBe(
      'Off-peak 0.5×: text models cost 50% less quota (23:00–09:00 UTC+8 daily)'
    );
  });

  it('counts the hours in UTC+8', () => {
    // 2026-12-11T16:00:00Z is 2026-12-12T00:00 in UTC+8.
    const midnightInShanghai = Date.parse('2026-12-11T16:00:00Z');
    expect(offPeakHour(midnightInShanghai)).toBe(0);
    expect(offPeakHour(Date.parse('2026-12-11T15:00:00Z'))).toBe(23);
  });

  it('runs from 23:00 to 09:00 UTC+8', () => {
    expect(isOffPeak(Date.parse('2026-12-11T15:00:00Z'))).toBe(true); // 23:00
    expect(isOffPeak(Date.parse('2026-12-11T00:00:00Z'))).toBe(true); // 08:00
    expect(isOffPeak(Date.parse('2026-12-11T01:00:00Z'))).toBe(false); // 09:00
    expect(isOffPeak(Date.parse('2026-12-11T14:00:00Z'))).toBe(false); // 22:00
  });

  it('tells the user that the offer works now or waits for the evening', () => {
    const night = Date.parse('2026-12-11T15:00:00Z');
    const day = Date.parse('2026-12-11T06:00:00Z');
    expect(offPeakState(night)).toBe('active now, 0.5× until 09:00 UTC+8');
    expect(offPeakState(day)).toBe('starts at 23:00 UTC+8, 0.5×');
  });
});
