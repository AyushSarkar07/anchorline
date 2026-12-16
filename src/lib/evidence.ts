export interface LinkCheck { reachable: boolean; status: number | null; note: string }

const cache = new Map<string, { at: number; r: LinkCheck }>();

/**
 * Is the cited news page actually there? A trade must rest on evidence a person can open.
 * Reachable = 2xx/3xx, or a "bots not welcome" answer (401/403/405/429) which proves the page exists.
 * Not reachable = 404/410, any 5xx, a timeout or a network error. Results are cached for 10 minutes.
 */
export async function checkEvidenceLink(url: string, fetchImpl: typeof fetch = fetch, now = Date.now()): Promise<LinkCheck> {
  const hit = cache.get(url); if (hit && now - hit.at < 10 * 60_000) return hit.r;
  let r: LinkCheck;
  try {
    const res = await fetchImpl(url, { method: 'GET', redirect: 'follow', headers: { 'user-agent': 'AnchorlinePilot/1.0 (evidence link check)', accept: 'text/html,*/*' }, signal: AbortSignal.timeout(7000) });
    const s = res.status; void res.body?.cancel().catch(() => {});
    r = s < 400 || [401, 403, 405, 429].includes(s) ? { reachable: true, status: s, note: `HTTP ${s}` } : { reachable: false, status: s, note: `HTTP ${s}: the cited page is not available` };
  } catch (e) { r = { reachable: false, status: null, note: `could not open the cited page (${String((e as Error).message).slice(0, 60)})` }; }
  cache.set(url, { at: now, r }); return r;
}
export const _clearEvidenceCache = () => cache.clear();
