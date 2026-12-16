import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { Table, Status, Time, Usd, Pct, Stat, LineChart, Bar } from '@/components/ui';
import { portfolioSummary, equityCurve, openPositionsLive, tradeList, holdingRemaining } from '@/lib/metrics';
import { FIXED_RULES } from '@/lib/policy';
export const dynamic = 'force-dynamic';

export default async function Portfolio() {
  const { session, mode } = await requireRole('karthik', 'viewer', 'auditor');
  const db = await getDb(); const now = new Date();
  const [pf, curve, open, closed, all] = await Promise.all([
    portfolioSummary(db, mode), equityCurve(db, mode), openPositionsLive(db, mode),
    tradeList(db, mode, `AND t.status='closed'`), tradeList(db, mode, `AND t.status IN ('rejected','cancelled','order_submitted','exception')`),
  ]);
  const wins = closed.filter((t: any) => t.thesis_correct).length;
  return (
    <OpsShell path="/ops/portfolio" mode={mode} session={session} title="Portfolio" sub="Positions, trades and reconciliation against the broker account">
      <div className="grid g4">
        <Stat label="Equity"><Usd v={pf.equity} /></Stat><Stat label="Cash"><Usd v={pf.cash} /></Stat><Stat label="Realised P&L"><Usd v={pf.realised_pnl} signed /></Stat><Stat label="Unrealised P&L"><Usd v={pf.unrealised_pnl} signed /></Stat>
        <Stat label="Thesis hit-rate" note={`${wins} supported ÷ ${closed.length} closed`}>{closed.length ? <Pct v={(wins / closed.length) * 100} signed={false} d={0} /> : <span className="muted">n/a</span>}</Stat>
        <Stat label="Completed trades" note={`of ${FIXED_RULES.TARGET_COMPLETED_TRADES} target`}><span className="num">{pf.completed_trades}</span></Stat>
        <Stat label="Reconciliation: equity − (cash + invested)" note="must be ≈ $0.00"><Usd v={pf.reconciliation_delta} /></Stat>
        <Stat label="Reconciliation: P&L gap" note="equity − $100k − realised − unrealised (fees/dividends)"><Usd v={pf.pnl_reconciliation_delta} /></Stat>
      </div>
      <h2>Open positions</h2>
      <Table head={['Trade', 'Ticker', 'Entered', 'Qty', 'Entry', 'Last', 'Market value', 'Unrealised', 'Exposure vs 10% cap', 'Forced exit', 'Status']} right={[3, 4, 5, 6, 7]} empty="No open positions."
        rows={open.map(t => [<a key="a" href={`/ops/ledger/${t.opportunity_id}`}>{t.id}</a>, <b key="b">{t.ticker}</b>, <Time key="c" d={t.entry_at} />, <span className="num" key="d">{Number(t.entry_qty)}</span>, <Usd key="e" v={Number(t.entry_price)} />, <Usd key="f" v={t.current_price} />, <Usd key="g" v={t.market_value} />, <Usd key="h" v={t.unrealised_pnl} signed />,
          <div key="i" style={{ minWidth: 120 }}><Pct v={t.exposure_pct} signed={false} /><Bar pct={t.exposure_pct ?? 0} cap={10} kind={(t.exposure_pct ?? 0) > 8 ? 'warn' : undefined} /></div>, holdingRemaining(t.deadline_at, now).label, <Status key="j" s={t.status} />])} />
      <h2>Closed trades</h2>
      <Table head={['Trade', 'Ticker', 'Entry', 'Exit', 'Qty', 'Realised P&L', 'Return', 'Exit reason', 'Thesis', 'Policy']} right={[4, 5, 6]} empty="No trades have closed yet."
        rows={closed.map((t: any) => [<a key="a" href={`/ops/ledger/${t.opportunity_id}`}>{t.id}</a>, <b key="b">{t.ticker}</b>, <span key="c"><Usd v={Number(t.entry_price)} /> <Time d={t.entry_at} /></span>, <span key="d"><Usd v={Number(t.exit_price)} /> <Time d={t.exit_at} /></span>, <span className="num" key="e">{Number(t.exit_qty)}</span>, <Usd key="f" v={Number(t.realised_pnl)} signed />, <Pct key="g" v={Number(t.return_pct)} />, t.exit_reason, t.thesis_correct ? <span key="h" className="pos">supported</span> : <span key="h" className="neg">not supported</span>, <span className="num" key="i">v{t.policy_version}</span>])} />
      <h2>Orders that never became positions</h2>
      <Table head={['Trade', 'Ticker', 'Status', 'Target qty', 'Created']} right={[3]} empty="None. No order was rejected or cancelled." rows={all.map((t: any) => [<a key="a" href={`/ops/ledger/${t.opportunity_id}`}>{t.id}</a>, <b key="b">{t.ticker}</b>, <Status key="c" s={t.status} />, <span className="num" key="d">{Number(t.target_qty)}</span>, <Time key="e" d={t.created_at} />])} />
      <h2>Equity curve</h2>
      <LineChart title="Portfolio equity over the pilot" xLabel="Snapshot time (IST)" yLabel="Equity (USD)" points={curve.map(c => ({ x: new Date(c.at), y: Number(c.equity) }))} baseline={{ y: FIXED_RULES.STARTING_CAPITAL, label: 'Starting capital' }} fmt={v => '$' + Math.round(v).toLocaleString()} />
    </OpsShell>
  );
}
