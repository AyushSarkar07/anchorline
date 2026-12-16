/**
 * US equity trading calendar + timezone helpers.
 * Sessions are computed in America/New_York (handles EST/EDT), never as fixed IST offsets.
 * Alpaca's /v2/calendar can override the static table at runtime (see TradingCalendar.setOverride).
 */
export const NY_TZ = 'America/New_York';
export const IST_TZ = 'Asia/Kolkata';

/** NYSE full-day closures. Source: NYSE holiday schedule. Verify against Alpaca calendar when keys are present. */
const HOLIDAYS = new Set([
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03',
  '2026-09-07', '2026-11-26', '2026-12-25',
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05',
  '2027-09-06', '2027-11-25', '2027-12-24',
]);
/** 1:00 PM ET early closes. */
const EARLY_CLOSE = new Set(['2026-11-27', '2026-12-24', '2027-11-26']);

export interface Session { date: string; open: Date; close: Date; early: boolean }
export type SessionState = 'pre' | 'open' | 'post' | 'closed';

function tzParts(d: Date, tz: string) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const o: Record<string, string> = {};
  for (const p of f.formatToParts(d)) o[p.type] = p.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour, min: +o.minute, s: +o.second };
}

/** Wall-clock time in `tz` → absolute UTC Date (DST safe). */
export function zonedToUtc(dateStr: string, hh: number, mm: number, tz = NY_TZ): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  let guess = Date.UTC(y, m - 1, d, hh, mm, 0);
  for (let i = 0; i < 3; i++) {
    const p = tzParts(new Date(guess), tz);
    const asUtc = Date.UTC(p.y, p.m - 1, p.d, p.h, p.min, p.s);
    const want = Date.UTC(y, m - 1, d, hh, mm, 0);
    guess += want - asUtc;
  }
  return new Date(guess);
}

export const dateIn = (d: Date, tz = NY_TZ) => {
  const p = tzParts(d, tz);
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
};
export const etDate = (d: Date) => dateIn(d, NY_TZ);
export const istDate = (d: Date) => dateIn(d, IST_TZ);

export function fmtIST(d: Date | string | null | undefined, opts: { date?: boolean } = {}): string {
  if (!d) return 'n/a';
  const x = typeof d === 'string' ? new Date(d) : d;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TZ, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true,
    ...(opts.date ? { year: 'numeric' } : {}),
  }).format(x) + ' IST';
}
export function fmtET(d: Date | string): string {
  const x = typeof d === 'string' ? new Date(d) : d;
  return new Intl.DateTimeFormat('en-US', { timeZone: NY_TZ, month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: true }).format(x) + ' ET';
}

const addDays = (dateStr: string, n: number) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
};
const dow = (dateStr: string) => new Date(dateStr + 'T12:00:00Z').getUTCDay();

export class TradingCalendar {
  private override = new Map<string, Session | null>();

  /** Replace static knowledge for a date range with broker-supplied sessions (e.g. Alpaca /v2/calendar). */
  setOverride(range: { from: string; to: string }, sessions: Session[]) {
    for (let d = range.from; d <= range.to; d = addDays(d, 1)) this.override.set(d, null);
    for (const s of sessions) this.override.set(s.date, s);
  }

  session(dateStr: string): Session | null {
    if (this.override.has(dateStr)) return this.override.get(dateStr) ?? null;
    const w = dow(dateStr);
    if (w === 0 || w === 6 || HOLIDAYS.has(dateStr)) return null;
    const early = EARLY_CLOSE.has(dateStr);
    return { date: dateStr, open: zonedToUtc(dateStr, 9, 30), close: zonedToUtc(dateStr, early ? 13 : 16, 0), early };
  }
  isTradingDay(dateStr: string) { return this.session(dateStr) !== null; }

  nextTradingDay(dateStr: string): string {
    let d = addDays(dateStr, 1);
    for (let i = 0; i < 14 && !this.isTradingDay(d); i++) d = addDays(d, 1);
    return d;
  }
  /** n trading days after `dateStr` (n=0 returns dateStr itself, which must be a trading day). */
  addTradingDays(dateStr: string, n: number): string {
    let d = dateStr;
    for (let i = 0; i < n; i++) d = this.nextTradingDay(d);
    return d;
  }
  tradingDaysBetween(from: string, to: string): string[] {
    const out: string[] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) if (this.isTradingDay(d)) out.push(d);
    return out;
  }

  state(now: Date): { state: SessionState; session: Session | null; date: string } {
    const date = etDate(now);
    const s = this.session(date);
    if (!s) return { state: 'closed', session: null, date };
    if (now < s.open) return { state: 'pre', session: s, date };
    if (now < s.close) return { state: 'open', session: s, date };
    return { state: 'post', session: s, date };
  }
  isOpen(now: Date) { return this.state(now).state === 'open'; }
  minutesToClose(now: Date): number | null {
    const st = this.state(now);
    return st.state === 'open' && st.session ? (st.session.close.getTime() - now.getTime()) / 60000 : null;
  }

  /**
   * Mandatory-exit deadline. "Sold within three trading days": the entry session counts as day 1,
   * so the position must be flat by the close of entry day + 2 trading days. (Conservative reading,
   * documented in docs/ASSUMPTIONS.md.)
   */
  exitDeadline(entryDay: string, holdDays = 3): Date {
    const lastDay = this.addTradingDays(entryDay, holdDays - 1);
    return this.session(lastDay)!.close;
  }
  deadlineDay(entryDay: string, holdDays = 3) { return this.addTradingDays(entryDay, holdDays - 1); }
}

export const defaultCalendar = new TradingCalendar();
