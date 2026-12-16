import { NextResponse } from 'next/server';
import { getDb } from '@/lib/db';
import { integrationStatus } from '@/engine/context';
export const dynamic = 'force-dynamic';
/** Public liveness check: integration flags + last successful run per workflow. No portfolio data, no secrets. */
export async function GET() {
  try {
    const db = await getDb();
    const jobs = await db.query<{ job: string; at: Date }>(`SELECT job, MAX(finished_at) AS at FROM job_runs WHERE status='ok' AND slot NOT LIKE 'demo-%' GROUP BY job ORDER BY job`);
    return NextResponse.json({ ok: true, database: db.kind, integrations: integrationStatus(), last_success: Object.fromEntries(jobs.map(j => [j.job, j.at])) });
  } catch (e) { return NextResponse.json({ ok: false, error: 'database unavailable' }, { status: 503 }); }
}
