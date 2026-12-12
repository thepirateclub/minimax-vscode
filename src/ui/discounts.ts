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
  // The share of the quota a request takes now: '0.5×' while the offer
  // works, '1×' while it waits for its hours.
  label: string;
  // The schedule in words: 'active now, ...' or 'starts at ...'.
  note: string;
}

// The share of the quota a request takes: '0.5×', '1×'.
export function rateLabel(factor: number): string {
  return String(factor) + '×';
}

export function discounts(now: number = Date.now()): Discount[] {
  const active = isOffPeak(now);
  return [
    {
      id: 'off-peak',
      title: 'Off-peak discount for text models',
      factor: OFF_PEAK_FACTOR,
      active,
      label: rateLabel(active ? OFF_PEAK_FACTOR : 1),
      note: offPeakState(now)
    }
  ];
}
