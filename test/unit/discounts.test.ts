import { describe, expect, it } from 'vitest';
import { discountLabel, discounts } from '../../src/ui/discounts';

// The interface shows whether a discount of the plan works at this moment
// and how big it is.
describe('the discounts of the plan', () => {
  it('names the size of the discount', () => {
    expect(discountLabel(0.5)).toBe('-50%');
    expect(discountLabel(0.75)).toBe('-25%');
    expect(discountLabel(0.2)).toBe('-80%');
  });

  it('says that the off-peak discount works in the night', () => {
    const night = Date.parse('2026-12-11T15:00:00Z');
    expect(discounts(night)).toEqual([
      {
        id: 'off-peak',
        title: 'Off-peak discount for text models',
        factor: 0.5,
        active: true,
        label: '-50%',
        note: 'active now, 0.5× until 09:00 UTC+8'
      }
    ]);
  });

  it('says that it waits for the evening in the day', () => {
    const day = Date.parse('2026-12-11T06:00:00Z');
    expect(discounts(day)[0]).toMatchObject({
      active: false,
      label: '-50%',
      note: 'starts at 23:00 UTC+8, 0.5×'
    });
  });
});
