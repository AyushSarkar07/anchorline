import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { Status, Usd } from '@/components/ui';
import { MiniSpine } from '@/components/SignalSpine';
import { fmtIST } from '@/lib/calendar';
import { loadFeed, type FeedItem } from '@/lib/feed';
import { splitChecks, humanDetail } from '@/lib/checks';
export const dynamic = 'force-dynamic';

const lag = (a: Date | null, b: Date) => (a ? Math.max(0, Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000)) : null);

function Entry({ f }: { f: FeedItem }) {
  const { blocking: failed, notEvaluated } = splitChecks(f.risk?.checks);
  return (
    <li className={`le d-${f.decision.toLowerCase()}`}>
      <details>
        <summary>
          <span className="le-time mono">{fmtIST(f.createdAt)}</span>
          <span className="le-main">
            <span className="le-line"><b className="mono">{f.ticker}</b><Status s={f.decision} /><span className="mono muted">{f.score.toFixed(2)}</span></span>
            <span className="le-head">{f.headline}</span>
            <span className="le-meta">{f.source}{f.publisher && f.publisher !== f.source ? ` · ${f.publisher}` : ''}{f.sourceTrust != null && <> · credibility {f.sourceTrust.toFixed(2)}</>}</span>
          </span>
          <span className="le-spine"><MiniSpine stages={f.stages} /><span className="le-state">{f.trade ? <><Status s={f.trade.status} /></> : <span className="muted">{f.decision === 'TRADE' ? (f.risk && !f.risk.approved ? 'blocked by risk' : 'awaiting order') : 'no order intended'}</span>}</span></span>
          <span className="le-chev" aria-hidden="true">+</span>
        </summary>
        <div className="le-body">
          <div className="le-cols">
            <section><p className="lbl">The news</p>
              <dl><dt>Published</dt><dd className="mono">{f.publishedAt ? fmtIST(f.publishedAt) : 'n/a'}</dd><dt>Discovered</dt><dd className="mono">{fmtIST(f.discoveredAt)}{lag(f.publishedAt, f.discoveredAt) != null && <span className="muted"> · {lag(f.publishedAt, f.discoveredAt)} min later</span>}</dd><dt>Source</dt><dd>{f.source}</dd><dt>Original</dt><dd><a href={f.url} target="_blank" rel="noopener noreferrer">open the story<span className="sr-only"> (opens in a new tab)</span> ↗</a></dd></dl></section>
            <section><p className="lbl">AI interpretation</p>
              {f.ai ? <><p>{f.ai.what_happened}</p><p className="muted">Reading: <b>{f.ai.expected_direction ?? 'n/a'}</b>{f.ai.materiality != null && <> · materiality {Number(f.ai.materiality).toFixed(2)}</>} · recommends <b>{f.ai.recommended_action ?? 'n/a'}</b></p></> : <p className="muted">Not analysed yet.</p>}
              {f.reasons.length > 0 && <ul className="why">{f.reasons.slice(0, 3).map((r, i) => <li key={i}>{r}</li>)}</ul>}</section>
            <section><p className="lbl">Risk result</p>
              {f.risk ? (f.risk.approved
                ? <p><span className="tick ok" aria-hidden="true">●</span> Approved. {f.risk.checks.length} checks passed{f.risk.qty ? <>, sized at <b className="mono">{f.risk.qty}</b> shares</> : null}.</p>
                : <><p><span className="tick bad" aria-hidden="true">✕</span> Blocked by {failed.length} check{failed.length === 1 ? '' : 's'}:</p><ul className="why">{failed.map((c, i) => <li key={i}><b>{c.name.replace(/_/g, ' ')}</b> {humanDetail(c.detail)}</li>)}</ul>{notEvaluated.length > 0 && <p className="muted" style={{ fontSize: 12.5 }}>Not evaluated, because no permissible size existed: {notEvaluated.map(c => c.name.replace(/_/g, ' ')).join(', ')}.</p>}</>)
                : <p className="muted">{f.decision === 'TRADE' ? 'Waiting for the risk engine.' : `Not sent to the risk engine: the decision was ${f.decision}.`}</p>}</section>
          </div>
          <ol className="ladder" aria-label="From recommendation to completed trade">{f.ladder.map(l => <li key={l.label} className={l.on ? 'on' : ''}><span className="rung" aria-hidden="true">{l.on ? '●' : '○'}</span><b>{l.label}</b><span>{l.detail}</span></li>)}</ol>
          {f.trade && f.trade.entryPrice != null && <p className="le-exec mono">{f.trade.id} · entry <Usd v={f.trade.entryPrice} />{f.trade.exitPrice != null ? <> → exit <Usd v={f.trade.exitPrice} /> · <Usd v={f.trade.pnl} signed /> ({(f.trade.returnPct ?? 0) >= 0 ? '+' : ''}{(f.trade.returnPct ?? 0).toFixed(2)}%){f.trade.thesisCorrect != null && <> · thesis {f.trade.thesisCorrect ? 'supported' : 'not supported'}</>}</> : <> · open{f.trade.deadlineAt && <> · forced exit by {fmtIST(f.trade.deadlineAt)}</>}</>}</p>}
          <a className="le-open" href={`/ops/ledger/${f.id}`}>Open the full evidence trail →</a>
        </div>
      </details>
    </li>
  );
}

export default async function Ledger({ searchParams }: { searchParams: Promise<{ d?: string }> }) {
  const { session, mode } = await requireRole('karthik', 'viewer', 'auditor');
  const { d } = await searchParams; const filter = ['TRADE', 'WATCH', 'REJECT'].includes(d ?? '') ? d! : null;
  const db = await getDb();
  const feed = await loadFeed(db, mode, { limit: 120, decision: filter });
  const counts = await db.query<any>(`SELECT decision, COUNT(*)::int AS n FROM opportunities WHERE mode=$1 GROUP BY decision`, [mode]);
  const ev = await db.one<any>(`SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE status='duplicate')::int AS dup, COUNT(*) FILTER (WHERE status='skipped')::int AS skipped, COUNT(*) FILTER (WHERE status='new')::int AS pending FROM news_events WHERE mode=$1`, [mode]);
  const n = (k: string) => counts.find((c: any) => c.decision === k)?.n ?? 0;
  return (
    <OpsShell path="/ops/ledger" mode={mode} session={session} title="Decision Ledger" sub={<>{ev?.total ?? 0} stories discovered, {ev?.dup ?? 0} duplicate{ev?.dup === 1 ? '' : 's'} merged, {ev?.skipped ?? 0} skipped as stale or irrelevant, {ev?.pending ?? 0} awaiting analysis. Every evaluated opportunity is recorded, including the ones the system declined.</>}>
      <nav className="chips" aria-label="Filter by decision">
        {([['', `All (${n('TRADE') + n('WATCH') + n('REJECT')})`], ['TRADE', `Trade (${n('TRADE')})`], ['WATCH', `Watch (${n('WATCH')})`], ['REJECT', `Reject (${n('REJECT')})`]] as const).map(([k, l]) => <a key={k} className="chip" href={k ? `/ops/ledger?d=${k}` : '/ops/ledger'} aria-current={(filter ?? '') === k}>{l}</a>)}
      </nav>
      <p className="key" aria-label="Signal path key"><span><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="4" fill="currentColor" /></svg> complete</span><span className="a"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.5" /><circle cx="7" cy="7" r="1.8" fill="currentColor" /></svg> in progress</span><span className="p"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2.2 2.2" /></svg> waiting</span><span className="dc"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><rect x="3.8" y="3.8" width="6.4" height="6.4" transform="rotate(45 7 7)" fill="none" stroke="currentColor" strokeWidth="1.5" /></svg> declined</span><span className="f"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" strokeWidth="1.5" /><path d="M5 5l4 4M9 5l-4 4" stroke="currentColor" strokeWidth="1.4" /></svg> stopped</span><span className="n"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><circle cx="7" cy="7" r="1.8" fill="currentColor" /></svg> not reached</span></p>
      {feed.length === 0 ? <div className="empty">No opportunities yet. Once news is analysed, every TRADE, WATCH and REJECT decision will be listed here with its reasoning.</div>
        : <ol className="ledger-feed">{feed.map(f => <Entry key={f.id} f={f} />)}</ol>}
    </OpsShell>
  );
}
