import { describe, it, expect } from 'vitest';
import { listCost, LIST_PRICE } from '@/lib/costs';

describe('list-price equivalent', () => {
  it('prices input and output tokens at the published per-million rates', () => {
    expect(LIST_PRICE.inPerM).toBe(0.3); expect(LIST_PRICE.outPerM).toBe(2.5);
    expect(listCost(1_000_000, 0)).toBeCloseTo(0.3, 10); expect(listCost(0, 1_000_000)).toBeCloseTo(2.5, 10);
    expect(listCost(169_271, 69_309)).toBeCloseTo(0.2240, 3); // the pilot's first day of analyses
    expect(listCost(0, 0)).toBe(0);
  });
});
