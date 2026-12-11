// The limited-time offer of the plan: the text models cost half of the
// quota from 23:00 to 09:00 UTC+8, every day. The extension works with
// the text models, so the offer touches every turn of the chat. The panel
// names the coefficient and the window, otherwise the user cannot tell
// why the quota is spent faster at night and slower during the day.

// The share of the quota that the off-peak hours cost.
export const OFF_PEAK_FACTOR = 0.5;
// The window of the offer, in the hours of UTC+8.
export const OFF_PEAK_START_HOUR = 23;
export const OFF_PEAK_END_HOUR = 9;
// The zone of the offer.
export const OFF_PEAK_TIMEZONE = 'UTC+8';

// The hour of the day in UTC+8, the zone of the offer. The offset is
// fixed, the zone does not follow the daylight saving time.
export function offPeakHour(now: number = Date.now()): number {
  return new Date(now + 8 * 60 * 60 * 1000).getUTCHours();
}

// The hour of the offer with two digits, the way the window is written.
function hourText(hour: number): string {
  return (hour < 10 ? '0' : '') + hour + ':00';
}

// The offer runs from 23:00 to 09:00, the night crosses the midnight.
export function isOffPeak(now: number = Date.now()): boolean {
  const hour = offPeakHour(now);
  return hour >= OFF_PEAK_START_HOUR || hour < OFF_PEAK_END_HOUR;
}

// The line of the tooltip: the coefficient and the window.
export function offPeakNote(): string {
  return (
    'Off-peak 0.5×: text models cost 50% less quota (' +
    hourText(OFF_PEAK_START_HOUR) +
    '–' +
    hourText(OFF_PEAK_END_HOUR) +
    ' ' +
    OFF_PEAK_TIMEZONE +
    ' daily)'
  );
}

// The short state of the offer: it works now or it is waiting for the
// evening. The user decides when to start the heavy work.
export function offPeakState(now: number = Date.now()): string {
  if (isOffPeak(now)) {
    return 'active now, 0.5× until ' + hourText(OFF_PEAK_END_HOUR) + ' ' + OFF_PEAK_TIMEZONE;
  }
  return 'starts at ' + hourText(OFF_PEAK_START_HOUR) + ' ' + OFF_PEAK_TIMEZONE + ', 0.5×';
}
