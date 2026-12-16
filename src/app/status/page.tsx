import { getDb } from '@/lib/db';
import { jobStatus, integrations } from '@/lib/webdata';
import { complianceProof } from '@/lib/compliance';
import { fmtIST } from '@/lib/calendar';
export const dynamic = 'force-dynamic';
export const metadata = { title: 'System status: ANCHORLINE' };

/** Public and data-light on purpose: shows whether the machinery is running, never a portfolio figure, address or e-mail. */
export default async function Status() {
  let body: React.ReactNode;
  try {
    const db = await Promise.race([getDb(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('db timeout')), 4000))]); const now = new Date();
    const [jobs, ints, proof, last, report] = await Promise.race([Promise.all([
      jobStatus(db, 'live'), integrations(db), complianceProof(db, 'live', now),
      db.one<any>(`SELECT MAX(finished_at) AS t FROM job_runs WHERE status='ok' AND slot NOT LIKE 'demo-%'`),
      db.one<any>(`SELECT MAX(created_at) AS t FROM emails_out WHERE mode='live' AND kind='daily-report' AND status='sent'`),
    ]), new Promise<never>((_, rej) => setTimeout(() => rej(new Error('query timeout')), 6000))]);
    const age = last?.t ? Math.round((now.getTime() - new Date(last.t).getTime()) / 60000) : null;
    const running = age !== null && age <= 12;
    body = (<>
      <div className={`banner ${running ? 'info' : 'warn'}`} role="status"><b>{running ? 'Running.' : age === null ? 'No completed cycle yet.' : 'Late.'}</b> {age === null ? '' : `The last completed cycle finished ${age} minute${age === 1 ? '' : 's'} ago.`} The scheduler wakes every few minutes; outside US market hours it still checks news, e-mail and the open positions.</div>
      <h2>Latest records</h2>
      <ul>
        <li>Last completed cycle: {last?.t ? fmtIST(last.t) : 'none yet'}</li>
        <li>Last daily report sent: {report?.t ? fmtIST(report.t) : 'none yet'}</li>
        <li>Latest portfolio snapshot: {proof.asOf ? fmtIST(proof.asOf) : 'none yet'} ({proof.snapshots} stored)</li>
      </ul>
      <h2>Fixed rules, re-checked from the records</h2>
      <p>{proof.passing} of {proof.checks.length} hold, now and in every stored snapshot. The figures behind this are on the Risk Monitor.</p>
      <ul>{proof.checks.map(c => <li key={c.key}><b>{c.ok ? 'Holds' : 'BREACH'}</b>: {c.label}</li>)}</ul>
      <h2>Jobs</h2>
      <table><thead><tr><th scope="col">Job</th><th scope="col">Last success</th><th scope="col">Runs OK</th><th scope="col">Failed</th></tr></thead>
        <tbody>{jobs.map(j => <tr key={j.job}><td>{j.label}</td><td>{j.last_ok ? fmtIST(j.last_ok) : 'not yet'}</td><td className="r num">{j.ok}</td><td className="r num">{j.failed}</td></tr>)}</tbody></table>
      <h2>Connections</h2>
      <ul>{ints.map(i => <li key={i.key}><b>{i.on ? 'Connected' : 'Not connected'}</b>: {i.label}</li>)}</ul>
    </>);
  } catch {
    body = <div className="banner warn" role="alert">The status check could not reach the database just now. Reload in a minute.</div>;
  }
  return (
    <div className="land">
      <header className="land-nav"><a href="/" className="brand" style={{ textDecoration: 'none' }}><span className="anchor">⚓</span>ANCHORLINE</a><nav aria-label="Primary"><a href="/">Home</a><a href="/verify">Verify a trade</a><a href="/tutorial">Tutorial</a></nav></header>
      <main id="main" className="land-sec" style={{ borderTop: 0 }}>
        <h1 style={{ fontSize: 'clamp(30px,4vw,48px)', color: '#fff', fontWeight: 500, maxWidth: '20ch' }}>System status</h1>
        <p>Whether the system is running, and whether every fixed rule still holds. No portfolio figures or e-mail contents appear here.</p>
        {body}
      </main>
      <footer className="land-foot"><span>ANCHORLINE · The Signal Ledger</span><span>Paper trading only. No real money is traded.</span></footer>
    </div>
  );
}
