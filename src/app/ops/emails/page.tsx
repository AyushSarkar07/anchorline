import React from 'react';
import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { Table, Status, Time, Pill, KV } from '@/components/ui';
import { Node } from '@/components/SignalSpine';
import { getActivePolicy, POLICY_KEYS } from '@/lib/policy';
import { fmtIST } from '@/lib/calendar';
import type { StageState } from '@/lib/spine';
export const dynamic = 'force-dynamic';

/** How an incoming message ended, in words and in shape. */
function outcome(m: any): { word: string; state: StageState } {
  if (m.status === 'applied') return { word: m.classification === 'policy_change' ? `Accepted, policy v${m.policy_version}` : m.classification === 'allocation_confirmed' ? 'Allocation confirmed' : 'Applied', state: 'done' };
  if (m.status === 'rejected') return { word: m.classification === 'policy_change_ambiguous' ? 'Rejected: needs a clearer instruction' : m.classification === 'policy_change_conflict' ? 'Rejected: breaks a fixed rule' : 'Rejected', state: 'failed' };
  if (m.status === 'ignored_unauthorised') return { word: 'Ignored: sender not permitted', state: 'declined' };
  if (m.status === 'processed') return { word: m.classification === 'kill_switch_noop' ? 'Already in that state, no change' : 'Answered, nothing changed', state: 'done' };
  return { word: 'Waiting to be read', state: 'pending' };
}

export default async function Emails() {
  const { session, mode } = await requireRole('karthik', 'auditor');
  const db = await getDb();
  const [inbox, outbox, versions] = await Promise.all([
    db.query<any>(`SELECT * FROM emails_in WHERE mode=$1 ORDER BY received_at DESC LIMIT 50`, [mode]),
    db.query<any>(`SELECT * FROM emails_out WHERE mode=$1 ORDER BY created_at DESC LIMIT 50`, [mode]),
    db.query<any>(`SELECT * FROM policy_versions WHERE mode=$1 ORDER BY version DESC`, [mode]),
  ]);
  const active = await getActivePolicy(db, mode).catch(() => null);
  const replies = new Map<string, any[]>(); for (const o of outbox) { const k = String(o.in_reply_to_email ?? ''); if (k) replies.set(k, [...(replies.get(k) ?? []), o]); }
  const diff = (v: any, i: number) => { const prev = versions[i + 1]; if (!prev) return 'initial defaults'; return POLICY_KEYS.filter(k => JSON.stringify(v.config[k]) !== JSON.stringify(prev.config[k])).map(k => `${String(k)}: ${JSON.stringify(prev.config[k])} → ${JSON.stringify(v.config[k])}`).join('; ') || 'no field changes'; };
  const counts = { accepted: inbox.filter((m: any) => m.status === 'applied').length, rejected: inbox.filter((m: any) => m.status === 'rejected').length, ignored: inbox.filter((m: any) => m.status === 'ignored_unauthorised').length, waiting: inbox.filter((m: any) => ['received', 'pending_llm'].includes(m.status)).length };
  return (
    <OpsShell path="/ops/emails" mode={mode} session={session} title="Emails & Policy" sub={<>Active policy <b>v{active?.version ?? 'n/a'}</b>. Only <b>squad_1@pg27.mesaschool.co</b> can change conditions, and the fixed rules can never be overridden.</>}>
      <p className="mail-sum" aria-label="Summary of incoming messages"><span><b>{inbox.length}</b> received</span><span><b>{counts.accepted}</b> accepted</span><span><b>{counts.rejected}</b> rejected</span><span><b>{counts.ignored}</b> ignored</span><span><b>{counts.waiting}</b> waiting</span><span><b>{outbox.length}</b> sent</span></p>
      <div className="mail-split">
        <section aria-labelledby="inbox-h">
          <h2 id="inbox-h">Inbox</h2>
          {inbox.length === 0 ? <div className="empty">No e-mail has been received yet. Mail from the permitted address that asks for a change creates a new policy version; everything else is recorded and left alone.</div> : (
            <ol className="inbox">{inbox.map((m: any) => { const o = outcome(m); const rs = replies.get(String(m.id)) ?? []; return (
              <li key={m.id}><details>
                <summary><Node state={o.state} size={20} /><span className="ib-main"><b>{m.subject || '(no subject)'}</b><span className="ib-from">{m.from_addr}</span></span><span className="ib-out">{o.word}</span><time className="mono ib-t">{fmtIST(m.received_at)}</time></summary>
                <div className="ib-body">
                  <p className="ib-text">{String(m.body ?? '').slice(0, 900) || '(empty)'}</p>
                  <dl><dt>Sender check</dt><dd><Pill kind={m.sender_verified ? 'ok' : 'bad'}>{m.sender_verified ? 'verified' : 'rejected'}</Pill> <span className="muted">{m.verification_note}</span></dd><dt>Classified as</dt><dd>{String(m.classification ?? 'n/a').replace(/_/g, ' ')}</dd>{m.policy_version != null && <><dt>Policy</dt><dd className="mono">v{m.policy_version}</dd></>}
                    <dt>Reply</dt><dd>{rs.length ? rs.map((r: any) => <span key={r.id} className="ib-reply"><Status s={r.status} /> {r.subject}{r.sent_at ? <span className="muted"> · {fmtIST(r.sent_at)}</span> : null}</span>) : <span className="muted">no reply sent</span>}</dd></dl>
                </div></details></li>); })}</ol>)}
        </section>
        <aside aria-labelledby="pol-h">
          <h2 id="pol-h">Policy versions</h2>
          <ol className="ptl">{versions.map((v: any, i: number) => (
            <li key={v.version} className={i === 0 ? 'now' : ''}><span className="ptl-n"><Node state={i === 0 ? 'active' : 'done'} size={18} /></span>
              <div><b className="mono">v{v.version}</b>{i === 0 && <> <Pill kind="ok">active</Pill></>}<span className="ptl-when mono">{fmtIST(v.effective_from)}</span><p>{diff(v, i)}</p><span className="muted">{v.source}{v.requested_by ? ` · ${v.requested_by}` : ''}{v.note ? ` · ${v.note}` : ''}</span></div></li>))}</ol>
        </aside>
      </div>
      <h2>Sent</h2>
      <Table head={['Created', 'Type', 'To', 'Subject', 'Status', 'Attempts', 'Delivered']} right={[5]} empty="Nothing sent yet. The daily report is sent 30 minutes before every US open, even on a quiet day."
        rows={outbox.map((m: any) => [<Time key="a" d={m.created_at} />, m.kind.replace(/-\d+$/, ''), m.to_addr, m.subject, <Status key="b" s={m.status} />, <span key="c" className="num">{m.attempts}</span>, m.sent_at ? <Time key="d" d={m.sent_at} /> : 'n/a'])} />
      <details className="cfg"><summary><h2 style={{ display: 'inline' }}>Active configuration</h2></summary>
        {active ? <KV rows={POLICY_KEYS.map(k => [String(k), <code key={String(k)}>{JSON.stringify(active.config[k])}</code>] as [string, React.ReactNode])} /> : <div className="muted">No policy loaded.</div>}</details>
    </OpsShell>
  );
}
