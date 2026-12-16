import { notFound } from 'next/navigation';
import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { Table, Status, Time, Usd, Pct, KV, Journey, ext, Pill } from '@/components/ui';
import { holdingRemaining } from '@/lib/metrics';
export const dynamic = 'force-dynamic';

export default async function LedgerEntry({ params }: { params: Promise<{ id: string }> }) {
  const { session, mode } = await requireRole('karthik', 'viewer', 'auditor');
  const { id } = await params; const db = await getDb();
  const o = await db.one<any>(`SELECT * FROM opportunities WHERE id=$1 AND mode=$2`, [id, mode]); if (!o) notFound();
  const [ev, an, tr] = await Promise.all([
    db.one<any>(`SELECT e.*, s.name AS source_name, s.kind AS source_kind FROM news_events e JOIN sources s ON s.id=e.source_id WHERE e.id=$1`, [o.event_id]),
    db.one<any>(`SELECT * FROM analyses WHERE id=$1`, [o.analysis_id]),
    db.one<any>(`SELECT * FROM trades WHERE opportunity_id=$1`, [o.id]),
  ]);
  const orders = tr ? await db.query<any>(`SELECT * FROM orders WHERE trade_id=$1 ORDER BY submitted_at`, [tr.id]) : [];
  const fills = tr ? await db.query<any>(`SELECT f.*, o.purpose FROM fills f JOIN orders o ON o.id=f.order_id WHERE o.trade_id=$1 ORDER BY f.at`, [tr.id]) : [];
  const dups = await db.query<any>(`SELECT e.headline, e.url, s.name, e.published_at FROM news_events e JOIN sources s ON s.id=e.source_id WHERE e.dup_of=$1`, [o.event_id]);
  const hist = tr ? await db.query<any>(`SELECT h.*, s.name FROM source_score_history h JOIN sources s ON s.id=h.source_id WHERE h.trade_id=$1`, [tr.id]) : [];
  const names = Object.fromEntries((await db.query<any>('SELECT id, name FROM sources')).map((s: any) => [s.id, s.name]));
  const a = an.output; const risk = o.risk_result;
  const state = (ok: boolean | null, fail = false) => (fail ? 'fail' : ok ? 'done' : 'todo') as 'done' | 'fail' | 'todo';
  const exited = tr?.status === 'closed';
  const monitoring = tr && ['open', 'partially_filled', 'closing', 'closed'].includes(tr.status);
  const steps = [
    { label: 'News discovered', state: state(true), detail: ev.source_name },
    { label: 'AI analysis', state: state(true), detail: `${a.recommended_action}${an.simulated ? ' (sim)' : ''}` },
    { label: 'Opportunity scoring', state: state(true), detail: `${o.decision} ${Number(o.score).toFixed(2)}` },
    { label: 'Risk validation', state: risk ? state(risk.approved, !risk.approved) : state(false), detail: risk ? (risk.approved ? 'approved' : 'blocked') : o.decision === 'TRADE' ? 'pending' : 'not needed' },
    { label: 'Paper order execution', state: tr ? state(!['rejected', 'cancelled'].includes(tr.status), ['rejected', 'cancelled'].includes(tr.status)) : state(false), detail: tr ? tr.status.replace(/_/g, ' ') : 'none' },
    { label: 'Position monitoring', state: monitoring ? state(true) : state(false), detail: monitoring ? (exited ? 'completed' : 'live') : 'n/a' },
    { label: 'Trade exit', state: exited ? state(true) : state(false), detail: exited ? `${Number(tr.return_pct).toFixed(2)}%` : tr ? 'pending' : 'n/a' },
    { label: 'Source learning', state: tr?.source_scores_after ? state(true) : state(false), detail: tr?.source_scores_after ? 'updated' : 'pending' },
  ];
  return (
    <OpsShell path="/ops/ledger" mode={mode} session={session} title={`${o.ticker}: ${ev.headline.slice(0, 90)}${ev.headline.length > 90 ? '…' : ''}`} sub={<>Opportunity {o.id}{tr && <> · Trade <b>{tr.id}</b></>} · decided under policy <b>v{o.policy_version}</b> · <a href="/ops/ledger">← all decisions</a></>}>
      <Journey steps={steps} />

      <h2>1 · News discovered</h2>
      <KV rows={[
        ['Headline', <b key="h">{ev.headline}</b>], ['Source / publisher', <span key="s">{ev.source_name} <Pill kind="info">{ev.source_kind}</Pill> · {ev.publisher}</span>], ['Original URL', ext(ev.url)],
        ['Published', <Time key="p" d={ev.published_at} />], ['Discovered by system', <span key="d"><Time d={ev.discovered_at} /> <span className="muted">(lag {Math.max(0, Math.round((new Date(ev.discovered_at).getTime() - new Date(ev.published_at).getTime()) / 60000))} min)</span></span>],
        ['Tagged tickers', (ev.tickers ?? []).join(', ') || 'n/a'], ['Duplicate / corroborating reports', dups.length ? <ul key="u" style={{ margin: 0, paddingLeft: 18 }}>{dups.map((d: any, i: number) => <li key={i}>{d.name}: {ext(d.url, d.headline)}</li>)}</ul> : 'none'],
        ['Excerpt', <span key="x" className="muted">{(ev.content ?? '').slice(0, 420)}{(ev.content ?? '').length > 420 ? '…' : ''}</span>],
      ]} />

      <h2>2 · AI analysis {an.simulated && <Pill kind="mid">SIMULATED (demo LLM)</Pill>}</h2>
      <p className="muted" style={{ marginTop: -4 }}>Model: {an.model}. The LLM only suggests; it cannot place or bypass an order.</p>
      <KV rows={[
        ['What happened', a.what_happened], ['Category', a.event_category], ['Sentiment → direction', <span key="d">{a.sentiment} → expected <b>{a.expected_direction}</b> over ≤{a.horizon_trading_days} trading day(s) (clarity {Number(a.direction_clarity).toFixed(2)})</span>],
        ['Why it could move the stock', a.thesis], ['Materiality', <span key="m">{Number(a.materiality).toFixed(2)}, {a.materiality_rationale}</span>], ['Priced in?', <span key="p">risk {Number(a.priced_in_risk).toFixed(2)}, {a.priced_in_rationale}</span>],
        ['Contradictory evidence', a.contradictory_evidence?.length ? <ul key="c" style={{ margin: 0, paddingLeft: 18 }}>{a.contradictory_evidence.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul> : 'none identified'], ['Reasons not to trade / alternatives', a.reasons_not_to_trade?.length ? <ul key="r" style={{ margin: 0, paddingLeft: 18 }}>{a.reasons_not_to_trade.map((c: string, i: number) => <li key={i}>{c}</li>)}</ul> : 'none identified'],
        ['What would prove it wrong', a.invalidation], ['Model recommendation', <Pill key="x" kind={a.recommended_action === 'act' ? 'ok' : 'mid'}>{a.recommended_action}</Pill>],
      ]} />

      <h2>3 · Opportunity scoring <Status s={o.decision} /> <span className="num">{Number(o.score).toFixed(3)}</span></h2>
      <Table head={['Factor', 'Weight', 'Value (0–1)', 'Contribution', 'Explanation']} right={[1, 2, 3]} empty="" rows={[
        ...(o.components as any[]).map(c => [c.label, <span className="num" key="w">{c.weight.toFixed(2)}</span>, <span className="num" key="v">{Number(c.value).toFixed(2)}</span>, <span className="num" key="c">{Number(c.contribution).toFixed(3)}</span>, c.explanation]),
      ]} />
      <ul>{(o.reasons as string[]).map((r, i) => <li key={i}>{r}</li>)}</ul>
      <p className="muted">Source reliability at decision time: {Object.entries(o.source_trust as Record<string, number>).map(([s, v]) => `${names[s] ?? s} ${Number(v).toFixed(2)}`).join(' · ')}. Credit split: {Object.entries(o.contributions as Record<string, number>).map(([s, v]) => `${names[s] ?? s} ${(Number(v) * 100).toFixed(0)}%`).join(' · ')}.</p>

      <h2>4 · Risk validation by the independent engine {risk && <Pill kind={risk.approved ? 'ok' : 'bad'}>{risk.approved ? 'approved' : 'blocked'}</Pill>}</h2>
      {risk ? (<><ul className="checks" style={{ listStyle: 'none', paddingLeft: 0 }}>{(risk.checks as any[]).map((c, i) => <li key={i} className={c.passed ? 'ok' : 'no'}><b>{c.name.replace(/_/g, ' ')}</b>, {c.detail}</li>)}</ul>
        <p className="muted">Sized {risk.qty} shares · est. ${Number(risk.est_notional).toFixed(2)} · projected single-stock exposure {Number(risk.projected_exposure_pct).toFixed(2)}% (cap 10%).</p></>)
        : <div className="muted">{o.decision === 'TRADE' ? 'Awaiting risk evaluation.' : `Not sent to the risk engine: decision was ${o.decision}.`}</div>}

      <h2>5 · Paper order execution</h2>
      <Table head={['Order', 'Purpose', 'Side', 'Qty', 'Status', 'Filled', 'Avg fill', 'Broker order id', 'Submitted']} right={[3, 5, 6]} empty="No order was placed for this opportunity."
        rows={orders.map((x: any) => [<code key="a">{x.client_order_id}</code>, x.purpose, x.side, <span className="num" key="q">{Number(x.qty)}</span>, <Status key="s" s={x.status} />, <span className="num" key="f">{Number(x.filled_qty)}</span>, <Usd key="p" v={x.avg_fill_price != null ? Number(x.avg_fill_price) : null} />, <code key="b">{x.broker_order_id ?? 'n/a'}</code>, <Time key="t" d={x.submitted_at} />])} />
      {fills.length > 0 && <p className="muted">Fills: {fills.map((f: any) => `${f.purpose} ${Number(f.qty)} @ $${Number(f.price).toFixed(2)}`).join(' · ')}</p>}

      <h2>6 · Position monitoring</h2>
      {tr && tr.entry_price ? <KV rows={[
        ['Trade ID / status', <span key="a"><b>{tr.id}</b> <Status s={tr.status} /></span>],
        ['Allocation at entry', <Pct key="b" v={tr.allocation_pct != null ? Number(tr.allocation_pct) : null} signed={false} />],
        ['Entry', <span key="c">{Number(tr.entry_qty)} @ <Usd v={Number(tr.entry_price)} /> on <Time d={tr.entry_at} /></span>],
        ['Mandatory exit deadline', <span key="d"><Time d={tr.deadline_at} /> <span className="muted">{holdingRemaining(tr.deadline_at, new Date()).label}</span></span>],
        ['Policy version at execution', `v${tr.policy_version}`],
        ['Invalidation', tr.invalidation ?? 'n/a'],
      ]} /> : <div className="muted">{tr ? 'The order has not produced a filled position.' : 'No position was opened.'}</div>}

      <h2>7 · Trade exit</h2>
      {tr?.exit_price ? <KV rows={[
        ['Exit', <span key="e">{Number(tr.exit_qty)} @ <Usd v={Number(tr.exit_price)} /> on <Time d={tr.exit_at} /> · reason: {tr.exit_reason}</span>],
        ['Realised P&L', <span key="f"><Usd v={Number(tr.realised_pnl)} signed /> (<Pct v={Number(tr.return_pct)} />)</span>],
        ['Thesis', tr.thesis_correct ? <b key="g" className="pos">SUPPORTED: price moved in the expected direction</b> : <b key="g" className="neg">NOT supported</b>],
      ]} /> : <div className="muted">{tr?.entry_price ? 'Still open. The exit engine will close it before its deadline.' : 'No exit. The position was never opened.'}</div>}

      <h2>8 · Source reliability learning</h2>
      {tr ? (hist.length ? <Table head={['Source', 'Credit', 'Score used at entry', 'Score after trade', 'Δ', 'Evidence confidence']} right={[1, 2, 3, 4, 5]} empty="" rows={hist.map((h: any) => [h.name, <span key="a" className="num">{(Number(h.contribution) * 100).toFixed(0)}%</span>, <span key="b" className="num">{Number(h.score_before).toFixed(3)}</span>, <span key="c" className="num">{Number(h.score_after).toFixed(3)}</span>, <span key="d" className={`num ${Number(h.score_after) >= Number(h.score_before) ? 'pos' : 'neg'}`}>{(Number(h.score_after) - Number(h.score_before) >= 0 ? '+' : '') + (Number(h.score_after) - Number(h.score_before)).toFixed(3)}</span>, <span key="e" className="num">{(Number(h.confidence_after) * 100).toFixed(0)}%</span>])} />
        : <div className="muted">Learning is applied when the trade closes. Scores used at entry are frozen: {Object.entries(tr.source_scores_at_entry ?? {}).map(([s, v]) => `${names[s] ?? s} ${Number(v).toFixed(3)}`).join(' · ')}.</div>) : <div className="muted">No trade, so no outcome to learn from.</div>}
    </OpsShell>
  );
}
