import { useEffect, useState } from 'react';
import { discounts } from '../../discounts';
import type { UiQuota } from '../../quotaMeter';
import { meterLevel, quotaTitle } from '../../quotaMeter';

// The limits of the M Plan in the header: two thin bars, the 5-hour window
// and the week, each with the share left. The bar empties as the limit is
// spent, its color turns to the warning at a quarter and to the failure at
// a tenth. The numbers stay in the words of the bar, the tooltip names the
// reset of the window and whether a discount of the plan works now.

// The discount starts and ends at a minute of the day: the panel has to
// notice it on its own, nobody sends it a message.
function useMinute(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function QuotaMeter({ quota }: { quota: UiQuota | undefined }) {
  const now = useMinute();
  if (quota === undefined || (quota.fiveHour === undefined && quota.weekly === undefined)) {
    // Without the numbers of the plan there is nothing to show: the
    // discount belongs to the plan, a mark without the limits would lie.
    return null;
  }
  const offers = discounts(now);
  // The tooltip of the limits already names every discount and its state.
  const title = quotaTitle(quota, now);
  // The block gets a green frame while a discount works, the mark of the
  // discount stays quiet while it waits for its hours.
  const active = offers.some((offer) => offer.active);
  return (
    <span className="quota" title={title} aria-label={title}>
      <span className={'quota-limits' + (active ? ' quota-discounted' : '')}>
        {quota.fiveHour !== undefined ? <Meter label="5h" percent={quota.fiveHour} /> : null}
        {quota.weekly !== undefined ? <Meter label="7d" percent={quota.weekly} /> : null}
        {offers.map((offer) => (
          <span key={offer.id} className={'quota-discount' + (offer.active ? ' quota-discount-active' : '')}>
            {offer.label}
          </span>
        ))}
      </span>
    </span>
  );
}

function Meter({ label, percent }: { label: string; percent: number }) {
  return (
    <span className={'quota-meter quota-' + meterLevel(percent)}>
      <span className="quota-label">{label}</span>
      <span className="quota-track">
        <span className="quota-fill" style={{ width: Math.round(percent) + '%' }} />
      </span>
      <span className="quota-value">{Math.round(percent)}%</span>
    </span>
  );
}
