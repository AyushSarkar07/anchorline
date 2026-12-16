import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { FamilyAllocForm } from '@/components/FamilyAllocForm';
import { Pill } from '@/components/ui';
import { validateAllocations, FAMILY_COUNT } from '@/lib/families';
import { audit } from '@/lib/util';
export const dynamic = 'force-dynamic';

async function save(fd: FormData) {
  'use server';
  const { session, mode } = await requireRole('karthik');
  if (session.demoOnly) redirect('/ops/families?e=' + encodeURIComponent('Demo sessions cannot change real allocations.'));
  const ids = fd.getAll('id').map(String), names = fd.getAll('name').map(s => String(s).trim()), pcts = fd.getAll('pct').map(s => Number(String(s).trim()));
  const db = await getDb();
  const known = (await db.query<{ id: string }>('SELECT id FROM families')).map(r => r.id).sort();
  const err = (m: string) => redirect('/ops/families?e=' + encodeURIComponent(m));
  if (ids.length !== FAMILY_COUNT || JSON.stringify([...ids].sort()) !== JSON.stringify(known)) err(`Exactly ${FAMILY_COUNT} known family ids are required.`);
  if (pcts.some(p => !Number.isFinite(p) || p < 0 || p > 100) || names.some(n => !n)) err('Every family needs a name and a percentage between 0 and 100.');
  const rounded = pcts.map(p => Math.round(p * 1e4) / 1e4); const total = Math.round(rounded.reduce((a, b) => a + b, 0) * 1e4) / 1e4;
  if (total !== 100) err(`The percentages total ${total}%, not 100%. Nothing was saved.`);
  await db.tx(async t => { for (let i = 0; i < ids.length; i++) await t.query('UPDATE families SET name=$2, allocation_pct=$3, is_placeholder=FALSE WHERE id=$1', [ids[i], names[i], rounded[i]]); });
  await audit(db, mode, 'karthik', 'families.allocations_loaded', 'families', undefined, { total, count: ids.length });
  revalidatePath('/ops/families'); revalidatePath('/family');
  redirect('/ops/families?ok=1');
}

export default async function Families({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string }> }) {
  const { session, mode } = await requireRole('karthik');
  const { e, ok } = await searchParams; const db = await getDb();
  const rows = (await db.query<any>('SELECT id, name, allocation_pct, is_placeholder FROM families ORDER BY id')).map(r => ({ id: r.id, name: r.name, pct: Number(r.allocation_pct) }));
  const v = await validateAllocations(db);
  return (
    <OpsShell path="/ops/families" mode={mode} session={session} title="Family allocations" sub="Each family's share of the portfolio. Family dashboards, reports and reconciliation use these figures.">
      {ok && <div className="banner info" role="status">Saved. All 14 family dashboards now show these allocations as real.</div>}
      {e && <div className="banner err" role="alert">{e}</div>}
      <p><Pill kind={v.placeholder ? 'mid' : 'ok'}>{v.placeholder ? 'Placeholder' : 'Real allocations'}</Pill> {v.message}</p>
      {v.placeholder && <div className="banner demo">The values below are equal 1/14 placeholders, shown to families as <b>illustrative</b>. Enter the real ownership percentages when you have them. The total must be exactly 100%; the server rejects anything else and saves nothing.</div>}
      <FamilyAllocForm rows={rows} action={save} />
    </OpsShell>
  );
}
