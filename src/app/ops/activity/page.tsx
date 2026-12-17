import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { Table, Time, Status, Pill } from '@/components/ui';
import { fmtIST } from '@/lib/calendar';
import { jobStatus, recentErrors, integrations } from '@/lib/webdata';
import { pilotSessions } from '@/lib/metrics';
import { allocationHistory } from '@/lib/families';
export const dynamic = 'force-dynamic';
const summarise = (d: any) => { if (!d || typeof d !== 'object') return 'n/a'; const s = Object.entries(d).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · '); return s.length > 180 ? s.slice(0, 180) + '…' : s || 'n/a'; };

export default async function Activity({ searchParams }: { searchParams: Promise<{ k?: string }> }) {
  const { k } = await searchParams; const kind = ['runs', 'audit', 'errors'].includes(k ?? '') ? k! : 'all';
  const { session, mode } = await requireRole('karthik', 'auditor');
  const db = await getDb(); const now = new Date();
  const like = mode === 'demo' ? `slot LIKE 'demo-%'` : `slot NOT LIKE 'demo-%'`;
  const alloc = await allocationHistory(db, 30);
  const [jobs, runs, audit, errs, sessions] = await Promise.all([
    jobStatus(db, mode),
    db.query<any>(`SELECT job, status, started_at, finished_at, error, detail FROM job_runs WHERE ${like} ORDER BY started_at DESC LIMIT 40`),
    db.query<any>(`SELECT at, actor, action, entity, entity_id, detail FROM audit_events WHERE mode=$1 ORDER BY at DESC LIMIT 60`, [mode]),
    recentErrors(db, mode, 25), pilotSessions(db, mode, now),
  ]);
  const events = [
    ...(kind === 'all' || kind === 'runs' ? runs.map((r: any) => ({ at: r.started_at, kind: 'Workflow', title: r.job, status: r.status, tone: r.status === 'failed' ? 'bad' : 'ok', detail: r.error ?? summarise(r.detail) })) : []),
    ...(kind === 'all' || kind === 'audit' ? audit.map((a: any) => ({ at: a.at, kind: 'Audit', title: a.action, status: 'recorded', tone: 'ok', detail: `${a.actor}${a.entity ? ` · ${a.entity} ${a.entity_id ?? ''}` : ''}` })) : []),
    ...(kind === 'all' || kind === 'errors' ? errs.map((e: any) => ({ at: e.at, kind: 'Error', title: e.component, status: e.severity, tone: e.severity === 'warn' ? 'warn' : 'bad', detail: String(e.message).slice(0, 220) })) : []),
  ].sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime()).slice(0, 120);
  return (
    <OpsShell path="/ops/activity" mode={mode} session={session} title="System Activity" sub="What the system did, what it skipped, and why">
      {mode === 'demo' && <div className="banner demo">The demo replay is driven by a script, not the scheduler, so the scheduler panels below are empty in DEMO mode. The audit trail is real output of the same engine.</div>}
      <h2>Pilot sessions</h2>
      <Table head={['US session (ET date)', 'Coverage']} empty="" rows={sessions.map(s => [s.date, s.state === 'missed' ? <Pill key="a" kind="bad">not running yet</Pill> : s.state === 'covered' ? <Pill key="a" kind="ok">covered</Pill> : s.state === 'today' ? <Pill key="a" kind="info">today</Pill> : <Pill key="a" kind="mid">upcoming</Pill>])} />
      <h2>Scheduled workflows</h2>
      <Table head={['Workflow', 'Last success', 'Last failure', 'OK runs', 'Failed runs']} right={[3, 4]} empty="" rows={jobs.map(j => [j.label, j.last_ok ? <Time key="a" d={j.last_ok} /> : <span key="a" className="muted">never</span>, j.last_fail ? <Time key="b" d={j.last_fail} /> : 'n/a', <span className="num" key="c">{j.ok}</span>, <span key="d" className={`num ${j.failed ? 'neg' : ''}`}>{j.failed}</span>])} />
      <h2>Integrations</h2>
      <ul>{(await integrations(db)).map(i => <li key={i.key}><Pill kind={i.on ? 'ok' : 'bad'}>{i.on ? 'configured' : 'missing'}</Pill> {i.label}{!i.on && <span className="muted">: {i.fix}</span>}</li>)}</ul>
      <h2>Event log</h2>
      <nav className="chips" aria-label="Filter the event log">{([['all', 'Everything'], ['runs', 'Workflow runs'], ['audit', 'Audit trail'], ['errors', 'Errors']] as const).map(([v, l]) => <a key={v} className="chip" href={v === 'all' ? '/ops/activity' : `/ops/activity?k=${v}`} aria-current={kind === v}>{l}</a>)}</nav>
      {events.length === 0 ? <div className="empty">No events recorded for this filter.</div> : <ol className="evlog">{events.map((e, i) => <li key={i} className={`ev-${e.tone}`}><time className="mono">{fmtIST(e.at)}</time><span className="ev-kind"><i aria-hidden="true">{e.kind === 'Error' ? '✕' : e.kind === 'Audit' ? '◇' : '●'}</i> {e.kind}</span><b>{e.title}</b><span className="ev-st">{e.status}</span><span className="ev-d">{e.detail}</span></li>)}</ol>}
      <h2>Family allocation history</h2>
      <Table head={['When', 'Version', 'By', 'Result', 'What changed']} empty="No allocation change has been attempted yet." name="Family allocation history"
        rows={alloc.map((h: any) => { const before: any[] = h.before ?? [], after: any[] = h.after ?? []; const changes = after.map(a => { const b = before.find(x => x.id === a.id); return b && (b.name !== a.name || b.num !== a.num || b.den !== a.den) ? `${a.id}: ${b.name} ${b.pct}% → ${a.name} ${a.pct}%` : null; }).filter(Boolean) as string[];
          return [<Time key="a" d={h.at} />, h.version ? <b key="b" className="num">v{h.version}</b> : 'n/a', `${h.actor} (${h.actor_role ?? 'n/a'})`, h.success ? <Pill key="c" kind="ok">{h.kind === 'reset' ? 'reset' : 'saved'}</Pill> : <Pill key="c" kind="bad">failed</Pill>, h.success ? (changes.length ? <span key="d" style={{ fontSize: 12 }}>{changes.length} changed. {changes.slice(0, 3).join('; ')}{changes.length > 3 ? '…' : ''}</span> : 'no field changed') : <span key="d" className="neg" style={{ fontSize: 12 }}>{h.error}</span>]; })} />
    </OpsShell>
  );
}
