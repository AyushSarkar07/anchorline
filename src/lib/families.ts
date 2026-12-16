import type { Db } from './db';
import type { Mode } from './types';

/**
 * Family ownership of the ONE pooled portfolio.
 *
 * A family's share is an exact fraction (share_num / share_den). Illustrative shares are 1/14 each, which total exactly 1;
 * real shares are entered with up to four decimals and stored as units / 1,000,000. All reconciliation of shares uses
 * BigInt rational arithmetic, never floating point, and nothing is ever "adjusted" to force a total.
 */
export const FAMILY_COUNT = 14;
export const FAMILY_IDS = Array.from({ length: FAMILY_COUNT }, (_, i) => `fam-${String(i + 1).padStart(2, '0')}`);
export const UNITS_PER_WHOLE = 1_000_000n; // 100.0000% = 1,000,000 units of 0.0001%

// ---------- exact fractions ----------
export interface Frac { num: bigint; den: bigint }
const gcd = (a: bigint, b: bigint): bigint => (b === 0n ? (a < 0n ? -a : a) : gcd(b, a % b));
export const frac = (num: bigint | number, den: bigint | number): Frac => { const n = BigInt(num), d = BigInt(den); const g = gcd(n, d) || 1n; return { num: n / g, den: d / g }; };
export const addFrac = (a: Frac, b: Frac): Frac => frac(a.num * b.den + b.num * a.den, a.den * b.den);
export const sumFrac = (xs: Frac[]) => xs.reduce(addFrac, frac(0, 1));
export const isWhole = (f: Frac) => f.num === f.den;
export const fracToNumber = (f: Frac) => Number(f.num) / Number(f.den);
export const fracLabel = (f: Frac) => `${f.num}/${f.den}`;
/** Percentage for display only (rounded). The stored value is the exact fraction. */
export const pctDisplay = (f: Frac, decimals = 4) => (fracToNumber(f) * 100).toFixed(decimals);
export const ILLUSTRATIVE_SHARE: Frac = frac(1, FAMILY_COUNT);

// ---------- input validation (used by the server action AND the form) ----------
const PCT_RE = /^\d{1,3}(?:\.\d{1,4})?$/;
/** "12.5" -> 125000n units (0.0001% each). Returns null for anything that is not a plain non-negative decimal with <= 4 places. */
export function parsePercentUnits(input: string): bigint | null {
  const s = String(input ?? '').trim(); if (!PCT_RE.test(s)) return null;
  const [i, f = ''] = s.split('.'); const units = BigInt(i) * 10_000n + BigInt(f.padEnd(4, '0'));
  return units > UNITS_PER_WHOLE ? null : units;
}
export interface AllocationRowInput { id: string; name: string; pct: string }
export type AllocationValidation = { ok: true; rows: { id: string; name: string; units: bigint }[]; total: bigint } | { ok: false; errors: string[] };

export function validateAllocationInput(rows: AllocationRowInput[], knownIds: string[] = FAMILY_IDS): AllocationValidation {
  const errors: string[] = [];
  if (rows.length !== FAMILY_COUNT) errors.push(`Exactly ${FAMILY_COUNT} family records are required; received ${rows.length}.`);
  const seen = new Set<string>(); const dup = new Set<string>();
  for (const r of rows) { if (seen.has(r.id)) dup.add(r.id); seen.add(r.id); }
  if (dup.size) errors.push(`Duplicate family ids: ${[...dup].join(', ')}.`);
  const unknown = [...seen].filter(id => !knownIds.includes(id)); if (unknown.length) errors.push(`Unknown family ids: ${unknown.join(', ')}.`);
  const missing = knownIds.filter(id => !seen.has(id)); if (missing.length) errors.push(`Missing families: ${missing.join(', ')}.`);
  let total = 0n; const parsed: { id: string; name: string; units: bigint }[] = [];
  for (const r of rows) {
    const name = String(r.name ?? '').trim();
    if (!name) errors.push(`${r.id}: a display name is required.`); else if (name.length > 80) errors.push(`${r.id}: the name is longer than 80 characters.`);
    const u = parsePercentUnits(r.pct);
    if (u === null) errors.push(`${r.id}: "${String(r.pct).slice(0, 20)}" is not a valid percentage (0 to 100, up to 4 decimals, no negatives).`);
    else { total += u; parsed.push({ id: r.id, name, units: u }); }
  }
  if (errors.length === 0 && total !== UNITS_PER_WHOLE) errors.push(`The percentages total ${(Number(total) / 10_000).toFixed(4)}%, not exactly 100.0000%.`);
  else if (errors.length > 0 && parsed.length === rows.length && total !== UNITS_PER_WHOLE) errors.push(`The percentages total ${(Number(total) / 10_000).toFixed(4)}%, not exactly 100.0000%.`);
  return errors.length ? { ok: false, errors } : { ok: true, rows: parsed, total };
}

// ---------- authorisation ----------
export interface Actor { user: string; role: string; demoOnly: boolean; mode: Mode }
/** Only an authenticated Karthik session on LIVE data can change real allocations. */
export function canEditAllocations(a: Actor): { ok: boolean; reason?: string } {
  if (a.demoOnly) return { ok: false, reason: 'Demonstration sessions cannot change real allocations.' };
  if (a.mode !== 'live') return { ok: false, reason: 'Real allocations can only be changed on the live pilot, not in demo mode.' };
  if (a.role !== 'karthik') return { ok: false, reason: 'Only Karthik can change family allocations.' };
  return { ok: true };
}

// ---------- storage ----------
export interface FamilyRow { id: string; name: string; share: Frac; placeholder: boolean; version: number }
export async function getFamilies(db: Db): Promise<FamilyRow[]> {
  const rows = await db.query<any>('SELECT id, name, share_num, share_den, is_placeholder, version FROM families ORDER BY id');
  return rows.map(r => ({ id: r.id, name: r.name, share: frac(Number(r.share_num), Number(r.share_den)), placeholder: !!r.is_placeholder, version: Number(r.version) }));
}

export async function ensureFamilies(db: Db) {
  const n = await db.one<{ n: number }>('SELECT count(*)::int AS n FROM families');
  if (n && n.n > 0) return;
  for (const id of FAMILY_IDS) await db.query(`INSERT INTO families(id, name, allocation_pct, is_placeholder, share_num, share_den, version) VALUES ($1,$2,$3,TRUE,1,$4,0)`, [id, `Family ${id.slice(4)}`, 100 / FAMILY_COUNT, FAMILY_COUNT]);
}

export interface Verification { version: number; at: Date; by: string; method: string; note: string }
export const VERIFY_METHOD_LABEL: Record<string, string> = { operator_statement: 'the operator', karthik_signoff: 'Karthik', email_confirmation: 'e-mail from the authorised address' };
/** The sign-off for this exact allocation version, or null. A newer version never inherits an older sign-off. */
export async function getVerification(db: Db, version: number): Promise<Verification | null> {
  const r = await db.one<any>('SELECT version, at, verified_by, method, source_note FROM family_allocation_verifications WHERE version=$1', [version]);
  return r ? { version: Number(r.version), at: new Date(r.at), by: r.verified_by, method: r.method, note: r.source_note } : null;
}
export interface AllocationStatus { ok: boolean; total: Frac; totalLabel: string; placeholder: boolean; version: number; count: number; message: string; verified: Verification | null }
export async function validateAllocations(db: Db): Promise<AllocationStatus> {
  const fams = await getFamilies(db); const total = sumFrac(fams.map(f => f.share));
  const placeholder = fams.length === 0 || fams.some(f => f.placeholder); const ok = fams.length === FAMILY_COUNT && isWhole(total);
  const version = Math.max(0, ...fams.map(f => f.version));
  const verified = ok && !placeholder ? await getVerification(db, version) : null;
  const message = !fams.length ? 'No family allocations configured' : !ok ? `Allocations total ${pctDisplay(total, 4)}% across ${fams.length} families (must be exactly 100% across ${FAMILY_COUNT})`
    : placeholder ? 'ILLUSTRATIVE: equal 1/14 shares. Actual client ownership data has not been supplied.' : verified ? `Verified allocations (version ${version}): 14 families, total exactly 100%, confirmed by ${VERIFY_METHOD_LABEL[verified.method] ?? verified.method}` : `Recorded allocations (version ${version}): 14 families, total exactly 100%, awaiting confirmation`;
  return { ok, total, totalLabel: `${pctDisplay(total, 4)}%`, placeholder, version, count: fams.length, message, verified };
}

type Snapshot = { id: string; name: string; num: string; den: string; pct: string; placeholder: boolean }[];
const snap = (fams: FamilyRow[]): Snapshot => fams.map(f => ({ id: f.id, name: f.name, num: String(f.share.num), den: String(f.share.den), pct: pctDisplay(f.share, 4), placeholder: f.placeholder }));

async function logAttempt(db: Db, a: { version: number | null; actor: string; role: string; kind: 'save' | 'reset' | 'rejected'; success: boolean; error?: string; before?: Snapshot; after?: Snapshot }) {
  await db.query(`INSERT INTO family_allocation_log(version, actor, actor_role, kind, success, error, before, after) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [a.version, a.actor, a.role, a.kind, a.success, a.error ?? null, a.before ? JSON.stringify(a.before) : null, a.after ? JSON.stringify(a.after) : null]);
}

/** Write all 14 rows in ONE transaction. Any failure rolls everything back, so a partial save is impossible. */
export async function applyAllocations(db: Db, rows: { id: string; name: string; num: bigint; den: bigint; placeholder: boolean }[], meta: { actor: string; role: string; kind: 'save' | 'reset' }): Promise<number> {
  return db.tx(async t => {
    const before = await getFamilies(t);
    const cur = (await t.one<{ v: number }>('SELECT COALESCE(max(version),0)::int AS v FROM families'))?.v ?? 0; const version = cur + 1;
    for (const r of rows) {
      const upd = await t.query<{ id: string }>(`UPDATE families SET name=$2, share_num=$3, share_den=$4, allocation_pct=$5, is_placeholder=$6, version=$7, updated_at=now() WHERE id=$1 RETURNING id`,
        [r.id, r.name, String(r.num), String(r.den), (Number(r.num) / Number(r.den)) * 100, r.placeholder, version]);
      if (upd.length !== 1) throw new Error(`Family ${r.id} does not exist; nothing was saved.`);
    }
    const after = await getFamilies(t);
    await logAttempt(t, { version, actor: meta.actor, role: meta.role, kind: meta.kind, success: true, before: snap(before), after: snap(after) });
    await t.query(`INSERT INTO audit_events(mode, actor, action, entity, entity_id, detail) VALUES ('live',$1,$2,'families',$3,$4)`, [meta.actor, `families.${meta.kind === 'reset' ? 'reset_to_illustrative' : 'allocations_saved'}`, String(version), JSON.stringify({ version, total: pctDisplay(sumFrac(after.map(f => f.share)), 4) })]);
    return version;
  });
}

export type VerifyResult = { ok: true; version: number } | { ok: false; errors: string[] };
/**
 * Confirms the CURRENT allocation version. It refuses placeholders, an invalid total, a missing basis, and anyone who is not
 * allowed to change allocations (or, for the e-mail route, a sender the caller has already authenticated).
 */
export async function verifyAllocation(db: Db, who: { by: string; method: 'operator_statement' | 'karthik_signoff' | 'email_confirmation'; note: string; emailId?: number | null }, actor?: Actor): Promise<VerifyResult> {
  const errors: string[] = [];
  if (actor) { const auth = canEditAllocations(actor); if (!auth.ok) errors.push(auth.reason!); }
  const st = await validateAllocations(db);
  if (!st.ok) errors.push(`The allocations are not valid (${st.message}).`);
  if (st.placeholder) errors.push('These are illustrative placeholders, so there is nothing real to confirm yet.');
  if (who.note.trim().length < 10) errors.push('Say where the figures came from (at least a short sentence).');
  if (errors.length) return { ok: false, errors };
  const exists = await getVerification(db, st.version); if (exists) return { ok: true, version: st.version }; // already confirmed; changes nothing
  await db.tx(async t => {
    const ins = await t.query<{ id: number }>(`INSERT INTO family_allocation_verifications(version, verified_by, method, source_note, email_id) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (version) DO NOTHING RETURNING id`, [st.version, who.by, who.method, who.note.trim().slice(0, 500), who.emailId ?? null]);
    if (ins.length === 0) return; // someone confirmed at the same moment; nothing more to do
    await t.query(`INSERT INTO audit_events(mode, actor, action, entity, entity_id, detail) VALUES ('live',$1,'families.allocation_verified','families',$2,$3)`, [who.by, String(st.version), JSON.stringify({ method: who.method, note: who.note.trim().slice(0, 200), total: pctDisplay(st.total, 4) })]);
  });
  return { ok: true, version: st.version };
}

export type SaveResult = { ok: true; version: number } | { ok: false; errors: string[] };
export async function saveRealAllocations(db: Db, actor: Actor, rows: AllocationRowInput[]): Promise<SaveResult> {
  const fail = async (errors: string[]): Promise<SaveResult> => { await logAttempt(db, { version: null, actor: actor.user, role: actor.role, kind: 'rejected', success: false, error: errors.join(' | ').slice(0, 900), before: snap(await getFamilies(db)) }).catch(() => {}); return { ok: false, errors }; };
  const auth = canEditAllocations(actor); if (!auth.ok) return fail([auth.reason!]);
  const known = (await getFamilies(db)).map(f => f.id);
  const v = validateAllocationInput(rows, known.length === FAMILY_COUNT ? known : FAMILY_IDS); if (!v.ok) return fail(v.errors);
  try { const version = await applyAllocations(db, v.rows.map(r => ({ id: r.id, name: r.name, num: r.units, den: UNITS_PER_WHOLE, placeholder: false })), { actor: actor.user, role: actor.role, kind: 'save' }); return { ok: true, version }; }
  catch (e) { return fail([`The save failed and was rolled back: ${String((e as Error).message).slice(0, 200)}`]); }
}

export async function resetToIllustrative(db: Db, actor: Actor): Promise<SaveResult> {
  const auth = canEditAllocations(actor);
  if (!auth.ok) { await logAttempt(db, { version: null, actor: actor.user, role: actor.role, kind: 'rejected', success: false, error: auth.reason }).catch(() => {}); return { ok: false, errors: [auth.reason!] }; }
  try { const version = await applyAllocations(db, FAMILY_IDS.map(id => ({ id, name: `Family ${id.slice(4)}`, num: 1n, den: BigInt(FAMILY_COUNT), placeholder: true })), { actor: actor.user, role: actor.role, kind: 'reset' }); return { ok: true, version }; }
  catch (e) { return { ok: false, errors: [String((e as Error).message).slice(0, 200)] }; }
}

export async function allocationHistory(db: Db, limit = 30) {
  return db.query<any>('SELECT id, version, at, actor, actor_role, kind, success, error, before, after FROM family_allocation_log ORDER BY at DESC, id DESC LIMIT $1', [limit]);
}

// ---------- family figures: the SAME pooled portfolio scaled by each share ----------
export interface Pool { starting: number; equity: number | null; realised: number; unrealised: number | null; positions: { symbol: string; market_value: number }[]; curve: { at: Date; equity: number }[]; hasSnapshot: boolean }
export async function loadPool(db: Db, mode: Mode, starting: number): Promise<Pool> {
  const snap = await db.one<any>('SELECT * FROM portfolio_snapshots WHERE mode=$1 ORDER BY at DESC LIMIT 1', [mode]);
  const closed = await db.one<any>(`SELECT COALESCE(SUM(realised_pnl),0) AS v FROM trades WHERE mode=$1 AND status='closed'`, [mode]);
  const curve = await db.query<any>('SELECT at, equity FROM portfolio_snapshots WHERE mode=$1 ORDER BY at ASC', [mode]);
  return { starting, equity: snap ? Number(snap.equity) : null, realised: Number(closed?.v ?? 0), unrealised: snap ? Number(snap.unrealised_pnl) : null,
    positions: ((snap?.positions ?? []) as any[]).map(p => ({ symbol: p.symbol, market_value: Number(p.market_value) })), curve: curve.map((c: any) => ({ at: new Date(c.at), equity: Number(c.equity) })), hasSnapshot: !!snap };
}
export function familyFigures(share: Frac, pool: Pool) {
  const s = fracToNumber(share);
  return { initial_capital: pool.starting * s, current_value: pool.equity !== null ? pool.equity * s : null, realised_pnl: pool.realised * s, unrealised_pnl: pool.unrealised !== null ? pool.unrealised * s : null,
    exposures: pool.positions.map(p => ({ symbol: p.symbol, value: p.market_value * s, pct_of_pool: pool.equity ? (p.market_value / pool.equity) * 100 : 0 })), growth: pool.curve.map(c => ({ at: c.at, value: c.equity * s })) };
}

export interface FamilyView {
  family: { id: string; name: string; allocation_pct: number; is_placeholder: boolean; version: number; share_label: string; verification: Verification | null };
  initial_capital: number; current_value: number | null; realised_pnl: number; unrealised_pnl: number | null; total_return_pct: number | null;
  exposures: { symbol: string; value: number; pct_of_family: number }[];
  recent: { trade_id: string; ticker: string; status: string; at: Date; pnl: number | null; headline: string }[];
  growth: { at: Date; value: number }[];
}

/** ONE family only: the query is keyed by the id taken from the signed session, never from a request parameter. */
export async function familyView(db: Db, mode: Mode, familyId: string, startingCapital: number): Promise<FamilyView | null> {
  const f = await db.one<any>('SELECT id, name, share_num, share_den, is_placeholder, version FROM families WHERE id=$1', [familyId]);
  if (!f) return null;
  const share = frac(Number(f.share_num), Number(f.share_den));
  const pool = await loadPool(db, mode, startingCapital); const fig = familyFigures(share, pool);
  const recent = await db.query<any>(`SELECT id, ticker, status, COALESCE(exit_at, entry_at, created_at) AS at, realised_pnl, headline FROM trades WHERE mode=$1 AND status NOT IN ('rejected','cancelled') ORDER BY COALESCE(exit_at, entry_at, created_at) DESC LIMIT 8`, [mode]);
  const s = fracToNumber(share);
  return {
    family: { id: f.id, name: f.name, allocation_pct: s * 100, is_placeholder: !!f.is_placeholder, version: Number(f.version), share_label: fracLabel(share), verification: f.is_placeholder ? null : await getVerification(db, Number(f.version)) },
    initial_capital: fig.initial_capital, current_value: fig.current_value, realised_pnl: fig.realised_pnl, unrealised_pnl: fig.unrealised_pnl,
    total_return_pct: pool.equity !== null ? ((pool.equity - startingCapital) / startingCapital) * 100 : null,
    exposures: fig.exposures.map(e => ({ symbol: e.symbol, value: e.value, pct_of_family: e.pct_of_pool })),
    recent: recent.map((r: any) => ({ trade_id: r.id, ticker: r.ticker, status: r.status, at: new Date(r.at), pnl: r.realised_pnl != null ? Number(r.realised_pnl) * s : null, headline: r.headline })),
    growth: fig.growth,
  };
}
export async function familyViewForSession(db: Db, mode: Mode, session: { role: string; family?: string }, startingCapital: number) {
  if (session.role !== 'family' || !session.family) return null;
  return familyView(db, mode, session.family, startingCapital); // any other family id is unreachable from here
}

/** Do the 14 family views add back up to the pooled portfolio? Share arithmetic is exact; money is compared at half a cent. */
export async function reconcileFamilies(db: Db, mode: Mode, starting: number) {
  const fams = await getFamilies(db); const pool = await loadPool(db, mode, starting);
  const total = sumFrac(fams.map(f => f.share));
  const sum = (pick: (f: ReturnType<typeof familyFigures>) => number | null) => fams.reduce((s, f) => s + (pick(familyFigures(f.share, pool)) ?? 0), 0);
  const line = (label: string, pooled: number | null, fam: number) => ({ label, pooled, families: fam, delta: pooled === null ? null : fam - pooled, ok: pooled === null ? null : Math.abs(fam - pooled) < 0.005 });
  const lines = [line('Initial capital', starting, sum(f => f.initial_capital)), line('Current portfolio value', pool.equity, sum(f => f.current_value)),
    line('Realised P&L', pool.realised, sum(f => f.realised_pnl)), line('Unrealised P&L', pool.unrealised, sum(f => f.unrealised_pnl))];
  return { shareTotal: total, sharesExact: fams.length === FAMILY_COUNT && isWhole(total), count: fams.length, lines, ok: fams.length === FAMILY_COUNT && isWhole(total) && lines.every(l => l.ok !== false) };
}
