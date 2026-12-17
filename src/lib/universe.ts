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
  // Added on 17 Dec: more large, liquid US names, so more real news is read. The score threshold and every risk check are unchanged.
  IBM: 'International Business Machines Corporation', CSCO: 'Cisco Systems, Inc.', TXN: 'Texas Instruments Incorporated', INTU: 'Intuit Inc.',
  AMAT: 'Applied Materials, Inc.', LRCX: 'Lam Research Corporation', PANW: 'Palo Alto Networks, Inc.', UBER: 'Uber Technologies, Inc.',
  PYPL: 'PayPal Holdings, Inc.', PLTR: 'Palantir Technologies Inc.', WFC: 'Wells Fargo & Company', C: 'Citigroup Inc.',
  AXP: 'American Express Company', BLK: 'BlackRock, Inc.', SCHW: 'The Charles Schwab Corporation', TMO: 'Thermo Fisher Scientific Inc.',
  ABT: 'Abbott Laboratories', AMGN: 'Amgen Inc.', GILD: 'Gilead Sciences, Inc.', BMY: 'Bristol-Myers Squibb Company',
  CVS: 'CVS Health Corporation', ISRG: 'Intuitive Surgical, Inc.', MDT: 'Medtronic plc', TGT: 'Target Corporation',
  LOW: "Lowe's Companies, Inc.", SBUX: 'Starbucks Corporation', PG: 'The Procter & Gamble Company', MDLZ: 'Mondelez International, Inc.',
  F: 'Ford Motor Company', GM: 'General Motors Company', HON: 'Honeywell International Inc.', UPS: 'United Parcel Service, Inc.',
  DE: 'Deere & Company', RTX: 'RTX Corporation', COP: 'ConocoPhillips', NEE: 'NextEra Energy, Inc.',
  T: 'AT&T Inc.', VZ: 'Verizon Communications Inc.', CMCSA: 'Comcast Corporation', MMM: '3M Company',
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
