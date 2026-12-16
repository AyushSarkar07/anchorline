import type { Db } from './db';
import type { TradingCalendar } from './calendar';
import { z } from 'zod';

export type Mode = 'live' | 'demo';

// ---------- Broker ----------
export interface BrokerAccount { account_number: string; status: string; equity: number; cash: number; buying_power: number; trading_blocked: boolean; verified_paper: boolean; currency: string }
export interface BrokerPosition { symbol: string; qty: number; avg_entry_price: number; market_value: number; current_price: number; unrealized_pl: number }
export interface BrokerOrder { id: string; client_order_id: string; symbol: string; side: 'buy' | 'sell'; qty: number; status: string; filled_qty: number; filled_avg_price: number | null; submitted_at?: string; filled_at?: string | null; raw?: unknown }
export interface Quote { symbol: string; price: number; as_of: Date; bid?: number; ask?: number }
export interface Broker {
  readonly name: string;
  /** Throws / returns verified_paper=false when the account or endpoint is not a verified paper account. */
  getAccount(): Promise<BrokerAccount>;
  getPositions(): Promise<BrokerPosition[]>;
  getQuote(symbol: string): Promise<Quote | null>;
  /** price at/after `since` for market-confirmation (first trade bar open) */
  getReferencePrice(symbol: string, since: Date): Promise<number | null>;
  isTradable(symbol: string): Promise<boolean>;
  submitOrder(o: { symbol: string; qty: number; side: 'buy' | 'sell'; client_order_id: string }): Promise<BrokerOrder>;
  getOrder(brokerOrderId: string): Promise<BrokerOrder | null>;
  getOrderByClientId(clientOrderId: string): Promise<BrokerOrder | null>;
  cancelOrder(brokerOrderId: string): Promise<void>;
  getCalendar(from: string, to: string): Promise<{ date: string; open: string; close: string }[] | null>;
  /** news that the broker's data API exposes (Alpaca News) */
  getNews?(symbols: string[], since: Date): Promise<RawNewsItem[]>;
}

// ---------- News ----------
export interface RawNewsItem {
  externalId: string; headline: string; url: string; publisher: string; publishedAt: Date;
  tickers: string[]; content?: string; category?: string;
}
export interface NewsSource {
  id: string; name: string; kind: 'broker_news' | 'regulatory' | 'wire' | 'macro' | 'company_ir';
  url?: string; baseTrust: number;
  fetch(since: Date): Promise<RawNewsItem[]>;
}

// ---------- LLM ----------
export interface LlmResult<T> { data: T; model: string; simulated: boolean; usage: { input_tokens: number; output_tokens: number } }
export interface Llm {
  readonly name: string; readonly simulated: boolean;
  /** Returns schema-validated structured output. Throws if unavailable or invalid. */
  structured<T>(args: { system: string; user: string; schema: z.ZodType<T>; toolName: string; maxTokens?: number }): Promise<LlmResult<T>>;
}

// ---------- Mail ----------
export interface InboundMail { messageId: string; inReplyTo?: string; from: string; subject: string; text: string; date: Date; authResults?: string }
export interface Mailer {
  send(m: { to: string; subject: string; text: string; html?: string; inReplyTo?: string }): Promise<{ messageId: string }>;
  /** `from` limits the read to messages sent by those addresses, so unrelated mail in a shared inbox is never copied. */
  /** Recent mail from the given senders (seen or not, inbox or spam), skipping Message-IDs already recorded. */
  fetchUnseen(opts?: { from?: string[]; knownIds?: Set<string> }): Promise<InboundMail[]>;
  markSeen?(messageId: string): Promise<void>;
}

export type LogFn = (level: 'info' | 'warn' | 'error', msg: string, detail?: unknown) => void;

export interface AppContext {
  db: Db;
  mode: Mode;
  broker: Broker | null;      // null → not configured (engine fails closed)
  llm: Llm | null;            // null → not configured
  mailer: Mailer | null;
  sources: NewsSource[];
  calendar: TradingCalendar;
  now: () => Date;
  log: LogFn;
  reportTo: string;
  commandSenders: string[];
  maxPriceAgeSeconds: number;
  /** Optional override of the evidence-link check (tests, demo). */
  linkCheck?: (url: string) => Promise<{ reachable: boolean; status: number | null; note: string }>;
}

// ---------- LLM structured outputs ----------
export const EVENT_CATEGORIES = ['earnings', 'guidance', 'contract', 'm_and_a', 'regulatory', 'product', 'management', 'litigation', 'macro', 'operational', 'other'] as const;
export const AnalysisSchema = z.object({
  what_happened: z.string().min(5),
  event_category: z.enum(EVENT_CATEGORIES),
  affected: z.array(z.object({ ticker: z.string(), relation: z.enum(['primary', 'secondary']), rationale: z.string() })).max(6),
  primary_ticker: z.string().nullable(),
  sentiment: z.enum(['positive', 'negative', 'ambiguous']),
  expected_direction: z.enum(['up', 'down', 'flat']),
  direction_clarity: z.number().min(0).max(1),
  materiality: z.number().min(0).max(1),
  materiality_rationale: z.string(),
  relevance: z.number().min(0).max(1),
  priced_in_risk: z.number().min(0).max(1),
  priced_in_rationale: z.string(),
  contradiction_level: z.number().min(0).max(1),
  contradictory_evidence: z.array(z.string()).max(6),
  supporting_sources: z.array(z.string()).max(8),
  horizon_trading_days: z.number().int().min(1).max(3),
  reasons_not_to_trade: z.array(z.string()).max(6),
  recommended_action: z.enum(['act', 'monitor', 'reject']),
  thesis: z.string(),
  invalidation: z.string(),
});
export type Analysis = z.infer<typeof AnalysisSchema>;

export const EmailCommandSchema = z.object({
  is_policy_change: z.boolean(),
  summary: z.string(),
  patch: z.object({
    set: z.record(z.string(), z.any()).default({}),
    watchlist_add: z.array(z.string()).default([]),
    watchlist_remove: z.array(z.string()).default([]),
    block_add: z.array(z.string()).default([]),
    block_remove: z.array(z.string()).default([]),
    sources_disable: z.array(z.string()).default([]),
    sources_enable: z.array(z.string()).default([]),
  }),
  ambiguity: z.string().nullable(),
  conflicts_with_fixed_rules: z.array(z.string()),
});
export type EmailCommand = z.infer<typeof EmailCommandSchema>;
