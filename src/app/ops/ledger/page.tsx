import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { Table, Status, Time, Usd, Pct } from '@/components/ui';
export const dynamic = 'force-dynamic';

export default async function Ledger({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const { session, mode } = await requireRole('karthik', 'viewer', 'auditor');
  const { d } = await searchParams; const filter = ['TRADE', 'WATCH', 'REJECT'].includes(d ?? '') ? d! : null;
  const db = await getDb();
  const rows = await db.query<any>(
    `SELECT o.id, o.ticker, o.decision, o.score, o.status, o.policy_version, o.created_at, e.headline, e.url, e.published_at, e.discovered_at, s.name AS source, t.id AS trade_id, t.status AS trade_status, t.entry_price, t.exit_price, t.realised_pnl, t.return_pct, t.thesis_correct
       FROM opportunities o JOIN news_events e ON e.id=o.event_id JOIN sources s ON s.id=e.source_id LEFT JOIN trades t ON t.opportunity_id=o.id
      WHERE o.mode=$1 ${filter ? 'AND o.decision=$2' : ''} ORDER BY o.created_at DESC LIMIT 200`, filter ? [mode, filter] : [mode]);
  const counts = await db.query<any>(`SELECT decision, COUNT(*)::int AS n FROM opportunities WHERE mode=$1 GROUP BY decision`, [mode]);
  const ev = await db.one<any>(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status='duplicate')::int AS dup, COUNT(*) FILTER (WHERE status='skipped')::int AS skipped, COUNT(*) FILTER (WHERE status='new')::int AS pending FROM news_events WHERE mode=$1`, [mode]);
  const n = (k: string) => counts.find((c: any) => c.decision === k)?.n ?? 0;
  return (
    <OpsShell path="/ops/ledger" mode={mode} session={session} title="Decision Ledger" sub="News discovered → AI analysis → Opportunity scoring → Risk validation → Paper order execution → Position monitoring → Trade exit → Source reliability learning">
      <p className="muted">{ev?.total ?? 0} news events discovered ({ev?.dup ?? 0} duplicates merged, {ev?.skipped ?? 0} skipped as stale/irrelevant, {ev?.pending ?? 0} awaiting analysis). Every evaluated opportunity is recorded, including the ones the system declined.</p>
      <nav className="chips" aria-label="Filter by decision">
        {([['', `All (${n('TRADE') + n('WATCH') + n('REJECT')})`], ['TRADE', `Trade (${n('TRADE')})`], ['WATCH', `Watch (${n('WATCH')})`], ['REJECT', `Reject (${n('REJECT')})`]] as const).map(([k, l]) => <a key={k} className="chip" href={k ? `/ops/ledger?d=${k}` : '/ops/ledger'} aria-current={(filter ?? '') === k}>{l}</a>)}
      </nav>
      <Table head={['Discovered', 'Ticker', 'News (source)', 'Published', 'Decision', 'Score', 'Policy', 'Trade', 'Entry → Exit', 'P&L', 'Thesis']} right={[5, 8, 9]}
        empty="No opportunities yet. Once news is analysed, every TRADE, WATCH and REJECT decision will be listed here with its reasoning."
        rows={rows.map((r: any) => [
          <Time key="a" d={r.discovered_at} />, <b key="b">{r.ticker}</b>,
          <span key="c"><a href={`/ops/ledger/${r.id}`}>{r.headline}</a><div className="muted" style={{ fontSize: 12 }}>{r.source}</div></span>,
          <Time key="d" d={r.published_at} />, <Status key="e" s={r.decision} />, <span key="f" className="num">{Number(r.score).toFixed(3)}</span>, <span key="g" className="num">v{r.policy_version}</span>,
          r.trade_id ? <span key="h"><b>{r.trade_id}</b> <Status s={r.trade_status} /></span> : <Status key="h" s={r.status} />,
          r.entry_price ? <span key="i"><Usd v={Number(r.entry_price)} />{r.exit_price ? <> → <Usd v={Number(r.exit_price)} /></> : ' → open'}</span> : 'n/a',
          r.realised_pnl != null ? <span key="j"><Usd v={Number(r.realised_pnl)} signed /> (<Pct v={Number(r.return_pct)} />)</span> : 'n/a',
          r.thesis_correct == null ? 'n/a' : r.thesis_correct ? <span key="k" className="pos">supported</span> : <span key="k" className="neg">not supported</span>,
        ])} />
    </OpsShell>
  );
}
