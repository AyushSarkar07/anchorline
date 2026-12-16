'use client';
import { useEffect, useState } from 'react';

/** Ticks once a second toward a fixed moment. The first paint uses the server's figure, so there is no hydration mismatch. */
export function Countdown({ label, at, serverNow }: { label: string; at: string; serverNow: string }) {
  const target = new Date(at).getTime();
  const [ms, setMs] = useState(Math.max(0, target - new Date(serverNow).getTime()));
  useEffect(() => {
    const tick = () => setMs(Math.max(0, target - Date.now()));
    tick(); const id = setInterval(tick, 1000); return () => clearInterval(id);
  }, [target]);
  const s = Math.floor(ms / 1000); const d = Math.floor(s / 86400); const h = Math.floor((s % 86400) / 3600); const m = Math.floor((s % 3600) / 60); const sec = s % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return <span>{label} <b className="num" suppressHydrationWarning>{d > 0 ? `${d}d ` : ''}{p(h)}:{p(m)}:{p(sec)}</b></span>;
}
