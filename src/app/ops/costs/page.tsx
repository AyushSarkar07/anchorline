import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { Table, Usd, Stat, Pill } from '@/components/ui';
import { costSummary } from '@/lib/metrics';
import { fixedDailyCosts } from '@/lib/costs';
export const dynamic = 'force-dynamic';

const BASIS: Record<string, [string, 'ok' | 'mid' | 'bad' | 'info']> = {
  actual: ['actual (billed)', 'ok'], estimated: ['estimated (observed usage × configured price)', 'mid'], unverified: ['unverified usage (no price)', 'info'], not_configured: ['NOT CONFIGURED', 'bad'],
};

export default async function Costs() {
  const { session, mode } = await requireRole('karthik', 'viewer', 'auditor');
  const db = await getDb();
  const cs = await costSummary(db, mode, 5);
  const days = [...new Set(cs.byDay.map((r: any) => String(r.day instanceof Date ? r.day.toISOString().slice(0, 10) : r.day).slice(0, 10)))];
  const dayRows = days.map(d => {
    const rs = cs.byDay.filter((r: any) => String(r.day instanceof Date ? r.day.toISOString().slice(0, 10) : r.day).slice(0, 10) === d);
    const known = rs.reduce((s: number, r: any) => s + Number(r.amount ?? 0), 0);
    const unknown = rs.filter((r: any) => r.amount == null).map((r: any) => r.category);
    return { d, known, unknown: [...new Set(unknown)], tokens: rs.filter((r: any) => r.category === 'llm').reduce((s: number, r: any) => s + Number(r.qty ?? 0), 0) };
  });
  const cum = dayRows.reduce((s, r) => s + r.known, 0);
  const perTrade = cs.completed_trades ? cum / cs.completed_trades : null; const perEvent = cs.analysed_events ? cum / cs.analysed_events : null;
  const lastDay = dayRows[0]; const elapsed = Math.max(1, dayRows.length);
  const estEnd = dayRows.length ? (cum / elapsed) * 5 : null;
  return (
    <OpsShell path="/ops/costs" mode={mode} session={session} title="Operating Costs" sub="What it costs to run the system each day. Actual, estimated and unknown costs are never mixed.">
      <div className="banner info"><b>Labels.</b> <Pill kind="ok">actual</Pill> billed amount · <Pill kind="mid">estimated</Pill> observed usage × a price you configured (LLM tokens × LLM_PRICE_*; fixed daily costs from *_DAILY_USD) · <Pill kind="bad">NOT CONFIGURED</Pill> no price known, shown as “Not configured”, never as $0. Nothing here is a provider invoice unless marked actual.</div>
      <div className="grid g4">
        <Stat label="Latest day (known costs)" note={lastDay ? `${lastDay.d}${lastDay.unknown.length ? ' · + unknown: ' + lastDay.unknown.join(', ') : ''}` : 'no cost records yet'}>{lastDay ? <Usd v={lastDay.known} d={4} /> : <span className="muted" style={{ fontSize: 16 }}>No data yet</span>}</Stat>
        <Stat label="Cumulative pilot cost (known)" note={cs.unknown_rows ? `${cs.unknown_rows} cost rows have no price → total is a LOWER BOUND` : 'all rows priced'}><Usd v={cum} d={4} /></Stat>
        <Stat label="Cost per completed trade" note={`${cs.completed_trades} closed trades`}>{perTrade != null ? <Usd v={perTrade} d={4} /> : <span className="muted" style={{ fontSize: 16 }}>Not available: no closed trades</span>}</Stat>
        <Stat label="Cost per analysed event" note={`${cs.analysed_events} events analysed`}>{perEvent != null ? <Usd v={perEvent} d={4} /> : <span className="muted" style={{ fontSize: 16 }}>Not available: none analysed</span>}</Stat>
      </div>
      <p className="muted">Estimated cost at end of the 5-session pilot (known-cost run-rate × 5 days): {estEnd != null ? <b><Usd v={estEnd} d={2} /></b> : <b>Estimate unavailable</b>} {cs.unknown_rows ? 'This excludes unconfigured categories.' : ''}</p>
      {fixedDailyCosts().every(r => r.amount === 0) && process.env.LLM_PRICE_IN_PER_MTOK === '0' && process.env.LLM_PRICE_OUT_PER_MTOK === '0' && (
        <p className="muted">Every service in this pilot runs on a free plan (Vercel Hobby, Neon free, Gmail, the Alpaca paper API, SEC and RSS feeds, and the Gemini free tier), so each price is configured as $0.00. Model tokens and call counts are still recorded for every analysis. If a plan is ever paid, set its price in the environment and the totals follow.</p>
      )}
      <h2>Daily cost by category</h2>
      <Table head={['Day (ET)', 'Category', 'Basis', 'Amount (USD)', 'Usage', 'Records']} right={[3, 4, 5]} empty="No cost records yet. LLM token usage is recorded per analysis; fixed daily costs are added by the hourly cost job."
        rows={cs.byDay.map((r: any) => [String(r.day instanceof Date ? r.day.toISOString().slice(0, 10) : r.day).slice(0, 10), r.category.replace(/_/g, ' '), <Pill key="a" kind={BASIS[r.basis]?.[1] ?? 'info'}>{BASIS[r.basis]?.[0] ?? r.basis}</Pill>, r.amount == null ? <span key="b" className="bad neg">Not configured</span> : <Usd key="b" v={Number(r.amount)} d={4} />, r.qty != null ? <span className="num" key="c">{Number(r.qty).toLocaleString()}{r.category === 'llm' ? ' tokens' : ''}</span> : 'n/a', <span key="d" className="num">{r.n}</span>])} />
      <h2>Configure missing costs</h2>
      <Table head={['Category', 'Provider', 'Environment variable', 'Status']} empty="" rows={[
        ['llm', 'Language model API (Gemini)', 'LLM_PRICE_IN_PER_MTOK, LLM_PRICE_OUT_PER_MTOK', process.env.LLM_PRICE_IN_PER_MTOK ? <Pill key="a" kind="mid">estimated</Pill> : <Pill key="a" kind="bad">not configured</Pill>],
        ...fixedDailyCosts().map(r => [r.category, r.provider, r.note.replace('Set ', '').replace(/ \(.*\)/, ''), r.basis === 'estimated' ? <Pill key="b" kind="mid">estimated</Pill> : <Pill key="b" kind="bad">not configured</Pill>]),
      ]} />
    </OpsShell>
  );
}
