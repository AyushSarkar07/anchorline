import { SourceConstellation, type SourceNode, type SourceDetail } from '@/components/SourceConstellation';
import { getActivePolicy } from '@/lib/policy';
import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { Table, Time, Pct, Bar, Pill } from '@/components/ui';
import { sourceTable } from '@/lib/metrics';
import { PRIOR_STRENGTH } from '@/lib/reliability';
export const dynamic = 'force-dynamic';

export default async function Sources() {
  const { session, mode } = await requireRole('karthik', 'viewer', 'auditor');
  const db = await getDb();
  const rows = await sourceTable(db, mode);
  const hist = await db.query<any>(`SELECT h.*, s.name FROM source_score_history h JOIN sources s ON s.id=h.source_id WHERE h.mode=$1 ORDER BY h.at DESC, h.id DESC LIMIT 30`, [mode]);
  const changed = hist.length > 0;
  const perHist = await db.query<any>(`SELECT * FROM (SELECT h.source_id, h.at, h.trade_id, h.outcome, h.contribution, h.score_before, h.score_after, ROW_NUMBER() OVER (PARTITION BY h.source_id ORDER BY h.at DESC, h.id DESC) rn FROM source_score_history h WHERE h.mode=$1) x WHERE rn <= 8`, [mode]);
  const dec = await db.query<any>(`SELECT e.source_id, o.decision, COUNT(*)::int n, AVG((o.source_trust ->> e.source_id)::float) AS avg_trust FROM opportunities o JOIN news_events e ON e.id=o.event_id WHERE o.mode=$1 GROUP BY 1,2`, [mode]);
  const recentOpp = await db.query<any>(`SELECT * FROM (SELECT e.source_id, o.id, o.ticker, o.decision, e.headline, o.created_at, ROW_NUMBER() OVER (PARTITION BY e.source_id ORDER BY (o.decision='TRADE') DESC, o.created_at DESC) rn FROM opportunities o JOIN news_events e ON e.id=o.event_id WHERE o.mode=$1) x WHERE rn <= 4`, [mode]);
  const nodes = rows.map((s: any) => { const done = Number(s.completed); return { id: String(s.id), name: s.name, kind: s.kind, enabled: !!s.enabled, base: Number(s.base_trust), score: Number(s.score), confidence: Number(s.confidence), considered: Number(s.considered), traded: Number(s.traded), completed: done, wins: Number(s.wins), losses: Number(s.losses), avgReturn: done > 0 ? Number(s.sum_return) / done : null }; });
  const details: Record<string, SourceDetail> = Object.fromEntries(rows.map((s: any) => { const id = String(s.id); const by = (k: string) => Number(dec.find((x: any) => String(x.source_id) === id && x.decision === k)?.n ?? 0); const trusts = dec.filter((x: any) => String(x.source_id) === id); const tot = trusts.reduce((a: number, x: any) => a + Number(x.n), 0);
    return [id, { byDecision: { TRADE: by('TRADE'), WATCH: by('WATCH'), REJECT: by('REJECT') }, avgTrust: tot ? trusts.reduce((a: number, x: any) => a + Number(x.avg_trust ?? 0) * Number(x.n), 0) / tot : null,
      history: perHist.filter((h: any) => String(h.source_id) === id).map((h: any) => ({ at: new Date(h.at).toISOString(), trade: h.trade_id, outcome: h.outcome ?? '', credit: Number(h.contribution), before: Number(h.score_before), after: Number(h.score_after) })),
      recent: recentOpp.filter((r: any) => String(r.source_id) === id).map((r: any) => ({ id: r.id, ticker: r.ticker, decision: r.decision, headline: String(r.headline).slice(0, 110), at: new Date(r.created_at).toISOString() })) }]; }));
  const pol = await getActivePolicy(db, mode).catch(() => null);
  const infl = await db.query<any>(`SELECT s.name, AVG((o.source_trust ->> e.source_id)::float) AS avg_trust, COUNT(*)::int AS n FROM opportunities o JOIN news_events e ON e.id=o.event_id JOIN sources s ON s.id=e.source_id WHERE o.mode=$1 GROUP BY s.name`, [mode]);
  return (
    <OpsShell path="/ops/sources" mode={mode} session={session} title="Source Intelligence" sub="Which sources are trusted, which are losing reliability, and how much evidence backs each score">
      <section className="const-wrap dark" aria-label="Source constellation"><p className="eyebrow-d">Source constellation</p><SourceConstellation nodes={nodes} details={details} minTrust={pol?.config.min_source_trust ?? 0.3} /></section>
      <div className="banner info"><b>Method.</b> Each source's score is the posterior mean of a Beta distribution over “its thesis was directionally right”. It starts from the source's base trust with the strength of {PRIOR_STRENGTH} pseudo-observations, then after each closed trade adds the source's credit share to <i>wins</i> (thesis supported, return &gt; 0) or <i>losses</i>. Confidence = n<sub>eff</sub> ÷ (n<sub>eff</sub> + {PRIOR_STRENGTH}); one lucky trade therefore cannot make a source the most trusted. Trades store the score used <u>at entry</u>; later changes never rewrite history.</div>
      <h2>Source scoreboard</h2>
      <Table head={['Source', 'Kind', 'Considered', 'Led to trade', 'Completed (credit-weighted)', 'Wins', 'Losses', 'Avg return', 'Base trust', 'Current score', 'Evidence confidence', 'Status']} right={[2, 3, 4, 5, 6, 7, 8, 9, 10]}
        empty="No sources registered yet. The worker registers them on its first start."
        rows={rows.map((s: any) => {
          const done = Number(s.completed); const avg = done > 0 ? Number(s.sum_return) / done : null; const delta = Number(s.score) - Number(s.base_trust);
          return [<b key="a">{s.name}</b>, s.kind, <span key="b" className="num">{s.considered}</span>, <span key="c" className="num">{s.traded}</span>, <span key="d" className="num">{done.toFixed(1)}</span>, <span key="e" className="num">{Number(s.wins).toFixed(1)}</span>, <span key="f" className="num">{Number(s.losses).toFixed(1)}</span>,
            avg == null ? <span key="g" className="muted">n/a</span> : <Pct key="g" v={avg} />, <span key="h" className="num">{Number(s.base_trust).toFixed(2)}</span>,
            <div key="i" style={{ minWidth: 110 }}><b className="num">{Number(s.score).toFixed(3)}</b> <span className={`num ${delta > 0.005 ? 'pos' : delta < -0.005 ? 'neg' : 'muted'}`}>({delta >= 0 ? '+' : ''}{delta.toFixed(3)})</span><Bar pct={Number(s.score) * 100} kind={delta < -0.02 ? 'bad' : delta > 0.02 ? 'good' : undefined} /></div>,
            <span key="j" className="num">{(Number(s.confidence) * 100).toFixed(0)}%</span>, !s.enabled ? <Pill key="k" kind="bad">disabled</Pill> : delta < -0.03 ? <Pill key="k" kind="bad">losing influence</Pill> : delta > 0.03 ? <Pill key="k" kind="ok">gaining influence</Pill> : <Pill key="k" kind="info">prior-dominated</Pill>];
        })} />
      <h2>Is learning changing decisions?</h2>
      {changed ? <p>Yes: {hist.length} score update{hist.length > 1 ? 's' : ''} have been applied after closed trades. Because the entry score feeds the “Source credibility” factor (weight 0.20) and the minimum-trust risk gate, a source that keeps producing wrong theses scores lower on future opportunities, and is blocked outright if it falls below the policy's minimum source trust.</p> : <p className="muted">No trade has closed yet, so no score has moved: every source is still at its prior. Scores update automatically the moment a position is exited.</p>}
      <Table head={['Source', 'Avg trust used at decision', 'Opportunities as primary source']} right={[1, 2]} empty="No opportunities evaluated yet." rows={infl.map((r: any) => [r.name, <span className="num" key="a">{Number(r.avg_trust).toFixed(3)}</span>, <span className="num" key="b">{r.n}</span>])} />
      <h2>Score history</h2>
      <Table head={['When', 'Source', 'Trade', 'Outcome', 'Credit', 'Before', 'After', 'Δ']} right={[4, 5, 6, 7]} empty="No score changes yet."
        rows={hist.map((h: any) => [<Time key="a" d={h.at} />, h.name, <a key="b" href="/ops/ledger">{h.trade_id}</a>, h.outcome?.replace(/_/g, ' '), <span key="c" className="num">{(Number(h.contribution) * 100).toFixed(0)}%</span>, <span key="d" className="num">{Number(h.score_before).toFixed(3)}</span>, <span key="e" className="num">{Number(h.score_after).toFixed(3)}</span>, <span key="f" className={`num ${Number(h.score_after) >= Number(h.score_before) ? 'pos' : 'neg'}`}>{(Number(h.score_after) - Number(h.score_before) >= 0 ? '+' : '') + (Number(h.score_after) - Number(h.score_before)).toFixed(3)}</span>])} />
    </OpsShell>
  );
}
