import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { Table, Time, Status, Pill, KV } from '@/components/ui';
import { getActivePolicy, POLICY_KEYS } from '@/lib/policy';
export const dynamic = 'force-dynamic';

export default async function Emails() {
  const { session, mode } = await requireRole('karthik', 'auditor');
  const db = await getDb();
  const [inbox, outbox, versions] = await Promise.all([
    db.query<any>(`SELECT * FROM emails_in WHERE mode=$1 ORDER BY received_at DESC LIMIT 50`, [mode]),
    db.query<any>(`SELECT * FROM emails_out WHERE mode=$1 ORDER BY created_at DESC LIMIT 50`, [mode]),
    db.query<any>(`SELECT * FROM policy_versions WHERE mode=$1 ORDER BY version DESC`, [mode]),
  ]);
  const active = await getActivePolicy(db, mode).catch(() => null);
  const diff = (v: any, i: number) => { const prev = versions[i + 1]; if (!prev) return 'initial defaults'; return POLICY_KEYS.filter(k => JSON.stringify(v.config[k]) !== JSON.stringify(prev.config[k])).map(k => `${String(k)}: ${JSON.stringify(prev.config[k])} → ${JSON.stringify(v.config[k])}`).join('; ') || 'no field changes'; };
  return (
    <OpsShell path="/ops/emails" mode={mode} session={session} title="Emails & Policy" sub={<>Active policy <b>v{active?.version ?? 'n/a'}</b> · only <b>squad_1@pg27.mesaschool.co</b> can change conditions · fixed rules can never be overridden</>}>
      <h2>Policy-change history</h2>
      <Table head={['Version', 'Effective from', 'Source', 'Requested by', 'Changes', 'Note']} empty="No policy recorded." rows={versions.map((v: any, i: number) => [<b key="a" className="num">v{v.version}{i === 0 && <> <Pill kind="ok">active</Pill></>}</b>, <Time key="b" d={v.effective_from} />, v.source, v.requested_by, diff(v, i), <span key="c" className="muted">{v.note}</span>])} />
      <h2>Incoming messages</h2>
      <Table head={['Received', 'From', 'Subject', 'Sender check', 'Classification', 'Result', 'Policy']} empty="No e-mail has been received yet. Mail from the permitted address that asks for a change creates a new policy version; everything else is recorded and left alone."
        rows={inbox.map((m: any) => [<Time key="a" d={m.received_at} />, m.from_addr, <span key="b"><b>{m.subject}</b><div className="muted" style={{ fontSize: 12, maxWidth: 380 }}>{String(m.body ?? '').slice(0, 160)}</div></span>, <span key="c"><Pill kind={m.sender_verified ? 'ok' : 'bad'}>{m.sender_verified ? 'verified' : 'rejected'}</Pill><div className="muted" style={{ fontSize: 11 }}>{m.verification_note}</div></span>, m.classification?.replace(/_/g, ' ') ?? 'n/a', <Status key="d" s={m.status} />, m.policy_version ? <b key="e" className="num">v{m.policy_version}</b> : 'n/a'])} />
      <h2>Outgoing messages</h2>
      <Table head={['Created', 'Type', 'To', 'Subject', 'Status', 'Attempts', 'Delivered', 'Last error']} right={[5]} empty="Nothing sent yet. The daily report is sent 30 minutes before every US open, even on a quiet day."
        rows={outbox.map((m: any) => [<Time key="a" d={m.created_at} />, m.kind.replace(/-\d+$/, ''), m.to_addr, m.subject, <Status key="b" s={m.status} />, <span key="c" className="num">{m.attempts}</span>, m.sent_at ? <Time key="d" d={m.sent_at} /> : 'n/a', <span key="e" className="neg">{m.last_error ?? ''}</span>])} />
      <h2>Active configuration</h2>
      {active ? <KV rows={POLICY_KEYS.map(k => [String(k), <code key={String(k)}>{JSON.stringify(active.config[k])}</code>] as [string, React.ReactNode])} /> : <div className="muted">No policy loaded.</div>}
    </OpsShell>
  );
}
