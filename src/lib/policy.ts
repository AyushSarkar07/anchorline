import { z } from 'zod';
import type { Db } from './db';

/**
 * FIXED assignment invariants. These are code constants, NOT policy fields: no email, API call or config
 * file can change them. Any requested change that conflicts with them is rejected.
 */
export const FIXED_RULES = {
  PAPER_ONLY: true,
  MAX_STOCK_PCT: 10, // hard cap, % of portfolio equity
  MAX_HOLD_TRADING_DAYS: 3,
  MIN_CASH: 0, // cash may never go negative; no margin
  STARTING_CAPITAL: 100_000,
  TARGET_COMPLETED_TRADES: 20,
  PILOT_START: '2026-12-14',
  PILOT_END: '2026-12-18',
} as const;

/** Mutable, versioned, e-mail-changeable policy. */
export const PolicySchema = z.object({
  trading_enabled: z.boolean().default(true),
  /** Set by the PAUSE AND CLOSE e-mail command: every open position is exited at the next tick. */
  close_all_positions: z.boolean().default(false),
  min_score: z.number().min(0.3).max(0.95).default(0.6),
  watch_score: z.number().min(0.1).max(0.9).default(0.42),
  min_materiality: z.number().min(0).max(1).default(0.5),
  min_source_trust: z.number().min(0).max(1).default(0.3),
  max_news_age_minutes: z.number().int().min(5).max(2880).default(720),
  max_move_since_news_pct: z.number().min(0.5).max(20).default(3),
  /** Target allocation per trade. Must stay below the 10% hard cap to leave a price-movement buffer. */
  target_allocation_pct: z.number().min(0.5).max(9).default(6),
  max_open_positions: z.number().int().min(1).max(30).default(12),
  max_new_trades_per_day: z.number().int().min(1).max(30).default(10),
  cash_reserve_pct: z.number().min(0).max(50).default(3),
  min_minutes_before_close_for_entry: z.number().int().min(0).max(240).default(20),
  hold_trading_days: z.number().int().min(1).max(FIXED_RULES.MAX_HOLD_TRADING_DAYS).default(3),
  exit_start_minutes_before_close: z.number().int().min(5).max(300).default(45),
  take_profit_pct: z.number().min(0.5).max(50).default(4),
  stop_loss_pct: z.number().min(0.5).max(30).default(3),
  flatten_by_pilot_end: z.boolean().default(true),
  watchlist: z.array(z.string().regex(/^[A-Z.]{1,6}$/)).default([]), // empty = whole default universe
  blocked_tickers: z.array(z.string().regex(/^[A-Z.]{1,6}$/)).default([]),
  disabled_sources: z.array(z.string()).default([]),
}).strict();
export type Policy = z.infer<typeof PolicySchema>;
export const DEFAULT_POLICY: Policy = PolicySchema.parse({});

export const POLICY_KEYS = Object.keys(PolicySchema.shape) as (keyof Policy)[];

/** Patch an LLM/e-mail interpretation may propose. */
export const PolicyPatchSchema = z.object({
  set: PolicySchema.partial().default({}),
  watchlist_add: z.array(z.string().regex(/^[A-Z.]{1,6}$/)).default([]),
  watchlist_remove: z.array(z.string().regex(/^[A-Z.]{1,6}$/)).default([]),
  block_add: z.array(z.string().regex(/^[A-Z.]{1,6}$/)).default([]),
  block_remove: z.array(z.string().regex(/^[A-Z.]{1,6}$/)).default([]),
  sources_disable: z.array(z.string()).default([]),
  sources_enable: z.array(z.string()).default([]),
});
export type PolicyPatch = z.infer<typeof PolicyPatchSchema>;

export type PatchResult =
  | { ok: true; policy: Policy; changed: string[] }
  | { ok: false; errors: string[] };

const uniq = <T,>(a: T[]) => [...new Set(a)];

/** Deterministically apply a patch on top of the active policy, validating against the schema and the fixed rules. */
export function applyPatch(current: Policy, patchIn: unknown): PatchResult {
  const parsed = PolicyPatchSchema.safeParse(patchIn);
  if (!parsed.success) return { ok: false, errors: parsed.error.issues.map(i => `${i.path.join('.') || 'patch'}: ${i.message}`) };
  const p = parsed.data;
  const next: Record<string, any> = { ...current, ...p.set };
  next.watchlist = uniq([...(p.set.watchlist ?? current.watchlist), ...p.watchlist_add]).filter(t => !p.watchlist_remove.includes(t));
  next.blocked_tickers = uniq([...(p.set.blocked_tickers ?? current.blocked_tickers), ...p.block_add]).filter(t => !p.block_remove.includes(t));
  next.disabled_sources = uniq([...(p.set.disabled_sources ?? current.disabled_sources), ...p.sources_disable]).filter(s => !p.sources_enable.includes(s));
  const v = PolicySchema.safeParse(next);
  if (!v.success) return { ok: false, errors: v.error.issues.map(i => `${i.path.join('.')}: ${i.message}`) };
  if (v.data.watch_score >= v.data.min_score) return { ok: false, errors: ['watch_score must be lower than min_score'] };
  const changed = POLICY_KEYS.filter(k => JSON.stringify(v.data[k]) !== JSON.stringify(current[k])).map(String);
  if (changed.length === 0) return { ok: false, errors: ['The request does not change any active setting'] };
  return { ok: true, policy: v.data, changed };
}

export interface ActivePolicy { version: number; config: Policy; effective_from: Date }

export async function ensureDefaultPolicy(db: Db, now: Date, mode: string = 'live'): Promise<void> {
  const r = await db.one<{ n: number }>('SELECT count(*)::int AS n FROM policy_versions WHERE mode=$1', [mode]);
  if (!r || r.n === 0) {
    await db.query(
      `INSERT INTO policy_versions(mode, version, config, source, requested_by, note, effective_from) VALUES ($3,1,$1,'default','system','Initial default policy',$2)`,
      [JSON.stringify(DEFAULT_POLICY), now, mode],
    );
  }
}

export async function getActivePolicy(db: Db, mode: string = 'live', at?: Date): Promise<ActivePolicy> {
  const row = at
    ? await db.one(`SELECT version, config, effective_from FROM policy_versions WHERE mode=$2 AND effective_from <= $1 ORDER BY version DESC LIMIT 1`, [at, mode])
    : await db.one(`SELECT version, config, effective_from FROM policy_versions WHERE mode=$1 ORDER BY version DESC LIMIT 1`, [mode]);
  if (!row) throw new Error('No policy configured');
  return { version: row.version, config: PolicySchema.parse(row.config), effective_from: row.effective_from };
}

export async function publishPolicy(
  db: Db, cfg: Policy, meta: { mode?: string; source: 'email' | 'api'; requestedBy: string; emailId?: number; note?: string; now: Date },
): Promise<number> {
  return db.tx(async t => {
    const mode = meta.mode ?? 'live';
    const cur = await t.one<{ v: number }>('SELECT COALESCE(max(version),0)::int AS v FROM policy_versions WHERE mode=$1', [mode]);
    const version = (cur?.v ?? 0) + 1;
    await t.query(
      `INSERT INTO policy_versions(mode, version, config, source, requested_by, email_id, note, effective_from) VALUES ($8,$1,$2,$3,$4,$5,$6,$7)`,
      [version, JSON.stringify(cfg), meta.source, meta.requestedBy, meta.emailId ?? null, meta.note ?? null, meta.now, mode],
    );
    return version;
  });
}
