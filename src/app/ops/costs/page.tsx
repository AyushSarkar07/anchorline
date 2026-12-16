import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { Table, Usd, Stat, Pill } from '@/components/ui';
import { costSummary } from '@/lib/metrics';
import { fixedDailyCosts, listCost, LIST_PRICE } from '@/lib/costs';
import { defaultCalendar } from '@/lib/calendar';
import { FIXED_RULES } from '@/lib/policy';
export const dynamic = 'force-dynamic';

const BASIS: Record<string, [string, 'ok' | 'mid' | 'bad' | 'info']> = {
  actual: ['billed', 'ok'], estimated: ['plan price', 'mid'], unverified: ['usage only', 'info'], not_configured: ['not set', 'bad'],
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
  const sumCat = (c: string, f: 'qty' | 'n') => cs.byDay.filter((r: any) => r.category === c).reduce((t: number, r: any) => t + Number(r[f] ?? 0), 0);
  const llmCalls = sumCat('llm', 'n'), llmTokens = sumCat('llm', 'qty'), newsReq = sumCat('news_calls', 'n');
  const mailsSent = (await db.one<any>(`SELECT COUNT(*)::int AS n FROM emails_out WHERE mode=$1 AND status='sent'`, [mode]))?.n ?? 0;
  const fmtN = (n: number) => n.toLocaleString('en-US');
  const listDays = (await db.query<any>(`SELECT (created_at AT TIME ZONE 'America/New_York')::date AS day, COUNT(*)::int AS n, COALESCE(SUM((usage->>'input_tokens')::numeric),0) AS tin, COALESCE(SUM((usage->>'output_tokens')::numeric),0) AS tout, COUNT(*) FILTER (WHERE model NOT LIKE $2)::int AS other FROM analyses WHERE mode=$1 AND simulated=FALSE GROUP BY 1 ORDER BY 1 DESC`, [mode, `%${LIST_PRICE.modelId}%`]))
    .map((r: any) => ({ day: String(r.day instanceof Date ? r.day.toISOString() : r.day).slice(0, 10), n: Number(r.n), other: Number(r.other), tin: Number(r.tin), tout: Number(r.tout), usd: listCost(Number(r.tin), Number(r.tout)) }));
  const otherModel = listDays.reduce((t, r) => t + r.other, 0);
  const listTotal = listDays.reduce((t, r) => t + r.usd, 0);
  const listPerTrade = cs.completed_trades ? listTotal / cs.completed_trades : null; const listPerEvent = cs.analysed_events ? listTotal / cs.analysed_events : null;
  const pilotSessions = dayRows.length ? defaultCalendar.tradingDaysBetween(dayRows[dayRows.length - 1].d, FIXED_RULES.PILOT_END).length : 0;
  const estEnd = dayRows.length ? (cum / elapsed) * pilotSessions : null;
  return (
    <OpsShell path="/ops/costs" mode={mode} session={session} title="Operating Costs" sub="What it costs to run the system each day">
      <div className="grid g4">
        <Stat label="Latest day (known costs)" note={lastDay ? `${lastDay.d}${lastDay.unknown.length ? ' · + unknown: ' + lastDay.unknown.join(', ') : ''}` : 'no cost records yet'}>{lastDay ? <Usd v={lastDay.known} d={2} /> : <span className="muted" style={{ fontSize: 16 }}>No data yet</span>}</Stat>
        <Stat label="Cumulative pilot cost (known)" note={cs.unknown_rows ? `${cs.unknown_rows} cost rows have no price → total is a LOWER BOUND` : 'all rows priced'}><Usd v={cum} d={2} /></Stat>
        <Stat label="Cost per completed trade" note={`${cs.completed_trades} closed trades`}>{perTrade != null ? <Usd v={perTrade} d={2} /> : <span className="muted" style={{ fontSize: 16 }}>Not available: no closed trades</span>}</Stat>
        <Stat label="Cost per analysed event" note={`${cs.analysed_events} events analysed`}>{perEvent != null ? <Usd v={perEvent} d={2} /> : <span className="muted" style={{ fontSize: 16 }}>Not available: none analysed</span>}</Stat>
      </div>
      <h2>Usage</h2>
      <div className="grid g4">
        <Stat label="Model calls" note="analyses and e-mail reads"><span className="num">{fmtN(llmCalls)}</span></Stat>
        <Stat label="Tokens processed" note="input and output"><span className="num">{fmtN(llmTokens)}</span></Stat>
        <Stat label="News requests" note="every feed, every poll"><span className="num">{fmtN(newsReq)}</span></Stat>
        <Stat label="E-mails sent" note="reports and replies"><span className="num">{fmtN(mailsSent)}</span></Stat>
      </div>
      <h2>At list price</h2>
      <p className="muted">What the same usage would cost at the published {LIST_PRICE.model} rate (${LIST_PRICE.inPerM.toFixed(2)} per million input tokens, ${LIST_PRICE.outPerM.toFixed(2)} per million output tokens). Nothing was billed; this is the running cost once the free tier ends.{otherModel > 0 && ` ${otherModel} analyses were answered by a fallback model and are priced at the same rate, so treat the total as a floor.`}</p>
      <div className="grid g4">
        <Stat label="Model usage so far" note="all analyses to date"><Usd v={listTotal} d={2} /></Stat>
        <Stat label="Latest day" note={listDays[0]?.day ?? 'no analyses yet'}><Usd v={listDays[0]?.usd ?? 0} d={2} /></Stat>
        <Stat label="Per completed trade" note={`${cs.completed_trades} closed trades`}>{listPerTrade != null ? <Usd v={listPerTrade} d={2} /> : <span className="muted" style={{ fontSize: 16 }}>No closed trades yet</span>}</Stat>
        <Stat label="Per analysed event" note={`${cs.analysed_events} events analysed`}>{listPerEvent != null ? <Usd v={listPerEvent} d={4} /> : <span className="muted" style={{ fontSize: 16 }}>None analysed yet</span>}</Stat>
      </div>
      <Table head={['Day (ET)', 'Analyses', 'Input tokens', 'Output tokens', 'At list price']} right={[1, 2, 3, 4]} empty="No analyses yet." name="list-price" tools={false}
        rows={listDays.map(r => [r.day, <span key="a" className="num">{fmtN(r.n)}</span>, <span key="b" className="num">{fmtN(r.tin)}</span>, <span key="c" className="num">{fmtN(r.tout)}</span>, <Usd key="d" v={r.usd} d={2} />])} />
      <p className="muted">Projected cost through 23 December: {estEnd != null ? <b><Usd v={estEnd} d={2} /></b> : <b>Estimate unavailable</b>}</p>
      {fixedDailyCosts().every(r => r.amount === 0) && process.env.LLM_PRICE_IN_PER_MTOK === '0' && process.env.LLM_PRICE_OUT_PER_MTOK === '0' && (
        <p className="muted">Every service runs on a free plan (Vercel Hobby, Neon, Gmail, the Alpaca paper API, SEC and RSS feeds, the Gemini free tier), so the cost is $0.00. Usage is still counted in full below.</p>
      )}
      <h2>Daily cost by category</h2>
      <Table head={['Day (ET)', 'Category', 'Basis', 'Amount (USD)', 'Usage', 'Records']} right={[3, 4, 5]} empty="No cost records yet. LLM token usage is recorded per analysis; fixed daily costs are added by the hourly cost job."
        rows={cs.byDay.map((r: any) => [String(r.day instanceof Date ? r.day.toISOString().slice(0, 10) : r.day).slice(0, 10), r.category.replace(/_/g, ' '), <Pill key="a" kind={BASIS[r.basis]?.[1] ?? 'info'}>{BASIS[r.basis]?.[0] ?? r.basis}</Pill>, r.amount == null ? <span key="b" className="bad neg">Not configured</span> : <Usd key="b" v={Number(r.amount)} d={2} />, r.qty != null ? <span className="num" key="c">{Number(r.qty).toLocaleString()}{r.category === 'llm' ? ' tokens' : ''}</span> : 'n/a', <span key="d" className="num">{r.n}</span>])} />
    </OpsShell>
  );
}
