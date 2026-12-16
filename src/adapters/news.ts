import { XMLParser } from 'fast-xml-parser';
import type { Broker, NewsSource, RawNewsItem } from '@/lib/types';
import { UNIVERSE, extractTickers, matchCompanyNames, isInUniverse } from '@/lib/universe';
import { stripHtml } from './alpaca';

const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text', processEntities: true });
const arr = <T,>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);
const text = (x: any): string => (x == null ? '' : typeof x === 'object' ? String(x['#text'] ?? '') : String(x));

async function getText(url: string, ua: string, timeoutMs = 15_000): Promise<string> {
  const res = await fetch(url, { headers: { 'user-agent': ua, accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`${url} → HTTP ${res.status}`);
  return res.text();
}
const parseDate = (s: string): Date | null => { const d = new Date(s); return Number.isNaN(d.getTime()) ? null : d; };

/** Generic RSS 2.0 adapter (press-release wires, central-bank and regulator feeds). */
export function rssSource(cfg: { id: string; name: string; url: string; kind: NewsSource['kind']; baseTrust: number; userAgent: string; macro?: boolean }): NewsSource {
  return {
    id: cfg.id, name: cfg.name, kind: cfg.kind, url: cfg.url, baseTrust: cfg.baseTrust,
    async fetch(since: Date): Promise<RawNewsItem[]> {
      const xml = parser.parse(await getText(cfg.url, cfg.userAgent));
      const items = arr<any>(xml?.rss?.channel?.item);
      const out: RawNewsItem[] = [];
      for (const it of items) {
        const published = parseDate(text(it.pubDate) || text(it['dc:date']));
        if (!published || published < since) continue;
        const headline = stripHtml(text(it.title));
        const body = stripHtml(text(it['content:encoded']) || text(it.description));
        const url = text(it.link) || text(it.guid);
        if (!headline || !/^https?:\/\//.test(url)) continue;
        let tickers = extractTickers(`${headline} ${body}`);
        if (!tickers.length) tickers = matchCompanyNames(headline);
        if (!tickers.length && !cfg.macro) continue; // wires: keep only items we can tie to the universe
        out.push({ externalId: text(it.guid) || url, headline, url, publisher: cfg.name, publishedAt: published, tickers, content: body.slice(0, 6000), category: cfg.macro ? 'macro' : undefined });
      }
      return out;
    },
  };
}

/** Alpaca's news API (Benzinga-sourced). Requires the broker's data permissions. */
export function alpacaNewsSource(broker: Broker, getSymbols: () => string[]): NewsSource {
  return {
    id: 'alpaca_news', name: 'Alpaca News (Benzinga)', kind: 'broker_news', url: 'https://docs.alpaca.markets/docs/news-api', baseTrust: 0.6,
    async fetch(since) {
      if (!broker.getNews) return [];
      return broker.getNews(getSymbols(), since);
    },
  };
}

/**
 * SEC EDGAR "current 8-K filings" feed. SEC fair-access policy requires a declared User-Agent with real contact
 * details, so this adapter refuses to run without SEC_USER_AGENT (e.g. "Anchorline Capital pilot ops@yourdomain.com").
 */
let cikMap: Map<number, string> | null = null;
async function loadCikMap(ua: string) {
  if (cikMap) return cikMap;
  const j = JSON.parse(await getText('https://www.sec.gov/files/company_tickers.json', ua)) as Record<string, { cik_str: number; ticker: string }>;
  cikMap = new Map(Object.values(j).map(v => [v.cik_str, v.ticker]));
  return cikMap;
}
export function secEdgarSource(userAgent: string | undefined): NewsSource {
  return {
    id: 'sec_edgar_8k', name: 'SEC EDGAR, Form 8-K', kind: 'regulatory', url: 'https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K', baseTrust: 0.85,
    async fetch(since) {
      if (!userAgent || !/@/.test(userAgent)) throw new Error('SEC_USER_AGENT not configured (SEC requires a declared contact in the User-Agent)');
      const [map, feed] = await Promise.all([
        loadCikMap(userAgent),
        getText('https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=8-K&company=&dateb=&owner=include&count=100&output=atom', userAgent),
      ]);
      const xml = parser.parse(feed);
      const out: RawNewsItem[] = [];
      for (const e of arr<any>(xml?.feed?.entry)) {
        const title = text(e.title); // "8-K - Apple Inc. (0000320193) (Filer)"
        const cik = Number((/\((\d{10})\)/.exec(title) ?? [])[1]);
        const ticker = map.get(cik);
        if (!ticker || !isInUniverse(ticker)) continue;
        const updated = parseDate(text(e.updated));
        if (!updated || updated < since) continue;
        const href = typeof e.link === 'object' ? e.link['@_href'] : text(e.link);
        const summary = stripHtml(text(e.summary));
        out.push({ externalId: text(e.id) || href, headline: `${UNIVERSE[ticker]} (${ticker}) files Form 8-K — ${summary.slice(0, 160)}`, url: href, publisher: 'SEC EDGAR', publishedAt: updated, tickers: [ticker], content: summary, category: undefined });
      }
      return out;
    },
  };
}

export function buildSources(opts: { broker: Broker | null; userAgent: string; secUserAgent?: string; blsUserAgent?: string; getSymbols: () => string[] }): NewsSource[] {
  const s: NewsSource[] = [];
  if (opts.broker) s.push(alpacaNewsSource(opts.broker, opts.getSymbols));
  s.push(secEdgarSource(opts.secUserAgent));
  s.push(rssSource({ id: 'prnewswire', name: 'PR Newswire', url: 'https://www.prnewswire.com/rss/news-releases-list.rss', kind: 'wire', baseTrust: 0.55, userAgent: opts.userAgent }));
  // GlobeNewswire answers every automated client with HTTP 403, so it is not polled. PR Newswire and Alpaca news carry the same wire stories.
  s.push(rssSource({ id: 'fed_press', name: 'Federal Reserve — press releases', url: 'https://www.federalreserve.gov/feeds/press_all.xml', kind: 'macro', baseTrust: 0.9, userAgent: opts.userAgent, macro: true }));
  // BLS rejects anonymous clients and wants a contact in the User-Agent. The SEC contact line was approved for the SEC only, so BLS is polled only when BLS_USER_AGENT is set.
  if (opts.blsUserAgent) s.push(rssSource({ id: 'bls_latest', name: 'US BLS — latest releases', url: 'https://www.bls.gov/feed/bls_latest.rss', kind: 'macro', baseTrust: 0.9, userAgent: opts.blsUserAgent, macro: true }));
  return s;
}
