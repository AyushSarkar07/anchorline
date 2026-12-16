import type { Broker, BrokerAccount, BrokerOrder, BrokerPosition, Quote, RawNewsItem } from '@/lib/types';

/** The ONLY trading endpoint this codebase will ever talk to. There is deliberately no env override. */
export const PAPER_TRADING_URL = 'https://paper-api.alpaca.markets';
export const DATA_URL = 'https://data.alpaca.markets';

const num = (v: unknown) => (v === null || v === undefined || v === '' ? 0 : Number(v));

export class AlpacaBroker implements Broker {
  readonly name = 'alpaca-paper';
  private account?: { at: number; value: BrokerAccount };
  constructor(private keyId: string, private secret: string, private fetchImpl: typeof fetch = fetch) {
    if (!keyId || !secret) throw new Error('Alpaca key pair missing');
  }

  private async req<T>(base: string, path: string, init: RequestInit = {}, attempts = 3): Promise<T | null> {
    let lastErr: unknown;
    for (let i = 0; i < attempts; i++) {
      try {
        const res = await this.fetchImpl(base + path, {
          ...init,
          headers: { 'APCA-API-KEY-ID': this.keyId, 'APCA-API-SECRET-KEY': this.secret, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}), ...(init.headers ?? {}) },
          signal: AbortSignal.timeout(12_000),
        });
        if (res.status === 404) return null;
        if (res.status === 429 || res.status >= 500) { lastErr = new Error(`Alpaca ${res.status} on ${path}`); await new Promise(r => setTimeout(r, 400 * 2 ** i)); continue; }
        if (!res.ok) { const body = await res.text().catch(() => ''); throw new Error(`Alpaca ${res.status} on ${path}: ${body.slice(0, 200)}`); }
        if (res.status === 204) return null;
        return (await res.json()) as T;
      } catch (e) {
        lastErr = e;
        if (e instanceof Error && /Alpaca 4\d\d/.test(e.message)) throw e; // do not retry client errors
        await new Promise(r => setTimeout(r, 400 * 2 ** i));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }
  private trading<T>(path: string, init?: RequestInit) { return this.req<T>(PAPER_TRADING_URL, path, init); }
  private data<T>(path: string) { return this.req<T>(DATA_URL, path); }

  async getAccount(): Promise<BrokerAccount> {
    if (this.account && Date.now() - this.account.at < 3000) return this.account.value;
    const a = await this.trading<any>('/v2/account');
    if (!a) throw new Error('Alpaca account unavailable');
    const paperByNumber = typeof a.account_number === 'string' && a.account_number.startsWith('PA');
    const value: BrokerAccount = {
      account_number: String(a.account_number ?? ''), status: String(a.status ?? ''), currency: String(a.currency ?? 'USD'),
      equity: num(a.equity), cash: num(a.cash), buying_power: num(a.buying_power),
      trading_blocked: Boolean(a.trading_blocked || a.account_blocked),
      // endpoint is hard-wired to paper; additionally require a PA-prefixed paper account that is ACTIVE
      verified_paper: paperByNumber && String(a.status).toUpperCase() === 'ACTIVE',
    };
    this.account = { at: Date.now(), value };
    return value;
  }
  async getPositions(): Promise<BrokerPosition[]> {
    const rows = (await this.trading<any[]>('/v2/positions')) ?? [];
    return rows.map(p => ({ symbol: p.symbol, qty: num(p.qty), avg_entry_price: num(p.avg_entry_price), market_value: num(p.market_value), current_price: num(p.current_price), unrealized_pl: num(p.unrealized_pl) }));
  }
  async getQuote(symbol: string): Promise<Quote | null> {
    const t = await this.data<any>(`/v2/stocks/${encodeURIComponent(symbol)}/trades/latest?feed=iex`);
    if (!t?.trade) return null;
    const q = await this.data<any>(`/v2/stocks/${encodeURIComponent(symbol)}/quotes/latest?feed=iex`).catch(() => null);
    return { symbol, price: num(t.trade.p), as_of: new Date(t.trade.t), bid: q?.quote ? num(q.quote.bp) : undefined, ask: q?.quote ? num(q.quote.ap) : undefined };
  }
  async getReferencePrice(symbol: string, since: Date): Promise<number | null> {
    const r = await this.data<any>(`/v2/stocks/${encodeURIComponent(symbol)}/bars?timeframe=1Min&start=${encodeURIComponent(since.toISOString())}&limit=1&feed=iex&sort=asc`);
    const b = r?.bars?.[0];
    return b ? num(b.o) : null;
  }
  async isTradable(symbol: string): Promise<boolean> {
    const a = await this.trading<any>(`/v2/assets/${encodeURIComponent(symbol)}`);
    return !!a && a.tradable === true && String(a.status).toLowerCase() === 'active';
  }
  private mapOrder(o: any): BrokerOrder {
    return { id: o.id, client_order_id: o.client_order_id, symbol: o.symbol, side: o.side, qty: num(o.qty), status: String(o.status), filled_qty: num(o.filled_qty), filled_avg_price: o.filled_avg_price ? num(o.filled_avg_price) : null, submitted_at: o.submitted_at, filled_at: o.filled_at, raw: o };
  }
  async submitOrder(o: { symbol: string; qty: number; side: 'buy' | 'sell'; client_order_id: string }): Promise<BrokerOrder> {
    const acct = await this.getAccount();
    if (!acct.verified_paper) throw new Error('Refusing to submit: account not verified as paper');
    const r = await this.trading<any>('/v2/orders', { method: 'POST', body: JSON.stringify({ symbol: o.symbol, qty: String(o.qty), side: o.side, type: 'market', time_in_force: 'day', client_order_id: o.client_order_id }) });
    if (!r) throw new Error('Order submission returned no body');
    return this.mapOrder(r);
  }
  async getOrder(id: string) { const r = await this.trading<any>(`/v2/orders/${encodeURIComponent(id)}`); return r ? this.mapOrder(r) : null; }
  async getOrderByClientId(cid: string) { const r = await this.trading<any>(`/v2/orders:by_client_order_id?client_order_id=${encodeURIComponent(cid)}`); return r ? this.mapOrder(r) : null; }
  async cancelOrder(id: string) { await this.trading(`/v2/orders/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
  async getCalendar(from: string, to: string) { return this.trading<any[]>(`/v2/calendar?start=${from}&end=${to}`); }

  async getNews(symbols: string[], since: Date): Promise<RawNewsItem[]> {
    const out: RawNewsItem[] = [];
    // chunk symbols so the URL stays short
    for (let i = 0; i < symbols.length; i += 25) {
      const chunk = symbols.slice(i, i + 25);
      const r = await this.data<any>(`/v1beta1/news?symbols=${encodeURIComponent(chunk.join(','))}&start=${encodeURIComponent(since.toISOString())}&limit=50&sort=desc&include_content=true`);
      for (const n of r?.news ?? []) {
        out.push({ externalId: String(n.id), headline: String(n.headline), url: String(n.url ?? ''), publisher: String(n.source ?? n.author ?? 'Alpaca News'), publishedAt: new Date(n.created_at), tickers: (n.symbols ?? []).filter((s: string) => /^[A-Z.]{1,6}$/.test(s)), content: stripHtml(String(n.content || n.summary || '')).slice(0, 6000) });
      }
    }
    return out;
  }
}
export const stripHtml = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
