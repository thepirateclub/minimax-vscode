// The discounts of the M Plan: an offer that makes a request cost less
// quota. The interface shows whether an offer works at this moment and how
// big it is, so the user can plan the heavy work around it.

import { OFF_PEAK_FACTOR, isOffPeak, offPeakState } from './offPeak';

export interface Discount {
  id: string;
  // The name of the offer for a tooltip.
  title: string;
  // The share of the quota a request takes while the offer works.
  factor: number;
  // The offer works at this moment.
  active: boolean;
  // The size of the discount for a badge: '-50%'.
  label: string;
  // The schedule in words: 'active now, ...' or 'starts at ...'.
  note: string;
}

export function discountLabel(factor: number): string {
  return '-' + Math.round((1 - factor) * 100) + '%';
}

export function discounts(now: number = Date.now()): Discount[] {
  return [
    {
      id: 'off-peak',
      title: 'Off-peak discount for text models',
      factor: OFF_PEAK_FACTOR,
      active: isOffPeak(now),
      label: discountLabel(OFF_PEAK_FACTOR),
      note: offPeakState(now)
    }
  ];
}
