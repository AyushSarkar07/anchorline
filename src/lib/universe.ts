/** Default tradable universe: large, liquid US names + broad ETFs for macro events. Narrowed by policy.watchlist. */
export const UNIVERSE: Record<string, string> = {
  AAPL: 'Apple Inc.', MSFT: 'Microsoft Corporation', NVDA: 'NVIDIA Corporation', AMZN: 'Amazon.com, Inc.',
  GOOGL: 'Alphabet Inc.', META: 'Meta Platforms, Inc.', TSLA: 'Tesla, Inc.', AVGO: 'Broadcom Inc.',
  ORCL: 'Oracle Corporation', ADBE: 'Adobe Inc.', CRM: 'Salesforce, Inc.', AMD: 'Advanced Micro Devices, Inc.',
  INTC: 'Intel Corporation', QCOM: 'QUALCOMM Incorporated', MU: 'Micron Technology, Inc.', NFLX: 'Netflix, Inc.',
  JPM: 'JPMorgan Chase & Co.', BAC: 'Bank of America Corporation', GS: 'The Goldman Sachs Group, Inc.', MS: 'Morgan Stanley',
  V: 'Visa Inc.', MA: 'Mastercard Incorporated', WMT: 'Walmart Inc.', COST: 'Costco Wholesale Corporation',
  HD: 'The Home Depot, Inc.', NKE: 'NIKE, Inc.', DIS: 'The Walt Disney Company', KO: 'The Coca-Cola Company',
  PEP: 'PepsiCo, Inc.', MCD: "McDonald's Corporation", UNH: 'UnitedHealth Group Incorporated', LLY: 'Eli Lilly and Company',
  JNJ: 'Johnson & Johnson', PFE: 'Pfizer Inc.', MRK: 'Merck & Co., Inc.', ABBV: 'AbbVie Inc.',
  XOM: 'Exxon Mobil Corporation', CVX: 'Chevron Corporation', BA: 'The Boeing Company', CAT: 'Caterpillar Inc.',
  GE: 'GE Aerospace', LMT: 'Lockheed Martin Corporation', FDX: 'FedEx Corporation',
  SPY: 'SPDR S&P 500 ETF Trust', QQQ: 'Invesco QQQ Trust', IWM: 'iShares Russell 2000 ETF',
  XLF: 'Financial Select Sector SPDR Fund', XLK: 'Technology Select Sector SPDR Fund', XLE: 'Energy Select Sector SPDR Fund',
};

export const ETFS = new Set(['SPY', 'QQQ', 'IWM', 'XLF', 'XLK', 'XLE']);
export const isInUniverse = (t: string) => Object.prototype.hasOwnProperty.call(UNIVERSE, t);
export const companyName = (t: string) => UNIVERSE[t] ?? t;

/** "(NASDAQ: AAPL)" / "(NYSE: JPM)" style references in press-release text. */
export function extractTickers(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(/\((?:NASDAQ|NYSE(?:\s+American)?|NYSE Arca|Nasdaq(?:GS|GM|CM)?)\s*:\s*([A-Z.]{1,5})\)/g)) if (isInUniverse(m[1])) out.add(m[1]);
  return [...out];
}
/** Match company names from the universe (headline-level) for sources that don't tag tickers. */
export function matchCompanyNames(text: string): string[] {
  const t = text.toLowerCase(); const out = new Set<string>();
  for (const [tick, name] of Object.entries(UNIVERSE)) {
    if (ETFS.has(tick)) continue;
    const core = name.replace(/,? (inc\.?|corporation|corp\.?|company|incorporated|co\.|& co\.|the)\b/gi, '').replace(/^the /i, '').trim().toLowerCase();
    if (core.length >= 5 && new RegExp(`\\b${core.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(t)) out.add(tick);
  }
  return [...out];
}
