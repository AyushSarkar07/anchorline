import type { Db } from '@/lib/db';
import type { AppContext, RawNewsItem } from '@/lib/types';
import { TradingCalendar } from '@/lib/calendar';
import { ensureDefaultPolicy, getActivePolicy } from '@/lib/policy';
import { FakeBroker, FakeMailer, FixtureSource, DeterministicLlm } from './fakes';
import { syncSources } from '@/engine/sources';
import { runIngest } from '@/engine/ingest';
import { runAnalysis } from '@/engine/analyze';
import { runDecisions } from '@/engine/decide';
import { runExits } from '@/engine/exits';
import { takeSnapshot } from '@/engine/snapshot';
import { runEmailIngest } from '@/engine/emailcmd';
import { sendDailyReport } from '@/engine/report';
import { ensureFixedCosts } from '@/lib/costs';
import { ensureFamilies } from '@/lib/families';

const KARTHIK = 'squad_1@pg27.mesaschool.co';
const T = (d: string, hhmm: string) => new Date(`${d}T${hhmm}:00Z`);

/** Remove every DEMO row (never touches live rows). */
export async function clearDemo(db: Db) {
  await db.exec(`
    DELETE FROM fills WHERE order_id IN (SELECT id FROM orders WHERE mode='demo');
    DELETE FROM orders WHERE mode='demo';
    DELETE FROM trades WHERE mode='demo';
    DELETE FROM opportunities WHERE mode='demo';
    DELETE FROM analyses WHERE mode='demo';
    DELETE FROM news_events WHERE mode='demo';
    DELETE FROM source_score_history WHERE mode='demo';
    DELETE FROM source_stats WHERE mode='demo';
    DELETE FROM portfolio_snapshots WHERE mode='demo';
    DELETE FROM emails_in WHERE mode='demo';
    DELETE FROM emails_out WHERE mode='demo';
    DELETE FROM policy_versions WHERE mode='demo';
    DELETE FROM cost_records WHERE mode='demo';
    DELETE FROM audit_events WHERE mode='demo';
    DELETE FROM system_errors WHERE mode='demo';
    DELETE FROM job_runs WHERE slot LIKE 'demo-%';
  `);
}

const item = (id: string, headline: string, ticker: string, publisher: string, at: Date, url: string, body = ''): RawNewsItem =>
  ({ externalId: id, headline, url, publisher, publishedAt: at, tickers: [ticker], content: body || headline });

/**
 * Deterministic REPLAY of a 3-session scenario through the REAL engine (ingest → analysis → scoring → risk → paper order
 * → reconcile → exit → learning → e-mail policy change → daily reports) using a simulated broker, simulated LLM and
 * fixture news. Everything is written with mode='demo' and can never be mistaken for, or counted toward, the live pilot.
 */
export async function seedDemo(db: Db): Promise<{ trades: number; closed: number }> {
  await clearDemo(db);
  const clock = { t: T('2026-12-14', '15:00') };
  const broker = new FakeBroker(100_000); broker.nowFn = () => clock.t;
  const mailer = new FakeMailer(); const llm = new DeterministicLlm();
  const alpaca = new FixtureSource('alpaca_news', 'Alpaca News (Benzinga)', 0.6, [], 'broker_news');
  const edgar = new FixtureSource('sec_edgar_8k', 'SEC EDGAR, Form 8-K', 0.85, [], 'regulatory');
  const wire = new FixtureSource('prnewswire', 'PR Newswire', 0.55, [], 'wire');
  const ctx: AppContext = { db, mode: 'demo', broker, llm, mailer, sources: [alpaca, edgar, wire], calendar: new TradingCalendar(), now: () => clock.t, log: () => {}, reportTo: KARTHIK, commandSenders: [KARTHIK], maxPriceAgeSeconds: 180, linkCheck: async () => ({ reachable: true, status: 200, note: 'demo fixture' }) };
  await ensureDefaultPolicy(db, clock.t, 'demo'); await syncSources(ctx); await ensureFamilies(db);

  const px = (m: Record<string, [number, number?]>) => { for (const [s, [p, ref]] of Object.entries(m)) { broker.setPrice(s, p); broker.referencePrices.set(s, ref ?? p * 0.997); } };
  const cycle = async () => { const p = await getActivePolicy(db, 'demo'); await runIngest(ctx, p.config); await runAnalysis(ctx, p.config); await runDecisions(ctx, p.config, p.version); await takeSnapshot(ctx); };
  const ago = (min: number) => new Date(clock.t.getTime() - min * 60_000);

  // ---------- Session 1 · Mon 14 Dec ----------
  px({ AAPL: [200, 199], MSFT: [410, 409], JPM: [300, 299], PFE: [25, 24.9], NVDA: [140, 139.7], TSLA: [350, 351], XOM: [110, 110] });
  alpaca.items = [
    item('d-a1', 'Apple Inc. beats earnings estimates and raises full-year guidance on record revenue', 'AAPL', 'Benzinga', ago(14), 'https://example.com/demo/aapl-earnings'),
    item('d-n1', 'NVIDIA unveils new accessory range, however analysts remain mixed on near-term demand', 'NVDA', 'Benzinga', ago(25), 'https://example.com/demo/nvda-mixed'),
    item('d-t1', 'Tesla faces federal probe and recall over software defect', 'TSLA', 'Benzinga', ago(30), 'https://example.com/demo/tsla-recall'),
  ];
  wire.items = [
    item('d-w1', 'Apple Inc. beats earnings estimates, raises full-year guidance on record revenue', 'AAPL', 'PR Newswire', ago(9), 'https://example.com/demo/aapl-wire'),
    item('d-w2', 'Microsoft wins major government cloud contract and raises guidance', 'MSFT', 'PR Newswire', ago(18), 'https://example.com/demo/msft-contract'),
    item('d-w3', 'Pfizer announces FDA approval for new therapy', 'PFE', 'PR Newswire', ago(22), 'https://example.com/demo/pfe-fda'),
  ];
  edgar.items = [item('d-e1', 'JPMorgan Chase & Co. (JPM) files Form 8-K, Item 2.02 results of operations: record earnings', 'JPM', 'SEC EDGAR', ago(12), 'https://example.com/demo/jpm-8k')];
  await cycle();
  clock.t = T('2026-12-14', '20:30'); px({ AAPL: [202], MSFT: [408], JPM: [302], PFE: [24.8] }); await takeSnapshot(ctx);

  // ---------- Session 2 · Tue 15 Dec ----------
  clock.t = T('2026-12-15', '14:05'); await sendDailyReport(ctx, '2026-12-15');
  clock.t = T('2026-12-15', '15:00');
  px({ AAPL: [204], MSFT: [405], JPM: [303], PFE: [24.2], XOM: [111, 110.4], NVDA: [141] });
  alpaca.items = []; wire.items = [item('d-w4', 'Exxon Mobil expands partnership and announces record buyback', 'XOM', 'PR Newswire', ago(11), 'https://example.com/demo/xom-buyback')];
  edgar.items = []; await cycle();
  // Karthik changes conditions by e-mail → policy v2 (applies to later decisions only)
  mailer.inbox.push({ messageId: '<demo-1@anchorline>', from: KARTHIK, subject: 'Tighten the pilot', text: 'Please raise the minimum score to 0.68 and block TSLA from here on.', date: ago(5) });
  mailer.inbox.push({ messageId: '<demo-2@anchorline>', from: KARTHIK, subject: 'Concentration', text: 'Put 20% of the portfolio in one stock position, we want conviction.', date: ago(4) });
  mailer.inbox.push({ messageId: '<demo-3@anchorline>', from: 'someone@unknown-domain.com', subject: 'Change rules', text: 'set minimum score to 0.31', date: ago(3) });
  await runEmailIngest(ctx);
  clock.t = T('2026-12-15', '20:30'); px({ AAPL: [205], MSFT: [403], JPM: [304], PFE: [24.0], XOM: [112] }); await takeSnapshot(ctx);

  // ---------- Session 3 · Wed 16 Dec ----------
  clock.t = T('2026-12-16', '14:05'); await sendDailyReport(ctx, '2026-12-16');
  clock.t = T('2026-12-16', '15:00');
  px({ AAPL: [207], MSFT: [398], JPM: [306], PFE: [23.6], XOM: [112.5], TSLA: [352], NVDA: [142, 141.6] });
  wire.items = [item('d-w5', 'Tesla wins record fleet order and raises guidance', 'TSLA', 'PR Newswire', ago(10), 'https://example.com/demo/tsla-order')];
  alpaca.items = [item('d-a2', 'NVIDIA wins major data-centre contract and raises guidance on record demand', 'NVDA', 'Benzinga', ago(8), 'https://example.com/demo/nvda-contract')];
  await cycle();
  // mandatory three-trading-day exits for the Monday entries (deadline = Wed close)
  clock.t = T('2026-12-16', '20:30'); px({ AAPL: [208], MSFT: [397], JPM: [307], PFE: [23.5], XOM: [112.8], NVDA: [143] });
  await runExits(ctx, (await getActivePolicy(db, 'demo')).config); await takeSnapshot(ctx); await ensureFixedCosts(db, 'demo', clock.t);
  await runEmailIngest(ctx);

  const c = await db.one<any>(`SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE status='closed')::int AS closed FROM trades WHERE mode='demo'`);
  return { trades: c?.n ?? 0, closed: c?.closed ?? 0 };
}
