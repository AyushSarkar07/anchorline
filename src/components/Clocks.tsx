'use client';
import { useEffect, useState } from 'react';

const fmt = (tz: string) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const IST = fmt('Asia/Kolkata'), NYC = fmt('America/New_York');

/** Two real clocks: where the team sits, and where the market is. Server time seeds the first paint, so there is no hydration mismatch. */
export function Clocks({ serverNow }: { serverNow: string }) {
  const [now, setNow] = useState(new Date(serverNow));
  useEffect(() => { const id = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(id); }, []);
  return (
    <div className="clocks" role="group" aria-label="Clocks">
      <span><i>IST</i> <b className="mono" suppressHydrationWarning>{IST.format(now)}</b></span>
      <span><i>NYC</i> <b className="mono" suppressHydrationWarning>{NYC.format(now)}</b></span>
    </div>
  );
}
