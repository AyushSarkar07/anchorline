import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { Table, Time, Status, Pill } from '@/components/ui';
import { jobStatus, recentErrors, integrations } from '@/lib/webdata';
import { pilotSessions } from '@/lib/metrics';
import { allocationHistory } from '@/lib/families';
export const dynamic = 'force-dynamic';
const summarise = (d: any) => { if (!d || typeof d !== 'object') return 'n/a'; const s = Object.entries(d).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`).join(' · '); return s.length > 180 ? s.slice(0, 180) + '…' : s || 'n/a'; };

export default async function Activity() {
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
  return (
    <OpsShell path="/ops/activity" mode={mode} session={session} title="System Activity" sub="What the system did, what it skipped, and why">
      {mode === 'demo' && <div className="banner demo">The demo replay is driven by a script, not the scheduler, so the scheduler panels below are empty in DEMO mode. The audit trail is real output of the same engine.</div>}
      <h2>Pilot sessions</h2>
      <Table head={['US session (ET date)', 'Coverage']} empty="" rows={sessions.map(s => [s.date, s.state === 'missed' ? <Pill key="a" kind="bad">missed: system was not yet running; not backfilled</Pill> : s.state === 'covered' ? <Pill key="a" kind="ok">covered</Pill> : s.state === 'today' ? <Pill key="a" kind="info">today</Pill> : <Pill key="a" kind="mid">upcoming</Pill>])} />
      <h2>Scheduled workflows</h2>
      <Table head={['Workflow', 'Last success', 'Last failure', 'OK runs', 'Failed runs']} right={[3, 4]} empty="" rows={jobs.map(j => [j.label, j.last_ok ? <Time key="a" d={j.last_ok} /> : <span key="a" className="muted">never</span>, j.last_fail ? <Time key="b" d={j.last_fail} /> : 'n/a', <span className="num" key="c">{j.ok}</span>, <span key="d" className={`num ${j.failed ? 'neg' : ''}`}>{j.failed}</span>])} />
      <h2>Integrations</h2>
      <ul>{(await integrations(db)).map(i => <li key={i.key}><Pill kind={i.on ? 'ok' : 'bad'}>{i.on ? 'configured' : 'missing'}</Pill> {i.label}{!i.on && <span className="muted">: {i.fix}</span>}</li>)}</ul>
      <h2>Operational log: recent job runs</h2>
      <Table head={['Started', 'Job', 'Status', 'Detail / reason']} empty="No scheduled runs recorded yet." rows={runs.map((r: any) => [<Time key="a" d={r.started_at} />, r.job, <Status key="b" s={r.status} />, <span key="c" className={r.error ? 'neg' : 'muted'} style={{ fontSize: 12 }}>{r.error ?? summarise(r.detail)}</span>])} />
      <h2>Audit trail</h2>
      <div className="scroll-y"><Table head={['When', 'Actor', 'Action', 'Entity', 'Detail']} empty="No audit events yet." rows={audit.map((a: any) => [<Time key="a" d={a.at} />, a.actor, a.action, `${a.entity ?? ''} ${a.entity_id ?? ''}`, <span key="b" className="muted" style={{ fontSize: 12 }}>{summarise(a.detail)}</span>])} /></div>
      <h2>Family allocation history</h2>
      <Table head={['When', 'Version', 'By', 'Result', 'What changed']} empty="No allocation change has been attempted yet." name="Family allocation history"
        rows={alloc.map((h: any) => { const before: any[] = h.before ?? [], after: any[] = h.after ?? []; const changes = after.map(a => { const b = before.find(x => x.id === a.id); return b && (b.name !== a.name || b.num !== a.num || b.den !== a.den) ? `${a.id}: ${b.name} ${b.pct}% → ${a.name} ${a.pct}%` : null; }).filter(Boolean) as string[];
          return [<Time key="a" d={h.at} />, h.version ? <b key="b" className="num">v{h.version}</b> : 'n/a', `${h.actor} (${h.actor_role ?? 'n/a'})`, h.success ? <Pill key="c" kind="ok">{h.kind === 'reset' ? 'reset' : 'saved'}</Pill> : <Pill key="c" kind="bad">failed</Pill>, h.success ? (changes.length ? <span key="d" style={{ fontSize: 12 }}>{changes.length} changed. {changes.slice(0, 3).join('; ')}{changes.length > 3 ? '…' : ''}</span> : 'no field changed') : <span key="d" className="neg" style={{ fontSize: 12 }}>{h.error}</span>]; })} />
      <h2>Errors &amp; exceptions</h2>
      <Table head={['When', 'Severity', 'Component', 'Message']} empty="No errors recorded." rows={errs.map((e: any) => [<Time key="a" d={e.at} />, <Pill key="b" kind={e.severity === 'warn' ? 'mid' : 'bad'}>{e.severity}</Pill>, e.component, String(e.message).slice(0, 220)])} />
    </OpsShell>
  );
}
