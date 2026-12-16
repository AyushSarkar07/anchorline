import type { Db } from './db';
import type { Mode } from './types';
import { integrationStatus } from '@/engine/context';

export const EXPECTED_JOBS = ['news_ingest', 'analysis', 'decisions', 'reconcile', 'exits', 'snapshot', 'email_ingest', 'daily_report', 'outbox', 'costs'] as const;
export const JOB_LABEL: Record<string, string> = {
  news_ingest: 'News discovery', analysis: 'AI analysis', decisions: 'Scoring · risk · orders', reconcile: 'Order reconciliation',
  exits: 'Position monitor & mandatory exits', snapshot: 'Portfolio snapshots', email_ingest: 'Email command ingestion',
  daily_report: 'Daily report', outbox: 'Outbound e-mail', costs: 'Operating-cost calculation', 'snapshot-close': 'Closing snapshot',
};

export async function jobStatus(db: Db, mode: Mode) {
  const like = mode === 'demo' ? `slot LIKE 'demo-%'` : `slot NOT LIKE 'demo-%'`;
  const rows = await db.query<any>(
    `SELECT job, MAX(finished_at) FILTER (WHERE status='ok') AS last_ok, MAX(finished_at) FILTER (WHERE status='failed') AS last_fail,
            COUNT(*) FILTER (WHERE status='ok')::int AS ok, COUNT(*) FILTER (WHERE status='failed')::int AS failed
       FROM job_runs WHERE ${like} GROUP BY job`);
  const by = Object.fromEntries(rows.map((r: any) => [r.job, r]));
  return EXPECTED_JOBS.map(j => ({
    job: j, label: JOB_LABEL[j],
    last_ok: by[j]?.last_ok ? new Date(by[j].last_ok) : null, last_fail: by[j]?.last_fail ? new Date(by[j].last_fail) : null,
    ok: by[j]?.ok ?? 0, failed: by[j]?.failed ?? 0,
  }));
}

/** Integration status as reported by the worker process (it holds the secrets); falls back to this process's env. */
export async function integrations(db?: Db) {
  let s: { alpaca: boolean; llm: boolean; mail: boolean; sec_user_agent: boolean } = integrationStatus();
  if (db) {
    const r = await db.one<any>(`SELECT detail FROM audit_events WHERE mode='live' AND action='worker.integrations' ORDER BY at DESC LIMIT 1`);
    if (r?.detail) s = { alpaca: !!r.detail.alpaca, llm: !!r.detail.llm, mail: !!r.detail.mail, sec_user_agent: !!r.detail.sec_user_agent };
  }
  return [
    { key: 'alpaca', label: 'Alpaca paper broker', on: s.alpaca, fix: 'Set ALPACA_KEY_ID and ALPACA_SECRET_KEY (paper keys only)' },
    { key: 'llm', label: 'LLM (Gemini or Anthropic API)', on: s.llm, fix: 'Set GEMINI_API_KEY or ANTHROPIC_API_KEY on the worker' },
    { key: 'mail', label: 'Mailbox (SMTP + IMAP)', on: s.mail, fix: 'Set SMTP_HOST/USER/PASS and IMAP_HOST' },
    { key: 'sec', label: 'SEC EDGAR user-agent', on: s.sec_user_agent, fix: 'Set SEC_USER_AGENT with a real contact e-mail (SEC fair-access policy)' },
  ];
}

export async function recentErrors(db: Db, mode: Mode, n = 10) {
  return db.query<any>(`SELECT at, component, message, severity FROM system_errors WHERE mode=$1 ORDER BY at DESC LIMIT $2`, [mode, n]);
}
