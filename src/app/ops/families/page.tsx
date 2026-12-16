import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { OpsShell } from '@/components/Shell';
import { FamilyAllocForm } from '@/components/FamilyAllocForm';
import { Pill, Table, Usd } from '@/components/ui';
import { FIXED_RULES } from '@/lib/policy';
import { getFamilies, validateAllocations, saveRealAllocations, resetToIllustrative, reconcileFamilies, pctDisplay, fracLabel, FAMILY_COUNT, type Actor } from '@/lib/families';
import { fmtIST } from '@/lib/calendar';
import { verifyAllocation, VERIFY_METHOD_LABEL } from '@/lib/families';
export const dynamic = 'force-dynamic';

async function actor(): Promise<Actor> { const { session, mode } = await requireRole('karthik'); return { user: 'karthik', role: session.role, demoOnly: session.demoOnly, mode }; }

async function save(fd: FormData) {
  'use server';
  const a = await actor(); const db = await getDb();
  const ids = fd.getAll('id').map(String), names = fd.getAll('name').map(String), pcts = fd.getAll('pct').map(String);
  const r = await saveRealAllocations(db, a, ids.map((id, i) => ({ id, name: names[i] ?? '', pct: pcts[i] ?? '' })));
  revalidatePath('/ops/families'); revalidatePath('/family');
  if (!r.ok) redirect('/ops/families?e=' + encodeURIComponent(r.errors.join(' ')));
  redirect(`/ops/families?ok=${r.version}`);
}
async function confirm(fd: FormData) {
  'use server';
  const a = await actor(); const db = await getDb();
  const r = await verifyAllocation(db, { by: 'Karthik (signed in)', method: 'karthik_signoff', note: String(fd.get('basis') ?? '') }, a);
  revalidatePath('/ops/families'); revalidatePath('/family');
  if (!r.ok) redirect('/ops/families?e=' + encodeURIComponent(r.errors.join(' ')));
  redirect(`/ops/families?verified=${r.version}`);
}
async function reset() {
  'use server';
  const a = await actor(); const db = await getDb(); const r = await resetToIllustrative(db, a);
  revalidatePath('/ops/families'); revalidatePath('/family');
  if (!r.ok) redirect('/ops/families?e=' + encodeURIComponent(r.errors.join(' ')));
  redirect(`/ops/families?reset=${r.version}`);
}

export default async function Families({ searchParams }: { searchParams: Promise<{ e?: string; ok?: string; reset?: string; verified?: string }> }) {
  const { session, mode } = await requireRole('karthik');
  const { e, ok, reset: rs, verified: vf } = await searchParams; const db = await getDb();
  const [fams, st, rec] = await Promise.all([getFamilies(db), validateAllocations(db), reconcileFamilies(db, mode, FIXED_RULES.STARTING_CAPITAL)]);
  const canEdit = !session.demoOnly && mode === 'live';
  const rows = fams.map(f => ({ id: f.id, name: f.name, pct: f.placeholder ? '' : pctDisplay(f.share, 4), exact: fracLabel(f.share), shownPct: pctDisplay(f.share, 4) }));
  const upd = await db.one<any>('SELECT max(updated_at) AS t FROM families');
  return (
    <OpsShell path="/ops/families" mode={mode} session={session} title="Family allocations" sub={`How the one pooled $${FIXED_RULES.STARTING_CAPITAL.toLocaleString()} paper portfolio is split between ${FAMILY_COUNT} client families`}>
      {ok && <div className="banner info" role="status">Saved as allocation version {ok}. All {FAMILY_COUNT} family dashboards now show these figures as recorded. Confirm them below to mark them verified.</div>}
      {vf && <div className="banner info" role="status">Allocation version {vf} is confirmed and now shows as verified on every family dashboard.</div>}
      {rs && <div className="banner info" role="status">Reset to the illustrative equal split (version {rs}).</div>}
      {e && <div className="banner err" role="alert"><b>Nothing was saved.</b> {e}</div>}
      {st.placeholder
        ? <div className="banner demo" role="note"><b>ILLUSTRATIVE ALLOCATION.</b> Actual client ownership data has not been supplied, so every family is shown an equal 1/14 share ({pctDisplay(fams[0]?.share ?? { num: 1n, den: 14n }, 4)}% when rounded). The stored value is the exact fraction 1/14, so the 14 shares total exactly 100%. Family dashboards label these figures illustrative until real percentages are saved below.</div>
        : <div className="banner info" role="note">{st.verified ? <Pill kind="ok">VERIFIED ALLOCATION</Pill> : <Pill kind="mid">RECORDED ALLOCATION</Pill>} Version {st.version}, saved {upd?.t ? fmtIST(upd.t) : ''}. Total exactly 100.0000% across {FAMILY_COUNT} families.</div>}
      {!canEdit && <div className="banner warn">{session.demoOnly ? 'Demonstration sessions cannot change real allocations.' : 'Allocations can only be changed on the live pilot.'}</div>}
      <p><Pill kind={st.placeholder ? 'mid' : 'ok'}>{st.placeholder ? 'Illustrative' : 'Real'}</Pill> {st.message}</p>
      {!st.placeholder && st.ok && (
        <section aria-labelledby="confirm-h">
          <h2 id="confirm-h">Confirmation</h2>
          {st.verified
            ? <p>Confirmed by {VERIFY_METHOD_LABEL[st.verified.method] ?? st.verified.method} on {fmtIST(st.verified.at)}. Basis: {st.verified.note}</p>
            : <>
                <p className="muted" style={{ maxWidth: '70ch' }}>These figures are recorded but not yet confirmed. Confirming records who vouches for them and on what basis, and the family dashboards then say VERIFIED. You can also confirm by e-mail: the authorised address replies CONFIRM ALLOCATION. Changing any figure later creates a new version that needs confirming again.</p>
                {canEdit && <form action={confirm} className="form" style={{ maxWidth: 560 }}>
                  <label>Where did these figures come from?<input name="basis" required minLength={10} maxLength={300} placeholder="e.g. Supplied by the family office as the agreed ownership split" /></label>
                  <button type="submit">Confirm these allocations</button>
                </form>}
              </>}
        </section>
      )}
      <h2>Edit ownership</h2>
      <p className="muted" style={{ maxWidth: '70ch' }}>Enter each family's real percentage of the pooled portfolio, up to four decimals. The 14 values must total exactly 100.0000%. The Save button enables only then, and the server checks everything again: it rejects missing or duplicate families, negative or invalid numbers and a wrong total, and saves nothing on any failure.</p>
      <FamilyAllocForm rows={rows} action={save} resetAction={reset} canEdit={canEdit} illustrative={st.placeholder} />
      <h2>Reconciliation with the pooled portfolio</h2>
      <p className="muted">Shares total exactly <b className={rec.sharesExact ? 'pos' : 'neg'}>{pctDisplay(rec.shareTotal, 4)}%</b> ({rec.sharesExact ? 'exact fractions, no rounding' : 'NOT exactly 100%'}). Money is compared to half a cent. Nothing is adjusted to force a match.</p>
      <Table head={['Figure', 'Pooled portfolio', 'Sum of 14 families', 'Difference', 'Status']} right={[1, 2, 3]} empty="" tools={false} name="Reconciliation"
        rows={rec.lines.map(l => [l.label, l.pooled == null ? <span key="a" className="muted">no snapshot yet</span> : <Usd key="a" v={l.pooled} />, l.pooled == null ? 'n/a' : <Usd key="b" v={l.families} />, l.delta == null ? 'n/a' : <Usd key="c" v={l.delta} d={6} />, l.ok == null ? <Pill key="d" kind="info">waiting for data</Pill> : l.ok ? <Pill key="d" kind="ok">reconciled</Pill> : <Pill key="d" kind="bad">MISMATCH</Pill>])} />
    </OpsShell>
  );
}
