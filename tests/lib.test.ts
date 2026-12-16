import { describe, it, expect } from 'vitest';
import { TradingCalendar, zonedToUtc, fmtIST } from '@/lib/calendar';
import { applyPatch, DEFAULT_POLICY, FIXED_RULES } from '@/lib/policy';
import { priorFor, scoreOf, update, contributions, confidenceOf } from '@/lib/reliability';
import { scoreOpportunity } from '@/lib/scoring';
import { jaccard, redact } from '@/lib/util';
import { llmCost, fixedDailyCosts } from '@/lib/costs';

describe('calendar & timezones', () => {
  const cal = new TradingCalendar();
  it('US open is 8:00 PM IST and close 2:30 AM IST in winter (EST)', () => {
    const s = cal.session('2026-12-16')!;
    expect(s.open.toISOString()).toBe('2026-12-16T14:30:00.000Z');
    expect(fmtIST(s.open)).toContain('08:00 pm'); expect(fmtIST(s.close)).toContain('02:30 am');
  });
  it('shifts correctly in summer (EDT) rather than using a fixed offset', () => {
    expect(cal.session('2026-07-15')!.open.toISOString()).toBe('2026-07-15T13:30:00.000Z');
    expect(zonedToUtc('2026-03-08', 9, 30).toISOString()).toBe('2026-03-08T13:30:00.000Z'); // after DST starts (Mar 8 2026)
  });
  it('knows holidays, weekends and early closes', () => {
    expect(cal.isTradingDay('2026-12-25')).toBe(false); expect(cal.isTradingDay('2026-12-19')).toBe(false); expect(cal.isTradingDay('2026-12-18')).toBe(true);
    expect(cal.session('2026-12-24')!.close.toISOString()).toBe('2026-12-24T18:00:00.000Z');
    expect(cal.tradingDaysBetween(FIXED_RULES.PILOT_START, FIXED_RULES.PILOT_END)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23']); // the weekend of 19 and 20 December is skipped
  });
  it('reports session state', () => {
    expect(cal.state(new Date('2026-12-16T14:00:00Z')).state).toBe('pre');
    expect(cal.state(new Date('2026-12-16T20:59:00Z')).state).toBe('open');
    expect(cal.state(new Date('2026-12-16T21:00:01Z')).state).toBe('post');
    expect(cal.state(new Date('2026-12-19T15:00:00Z')).state).toBe('closed');
  });
});

describe('policy patches', () => {
  it('applies a valid change', () => {
    const r = applyPatch(DEFAULT_POLICY, { set: { min_score: 0.7 }, block_add: ['TSLA'] });
    expect(r.ok && r.policy.min_score).toBe(0.7); expect(r.ok && r.policy.blocked_tickers).toContain('TSLA');
  });
  it('rejects anything that would breach fixed rules or the schema', () => {
    expect(applyPatch(DEFAULT_POLICY, { set: { target_allocation_pct: 12 } }).ok).toBe(false);
    expect(applyPatch(DEFAULT_POLICY, { set: { hold_trading_days: 5 } }).ok).toBe(false);
    expect(applyPatch(DEFAULT_POLICY, { set: { max_stock_pct: 25 } }).ok).toBe(false);
    expect(applyPatch(DEFAULT_POLICY, { set: { live_trading: true } }).ok).toBe(false);
    expect(applyPatch(DEFAULT_POLICY, { set: { watch_score: 0.9 } }).ok).toBe(false);
    expect(applyPatch(DEFAULT_POLICY, { set: {} }).ok).toBe(false); // no-op
  });
});

describe('source reliability (Beta-Binomial)', () => {
  it('one win cannot make a source the most trusted; score rises slowly and confidence grows', () => {
    const p0 = priorFor(0.5); const p1 = update(p0, 1, true);
    expect(scoreOf(p1)).toBeLessThan(0.65); expect(scoreOf(p1)).toBeGreaterThan(0.5);
    expect(confidenceOf(p1)).toBeGreaterThan(confidenceOf(p0));
  });
  it('losses lower the score; contribution weights sum to 1 and give the primary source the largest share', () => {
    expect(scoreOf(update(priorFor(0.6), 1, false))).toBeLessThan(0.6);
    const c = contributions('a', [{ id: 'b', trust: 0.8 }, { id: 'c', trust: 0.2 }]);
    expect(Object.values(c).reduce((s, v) => s + v, 0)).toBeCloseTo(1); expect(c.a).toBeGreaterThan(c.b);
  });
});

describe('opportunity scoring', () => {
  const a = { sentiment: 'positive' as const, expected_direction: 'up' as const, materiality: 0.8, priced_in_risk: 0.2, contradiction_level: 0.05, direction_clarity: 0.8, relevance: 0.9, recommended_action: 'act' as const };
  const base = { analysis: a, source_trust: 0.8, published_at: new Date('2026-12-16T14:50:00Z'), now: new Date('2026-12-16T15:00:00Z'), corroborating_sources: 1, price_move_since_news_pct: 0.6, policy: DEFAULT_POLICY };
  it('trades a strong, corroborated, confirmed event; components explain the score', () => {
    const r = scoreOpportunity(base); expect(r.decision).toBe('TRADE');
    expect(r.components).toHaveLength(7); expect(r.components.every(c => c.explanation.length > 5)).toBe(true);
    expect(r.components.reduce((s, c) => s + c.contribution, 0) - r.contradiction_penalty).toBeCloseTo(r.score);
  });
  it('contradictory or priced-in news does not trade', () => {
    expect(scoreOpportunity({ ...base, analysis: { ...a, contradiction_level: 0.7 } }).decision).not.toBe('TRADE');
    expect(scoreOpportunity({ ...base, price_move_since_news_pct: 8 }).decision).not.toBe('TRADE');
  });
  it('an unreliable source has less influence', () => {
    expect(scoreOpportunity({ ...base, source_trust: 0.2 }).score).toBeLessThan(scoreOpportunity(base).score);
    expect(scoreOpportunity({ ...base, source_trust: 0.2 }).decision).not.toBe('TRADE');
  });
  it('long-only: bearish news is never bought; weak materiality is rejected/watched', () => {
    expect(scoreOpportunity({ ...base, analysis: { ...a, expected_direction: 'down', sentiment: 'negative' } }).decision).not.toBe('TRADE');
    expect(scoreOpportunity({ ...base, analysis: { ...a, materiality: 0.2 } }).decision).not.toBe('TRADE');
  });
});

describe('utilities', () => {
  it('detects near-duplicate headlines', () => { expect(jaccard('Apple beats earnings, raises guidance', 'Apple Inc beats earnings and raises guidance')).toBeGreaterThan(0.7); expect(jaccard('Apple beats', 'Tesla recall')).toBeLessThan(0.2); });
  it('redacts credentials from logs', () => { expect(redact('APCA-API-SECRET-KEY: abcdef1234567890xyz')).not.toContain('abcdef1234567890xyz'); expect(redact('key sk-ant-AAAAAAAAAAAAAAAAAAAA')).not.toContain('AAAAAAAAAAAA'); });
  it('cost tracking never silently shows zero for unmeasured costs', () => {
    expect(llmCost({ input_tokens: 1000, output_tokens: 500 }, {} as any).basis).toBe('not_configured');
    const c = llmCost({ input_tokens: 1_000_000, output_tokens: 0 }, { LLM_PRICE_IN_PER_MTOK: '3', LLM_PRICE_OUT_PER_MTOK: '15' } as any);
    expect(c.amount).toBe(3); expect(c.basis).toBe('estimated');
    expect(fixedDailyCosts({} as any).every(r => r.basis === 'not_configured' && r.amount === null)).toBe(true);
  });
});

describe('Gemini provider', () => {
  it('sends JSON mode, validates against the zod schema, retries once on invalid output, and reports token usage', async () => {
    const { GeminiLlm } = await import('@/adapters/llm'); const { z } = await import('zod');
    const schema = z.object({ ok: z.boolean(), n: z.number() });
    const replies = ['{"ok": true}', '```json\n{"ok": true, "n": 3}\n```']; const bodies: any[] = [];
    const f = (async (_u: string, init: any) => { bodies.push(JSON.parse(init.body)); return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: replies.shift() }] } }], usageMetadata: { promptTokenCount: 11, candidatesTokenCount: 4 }, modelVersion: 'gemini-test' }), { status: 200 }); }) as unknown as typeof fetch;
    const r = await new GeminiLlm('k', 'gemini-test', 'https://x.test', f).structured({ system: 's', user: 'u', schema, toolName: 't' });
    expect(r.data).toEqual({ ok: true, n: 3 }); expect(r.usage).toEqual({ input_tokens: 11, output_tokens: 4 }); expect(bodies).toHaveLength(2);
    expect(bodies[0].generationConfig.responseMimeType).toBe('application/json'); expect(JSON.stringify(bodies[1])).toMatch(/previous answer was invalid/);
    expect(() => new GeminiLlm('')).toThrow();
  });
});

describe('Gemini model fallback', () => {
  it('moves on to the next model when the main one is overloaded, and reports which model answered', async () => {
    const { GeminiLlm } = await import('@/adapters/llm'); const { z } = await import('zod');
    const urls: string[] = [];
    const f = (async (u: string) => { urls.push(u); return u.includes('busy-model') ? new Response('overloaded', { status: 503 }) : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok": true}' }] } }], usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2 } }), { status: 200 }); }) as any;
    process.env.GEMINI_FALLBACK_MODELS = 'backup-model';
    try {
      const r = await new GeminiLlm('k', 'busy-model', 'https://x.test', f).structured({ system: 's', user: 'u', schema: z.object({ ok: z.boolean() }), toolName: 't' });
      expect(r.data).toEqual({ ok: true }); expect(r.model).toBe('backup-model'); expect(urls.filter(u => u.includes('busy-model'))).toHaveLength(2); expect(urls.at(-1)).toContain('backup-model');
    } finally { delete process.env.GEMINI_FALLBACK_MODELS; }
  });
  it('still fails with a clear error when every model is overloaded', async () => {
    const { GeminiLlm } = await import('@/adapters/llm'); const { z } = await import('zod');
    const f = (async () => new Response('overloaded', { status: 503 })) as any; process.env.GEMINI_FALLBACK_MODELS = 'backup-model';
    try { await expect(new GeminiLlm('k', 'busy-model', 'https://x.test', f).structured({ system: 's', user: 'u', schema: z.object({ ok: z.boolean() }), toolName: 't' })).rejects.toThrow(/Gemini 503/); } finally { delete process.env.GEMINI_FALLBACK_MODELS; }
  });
});
