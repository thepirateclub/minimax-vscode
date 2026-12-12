import { describe, expect, it } from 'vitest';
import { discounts, rateLabel } from '../../src/ui/discounts';

// The interface shows whether a discount of the plan works at this moment
// and the share of the quota a request takes now.
describe('the discounts of the plan', () => {
  it('names the share of the quota a request takes', () => {
    expect(rateLabel(0.5)).toBe('0.5×');
    expect(rateLabel(1)).toBe('1×');
    expect(rateLabel(0.25)).toBe('0.25×');
  });

  it('says that the off-peak discount works in the night', () => {
    const night = Date.parse('2026-12-11T15:00:00Z');
    expect(discounts(night)).toEqual([
      {
        id: 'off-peak',
        title: 'Off-peak discount for text models',
        factor: 0.5,
        active: true,
        label: '0.5×',
        note: 'active now, 0.5× until 09:00 UTC+8'
      }
    ]);
  });

  it('says that it waits for the evening in the day and the rate is usual', () => {
    const day = Date.parse('2026-12-11T06:00:00Z');
    expect(discounts(day)[0]).toMatchObject({
      active: false,
      label: '1×',
      note: 'starts at 23:00 UTC+8, 0.5×'
    });
  });
});
