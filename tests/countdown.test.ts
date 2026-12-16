import { describe, it, expect } from 'vitest';
import { nextMarketMoment } from '@/lib/landing';

describe('market countdown target', () => {
  it('counts down to the close while the market is open', () => {
    const m = nextMarketMoment(new Date('2026-12-16T15:00:00Z')); expect(m.label).toBe('US market closes in'); expect(m.at).toBe('2026-12-16T21:00:00.000Z');
  });
  it('counts down to the open before the bell', () => {
    const m = nextMarketMoment(new Date('2026-12-16T12:00:00Z')); expect(m.label).toBe('US market opens in'); expect(m.at).toBe('2026-12-16T14:30:00.000Z');
  });
  it('after Friday’s close the next open is Monday, skipping the weekend', () => {
    const m = nextMarketMoment(new Date('2026-12-18T22:00:00Z')); expect(m.label).toBe('US market opens in'); expect(m.at).toBe('2026-12-21T14:30:00.000Z');
  });
  it('on a weekend the next open is still Monday', () => {
    expect(nextMarketMoment(new Date('2026-12-19T15:00:00Z')).at).toBe('2026-12-21T14:30:00.000Z');
  });
});
