import path from 'node:path';
import { createLiteDb, migrate } from '@/lib/db';
import { TradingCalendar } from '@/lib/calendar';
import type { AppContext, RawNewsItem } from '@/lib/types';
import { FakeBroker, FakeMailer, FixtureSource, DeterministicLlm } from '@/demo/fakes';
import { initialise } from '@/engine/scheduler';

export const MIGRATIONS = path.join(process.cwd(), 'db', 'migrations');

export interface TestEnv { ctx: AppContext; broker: FakeBroker; mailer: FakeMailer; llm: DeterministicLlm; src: FixtureSource; wire: FixtureSource; clock: { t: Date }; }

/** Wed 16 Dec 2026, 15:00 UTC = 10:00 ET = 8:30 PM IST → US market open. */
export const OPEN = new Date('2026-12-16T15:00:00Z');

export async function makeEnv(opts: { start?: Date; withBroker?: boolean; withLlm?: boolean; withMailer?: boolean } = {}): Promise<TestEnv> {
  const db = await createLiteDb();
  await migrate(db, MIGRATIONS);
  const clock = { t: opts.start ?? OPEN };
  const broker = new FakeBroker(100_000); broker.nowFn = () => clock.t;
  const mailer = new FakeMailer(); const llm = new DeterministicLlm();
  const src = new FixtureSource('alpaca_news', 'Alpaca News (Benzinga)', 0.7, [], 'broker_news');
  const wire = new FixtureSource('prnewswire', 'PR Newswire', 0.55, [], 'wire');
  const ctx: AppContext = {
    db, mode: 'live', broker: opts.withBroker === false ? null : broker, llm: opts.withLlm === false ? null : llm, mailer: opts.withMailer === false ? null : mailer,
    sources: [src, wire], calendar: new TradingCalendar(), now: () => clock.t, log: () => {}, reportTo: 'squad_1@pg27.mesaschool.co',
    commandSenders: ['squad_1@pg27.mesaschool.co'], maxPriceAgeSeconds: 180, linkCheck: async () => ({ reachable: true, status: 200, note: 'stub' }),
  };
  await initialise(ctx);
  return { ctx, broker, mailer, llm, src, wire, clock };
}

export const news = (over: Partial<RawNewsItem> & { minutesAgo?: number } = {}): RawNewsItem => {
  const ago = over.minutesAgo ?? 10;
  return {
    externalId: over.externalId ?? `n-${Math.random().toString(36).slice(2)}`, headline: over.headline ?? 'Apple Inc. beats earnings estimates and raises full-year guidance on record revenue',
    url: over.url ?? 'https://example.com/aapl-earnings', publisher: over.publisher ?? 'Benzinga', publishedAt: over.publishedAt ?? new Date(OPEN.getTime() - ago * 60_000),
    tickers: over.tickers ?? ['AAPL'], content: over.content ?? 'Apple reported quarterly results above consensus and raised its outlook.',
  };
};
