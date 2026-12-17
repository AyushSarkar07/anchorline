import { describe, it, expect } from 'vitest';
import { spineStages, spineSummary, type SpineInput } from '@/lib/spine';

const base: SpineInput = { decision: 'TRADE', score: 0.66, sourceName: 'Alpaca News', sourceTrust: 0.55, discoveredAt: '2026-12-16T14:00:00Z', analysedAt: '2026-12-16T14:01:00Z', scoredAt: '2026-12-16T14:02:00Z', aiAction: 'act', risk: { approved: true, checks: [] }, orderAt: '2026-12-16T14:03:00Z', trade: null };
const st = (o: Partial<SpineInput>) => spineStages({ ...base, ...o }).map(s => s.state);

describe('signal spine', () => {
  it('always has the nine stages, in order', () => {
    const s = spineStages(base); expect(s).toHaveLength(9); expect(s.map(x => x.label)[0]).toBe('News discovered'); expect(s.at(-1)!.label).toBe('Source learning');
  });
  it('a declined opportunity stops at scoring and never reaches risk or orders', () => {
    expect(st({ decision: 'REJECT', score: 0.4, risk: null })).toEqual(['done', 'done', 'done', 'declined', 'na', 'na', 'na', 'na', 'na']);
    expect(st({ decision: 'WATCH', score: 0.5, risk: null })[3]).toBe('declined');
  });
  it('a TRADE decision still awaiting the risk engine is pending at risk', () => {
    expect(st({ risk: null })).toEqual(['done', 'done', 'done', 'done', 'pending', 'na', 'na', 'na', 'na']);
  });
  it('a risk block is a failure with the failed checks named, and nothing after it is reached', () => {
    const s = spineStages({ ...base, risk: { approved: false, checks: [{ name: 'price_fresh', passed: false }, { name: 'quantity_positive', passed: false }, { name: 'ok_one', passed: true }] } });
    expect(s[4].state).toBe('failed'); expect(s[4].detail).toMatch(/price fresh/); expect(s.slice(5).every(x => x.state === 'na')).toBe(true);
  });
  it('a dead news link fails the source stage', () => {
    expect(spineStages({ ...base, risk: { approved: false, checks: [{ name: 'news_link_reachable', passed: false }] } })[1].state).toBe('failed');
  });
  it('an order that is out but not filled is active; a rejected order is a failure', () => {
    expect(st({ trade: { status: 'order_submitted', entryAt: null, exitAt: null, returnPct: null, learned: false } }).slice(4)).toEqual(['done', 'active', 'na', 'na', 'na']);
    expect(st({ trade: { status: 'rejected', entryAt: null, exitAt: null, returnPct: null, learned: false } })[5]).toBe('failed');
  });
  it('an open position is being monitored, with exit and learning still ahead', () => {
    expect(st({ trade: { status: 'open', entryAt: '2026-12-16T14:05:00Z', exitAt: null, returnPct: null, learned: false } }).slice(4)).toEqual(['done', 'done', 'active', 'pending', 'na']);
  });
  it('a closed trade is complete once the sources have learned', () => {
    const closed = { status: 'closed', entryAt: '2026-12-16T14:05:00Z', exitAt: '2026-12-16T15:00:00Z', returnPct: 4.2 };
    expect(st({ trade: { ...closed, learned: true } }).every(x => x === 'done')).toBe(true);
    expect(st({ trade: { ...closed, learned: false } })[8]).toBe('pending');
    expect(spineStages({ ...base, trade: { ...closed, learned: true } })[7].detail).toBe('+4.20%');
  });
  it('the summary names where a path stopped or where it stands now', () => {
    expect(spineSummary(spineStages({ ...base, decision: 'REJECT', score: 0.4, risk: null }))).toMatch(/declined at opportunity scored/);
    expect(spineSummary(spineStages({ ...base, trade: { status: 'open', entryAt: '2026-12-16T14:05:00Z', exitAt: null, returnPct: null, learned: false } }))).toMatch(/now at position monitored/);
  });
});
