import { z } from 'zod';
import type { Broker, BrokerAccount, BrokerOrder, BrokerPosition, InboundMail, Llm, LlmResult, Mailer, NewsSource, Quote, RawNewsItem, Analysis, EmailCommand } from '@/lib/types';
import { AnalysisSchema, EmailCommandSchema } from '@/lib/types';
import { isInUniverse } from '@/lib/universe';

/** In-memory paper broker used for tests and the clearly-labelled DEMO/REPLAY environment. NEVER used for the live pilot. */
export class FakeBroker implements Broker {
  readonly name = 'fake-paper';
  cash: number; startEquity: number;
  prices = new Map<string, number>();
  pos = new Map<string, { qty: number; cost: number }>();
  orders = new Map<string, BrokerOrder>();
  clientIndex = new Map<string, string>();
  seq = 0;
  verifiedPaper = true; down = false; quoteAgeSeconds = 0; tradingBlocked = false; tradable = true;
  fillMode: 'immediate' | 'partial' | 'reject' | 'hold' = 'immediate';
  referencePrices = new Map<string, number>();
  nowFn: () => Date = () => new Date();
  newsItems: RawNewsItem[] = [];
  submitCalls = 0;
  constructor(startCash = 100_000) { this.cash = startCash; this.startEquity = startCash; }
  setPrice(sym: string, px: number) { this.prices.set(sym, px); }
  private guard() { if (this.down) throw new Error('broker down'); }
  async getAccount(): Promise<BrokerAccount> {
    this.guard();
    const mv = [...this.pos.entries()].reduce((s, [sym, p]) => s + p.qty * (this.prices.get(sym) ?? 0), 0);
    return { account_number: 'PA-FAKE', status: 'ACTIVE', equity: this.cash + mv, cash: this.cash, buying_power: this.cash, trading_blocked: this.tradingBlocked, verified_paper: this.verifiedPaper, currency: 'USD' };
  }
  async getPositions(): Promise<BrokerPosition[]> {
    this.guard();
    return [...this.pos.entries()].filter(([, p]) => p.qty > 0).map(([symbol, p]) => { const px = this.prices.get(symbol) ?? 0; return { symbol, qty: p.qty, avg_entry_price: p.cost / p.qty, market_value: p.qty * px, current_price: px, unrealized_pl: p.qty * px - p.cost }; });
  }
  async getQuote(symbol: string): Promise<Quote | null> {
    this.guard(); const px = this.prices.get(symbol); if (px == null) return null;
    return { symbol, price: px, as_of: new Date(this.nowFn().getTime() - this.quoteAgeSeconds * 1000) };
  }
  async getReferencePrice(symbol: string) { return this.referencePrices.get(symbol) ?? this.prices.get(symbol) ?? null; }
  async isTradable() { return this.tradable; }
  async submitOrder(o: { symbol: string; qty: number; side: 'buy' | 'sell'; client_order_id: string }): Promise<BrokerOrder> {
    this.guard(); this.submitCalls++;
    if (!this.verifiedPaper) throw new Error('Refusing to submit: account not verified as paper');
    const dup = this.clientIndex.get(o.client_order_id);
    if (dup) throw new Error('Alpaca 422: client_order_id must be unique');
    const id = `bo-${++this.seq}`;
    const px = this.prices.get(o.symbol) ?? 0;
    let status = 'new'; let filled = 0;
    if (this.fillMode === 'reject') status = 'rejected';
    else if (this.fillMode === 'immediate') { status = 'filled'; filled = o.qty; }
    else if (this.fillMode === 'partial') { status = 'partially_filled'; filled = Math.floor(o.qty / 2); }
    const bo: BrokerOrder = { id, client_order_id: o.client_order_id, symbol: o.symbol, side: o.side, qty: o.qty, status, filled_qty: 0, filled_avg_price: null, submitted_at: this.nowFn().toISOString() };
    this.orders.set(id, bo); this.clientIndex.set(o.client_order_id, id);
    if (filled > 0) this.applyFill(bo, filled, px);
    return { ...bo };
  }
  applyFill(bo: BrokerOrder, qty: number, px: number) {
    const p = this.pos.get(bo.symbol) ?? { qty: 0, cost: 0 };
    if (bo.side === 'buy') { this.cash -= qty * px; p.qty += qty; p.cost += qty * px; }
    else { const avg = p.qty ? p.cost / p.qty : 0; this.cash += qty * px; p.qty -= qty; p.cost -= qty * avg; }
    this.pos.set(bo.symbol, p);
    const prevNotional = (bo.filled_avg_price ?? 0) * bo.filled_qty;
    bo.filled_qty += qty; bo.filled_avg_price = (prevNotional + qty * px) / bo.filled_qty;
    bo.status = bo.filled_qty >= bo.qty ? 'filled' : 'partially_filled'; bo.filled_at = this.nowFn().toISOString();
  }
  /** test helper: fill the rest of a held/partial order */
  fillRemaining(brokerId: string) { const bo = this.orders.get(brokerId)!; this.applyFill(bo, bo.qty - bo.filled_qty, this.prices.get(bo.symbol) ?? 0); }
  async getOrder(id: string) { this.guard(); const o = this.orders.get(id); return o ? { ...o } : null; }
  async getOrderByClientId(cid: string) { this.guard(); const id = this.clientIndex.get(cid); return id ? { ...this.orders.get(id)! } : null; }
  async cancelOrder(id: string) { const o = this.orders.get(id); if (o && o.status !== 'filled') o.status = 'canceled'; }
  async getCalendar() { return null; }
  async getNews() { return this.newsItems; }
}

export class FixtureSource implements NewsSource {
  kind: NewsSource['kind'];
  constructor(public id: string, public name: string, public baseTrust: number, public items: RawNewsItem[] = [], kind: NewsSource['kind'] = 'wire') { this.kind = kind; }
  failing = false;
  async fetch(since: Date) { if (this.failing) throw new Error(`${this.id} unavailable`); return this.items.filter(i => i.publishedAt >= since); }
}

export class FakeMailer implements Mailer {
  inbox: InboundMail[] = []; sent: { to: string; subject: string; text: string; html?: string }[] = [];
  failSend = false; seen = new Set<string>();
  async send(m: { to: string; subject: string; text: string; html?: string }) { if (this.failSend) throw new Error('smtp down'); this.sent.push(m); return { messageId: `<out-${this.sent.length}@fake>` }; }
  async fetchUnseen(opts: { from?: string[] } = {}) { return this.inbox.filter(m => !this.seen.has(m.messageId)); } // the fake returns everything so tests can prove unauthorised senders are still rejected downstream
  async markSeen(id: string) { this.seen.add(id); }
}

const POS = /(beat|beats|raises|raised|record|surge|wins|awarded|approval|approved|upgrade|exceeds|strong|accelerat|buyback|partnership|expands)/i;
const NEG = /(miss|misses|cuts|cut guidance|lawsuit|probe|recall|downgrade|plunge|layoff|bankrupt|investigation|delays|halts)/i;
const MAT = /(earnings|revenue|guidance|contract|acquisition|merger|fda|approval|raises|buyback|record)/i;

/** Deterministic, rule-based stand-in for the LLM. Marked simulated=true everywhere it is stored. */
export class DeterministicLlm implements Llm {
  readonly name = 'deterministic-demo'; readonly simulated = true; calls = 0; down = false;
  async structured<T>(a: { system: string; user: string; schema: z.ZodType<T>; toolName: string }): Promise<LlmResult<T>> {
    this.calls++; if (this.down) throw new Error('llm down');
    const usage = { input_tokens: Math.ceil((a.system.length + a.user.length) / 4), output_tokens: 320 };
    const data = a.toolName === 'interpret_email' ? this.email(a.user) : this.analyse(a.user);
    return { data: a.schema.parse(data) as T, model: 'deterministic-demo', simulated: true, usage };
  }
  private analyse(user: string): Analysis {
    const head = /HEADLINE: (.*)/.exec(user)?.[1] ?? '';
    const tagged = (/Tickers tagged by the source: (.*)/.exec(user)?.[1] ?? '').split(',').map(s => s.trim()).filter(t => isInUniverse(t));
    const ticker = tagged[0] ?? null;
    const pos = POS.test(head); const neg = NEG.test(head); const mat = MAT.test(head);
    const dir = pos && !neg ? 'up' : neg && !pos ? 'down' : 'flat';
    const contradiction = /however|but |mixed|despite/i.test(head) ? 0.6 : /\bcontradict/i.test(user) ? 0.5 : 0.05;
    const other = (/Other sources reporting the same event:\n([\s\S]*)$/.exec(user)?.[1] ?? '').includes('- ');
    return {
      what_happened: head || 'Unspecified event', event_category: /earnings|results/i.test(head) ? 'earnings' : /guidance/i.test(head) ? 'guidance' : /contract|award/i.test(head) ? 'contract' : /acqui|merger/i.test(head) ? 'm_and_a' : /fda|approval/i.test(head) ? 'regulatory' : 'other',
      affected: ticker ? [{ ticker, relation: 'primary', rationale: 'Named subject of the release' }] : [], primary_ticker: ticker,
      sentiment: dir === 'up' ? 'positive' : dir === 'down' ? 'negative' : 'ambiguous', expected_direction: dir,
      direction_clarity: dir === 'flat' ? 0.3 : 0.8, materiality: mat ? 0.78 : 0.35, materiality_rationale: mat ? 'Hard financial/regulatory catalyst' : 'No hard catalyst in text',
      relevance: ticker ? 0.9 : 0.2, priced_in_risk: /already|widely expected/i.test(head) ? 0.7 : 0.25, priced_in_rationale: 'Heuristic from headline wording (demo mode)',
      contradiction_level: contradiction, contradictory_evidence: contradiction > 0.4 ? ['Headline contains a contrasting clause'] : [],
      supporting_sources: other ? ['corroborated by another source'] : [], horizon_trading_days: 2,
      reasons_not_to_trade: mat ? [] : ['No hard catalyst'], recommended_action: ticker && dir === 'up' && mat && contradiction < 0.4 ? 'act' : dir === 'flat' ? 'monitor' : 'reject',
      thesis: ticker ? `${head}, likely positive near-term re-rating for ${ticker}.` : head, invalidation: 'Price gives back the post-news gain or a follow-up filing contradicts the headline.',
    };
  }
  private email(user: string): EmailCommand {
    const body = (/<email>\n([\s\S]*?)\n<\/email>/.exec(user)?.[1] ?? '').toLowerCase();
    const set: Record<string, any> = {}; const block_add: string[] = []; const watchlist_add: string[] = [];
    const mScore = /min(?:imum)?[_ ]score\D{0,12}(0?\.\d+)/.exec(body); if (mScore) set.min_score = Number(mScore[1]);
    const mAlloc = /(?:target[_ ]allocation|position size|allocation)\D{0,12}(\d+(?:\.\d+)?)\s*%/.exec(body); if (mAlloc) set.target_allocation_pct = Number(mAlloc[1]);
    const mHold = /hold(?:ing)?(?:[_ ]trading[_ ]days)?\D{0,15}(\d+)\s*(?:trading )?days?/.exec(body); if (mHold) set.hold_trading_days = Number(mHold[1]);
    for (const m of body.matchAll(/(?:block|avoid|exclude|stop trading)\s+([a-z]{1,5})\b/g)) { const t = m[1].toUpperCase(); if (isInUniverse(t)) block_add.push(t); }
    for (const m of body.matchAll(/add\s+([a-z]{1,5})\s+to (?:the )?watchlist/g)) { const t = m[1].toUpperCase(); if (isInUniverse(t)) watchlist_add.push(t); }
    const conflicts: string[] = [];
    if (/\b1[1-9]\s*%|\b[2-9]\d\s*%/.test(body) && /(stock|position|single)/.test(body)) conflicts.push('Requested single-stock exposure above the fixed 10% cap');
    if (/margin|leverage|live/.test(body)) conflicts.push('Requested margin/leverage/live trading');
    const vague = /(more aggressive|be bolder|take more risk|loosen up)/.test(body) && !Object.keys(set).length && !block_add.length;
    const change = Object.keys(set).length > 0 || block_add.length > 0 || watchlist_add.length > 0 || conflicts.length > 0 || vague;
    return { is_policy_change: change, summary: change ? `Parsed ${Object.keys(set).length} setting(s), ${block_add.length} block(s), ${watchlist_add.length} watchlist add(s)` : 'Conversational e-mail; no policy change requested', patch: { set, watchlist_add, watchlist_remove: [], block_add, block_remove: [], sources_disable: [], sources_enable: [] }, ambiguity: vague ? 'What exact numeric values should I change (e.g. min_score, target_allocation_pct)?' : null, conflicts_with_fixed_rules: conflicts };
  }
}
export { AnalysisSchema, EmailCommandSchema };
