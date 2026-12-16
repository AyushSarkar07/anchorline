import type { Db } from './db';
import type { Mode } from './types';
import { etDate } from './calendar';

export type Basis = 'actual' | 'estimated' | 'unverified' | 'not_configured';
export interface CostInput { mode: Mode; at: Date; category: string; provider: string; quantity?: number | null; unit?: string; unit_price?: number | null; amount?: number | null; basis: Basis; ref?: string }

export async function recordCost(db: Db, c: CostInput) {
  const amount = c.amount ?? (c.quantity != null && c.unit_price != null ? c.quantity * c.unit_price : null);
  await db.query(
    `INSERT INTO cost_records(mode, day, category, provider, quantity, unit, unit_price, amount, basis, ref, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [c.mode, etDate(c.at), c.category, c.provider, c.quantity ?? null, c.unit ?? null, c.unit_price ?? null, amount, c.basis, c.ref ?? null, c.at],
  );
}

/** Token → USD using *configured* per-million-token prices. Tokens are observed; the price is a configured estimate. */
export function llmCost(usage: { input_tokens: number; output_tokens: number }, env = process.env) {
  const pin = env.LLM_PRICE_IN_PER_MTOK ? Number(env.LLM_PRICE_IN_PER_MTOK) : null;
  const pout = env.LLM_PRICE_OUT_PER_MTOK ? Number(env.LLM_PRICE_OUT_PER_MTOK) : null;
  if (pin === null || pout === null) return { amount: null as number | null, basis: 'not_configured' as Basis, pin, pout };
  return { amount: (usage.input_tokens * pin + usage.output_tokens * pout) / 1_000_000, basis: 'estimated' as Basis, pin, pout };
}

/** Fixed daily costs from env (hosting, data plan, mail). Unknown stays "not configured" — never silently $0. */
export function fixedDailyCosts(env = process.env) {
  const rows: { category: string; provider: string; amount: number | null; basis: Basis; note: string }[] = [];
  const add = (category: string, provider: string, key: string, note: string) => {
    const v = env[key];
    rows.push({ category, provider, amount: v !== undefined && v !== '' ? Number(v) : null, basis: v !== undefined && v !== '' ? 'estimated' : 'not_configured', note });
  };
  add('hosting', 'Dashboard + worker hosting', 'HOSTING_DAILY_USD', 'Set HOSTING_DAILY_USD (plan price ÷ 30)');
  add('database', 'Postgres (Neon)', 'DATABASE_DAILY_USD', 'Set DATABASE_DAILY_USD');
  add('news_data', 'News & market data (Alpaca free tier / SEC / RSS)', 'NEWS_DATA_DAILY_USD', 'Set NEWS_DATA_DAILY_USD (0 if all free tiers)');
  add('email', 'Mailbox (Gmail SMTP and IMAP)', 'EMAIL_DAILY_USD', 'Set EMAIL_DAILY_USD');
  return rows;
}

export async function dailyCostRollup(db: Db, mode: Mode, day: string) {
  return db.query<{ category: string; basis: string; amount: number | null; n: number }>(
    `SELECT category, basis, SUM(amount) AS amount, COUNT(*)::int AS n FROM cost_records WHERE mode=$1 AND day=$2 GROUP BY category, basis ORDER BY category`, [mode, day]);
}

/** Idempotently ensure that fixed-cost rows exist for a day. */
export async function ensureFixedCosts(db: Db, mode: Mode, now: Date, env = process.env) {
  const day = etDate(now);
  for (const r of fixedDailyCosts(env)) {
    const ref = `fixed:${day}:${r.category}`;
    const exists = await db.one('SELECT 1 FROM cost_records WHERE mode=$1 AND ref=$2', [mode, ref]);
    if (exists) continue;
    await recordCost(db, { mode, at: now, category: r.category, provider: r.provider, quantity: 1, unit: 'day', unit_price: r.amount, amount: r.amount, basis: r.basis, ref });
  }
}

/** Published standard rate for the model in use. This prices usage as if billed; it is NOT what was charged on the free tier. */
const envNum = (v: string | undefined, d: number) => (v !== undefined && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : d);
export const LIST_PRICE = {
  model: 'Gemini 3.5 Flash-Lite',
  modelId: 'gemini-3.5-flash-lite',
  inPerM: envNum(process.env.LLM_LIST_IN_PER_MTOK, 0.3),
  outPerM: envNum(process.env.LLM_LIST_OUT_PER_MTOK, 2.5),
};
export const listCost = (tokensIn: number, tokensOut: number, price = LIST_PRICE) => (tokensIn * price.inPerM + tokensOut * price.outPerM) / 1_000_000;
