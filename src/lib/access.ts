/**
 * Who may open which path. One table shared by the edge proxy and the tests.
 * `viewer` is the optional public read-only reviewer (PUBLIC_REVIEW=1): no login, no e-mail contents, no audit trail, no editing.
 */
export type AccessRole = 'karthik' | 'anand' | 'family' | 'viewer' | 'auditor';
const KARTHIK_ONLY = ['/ops/families'];
/** The auditor (assessor code) reads everything Karthik reads, including e-mails and the audit trail, but can change nothing. */
const AUDIT_READ = ['/ops/emails', '/ops/activity'];

export function rolesFor(pathname: string, publicReview: boolean): AccessRole[] {
  const v: AccessRole[] = publicReview ? ['viewer'] : [];
  if (KARTHIK_ONLY.some(p => pathname === p || pathname.startsWith(p + '/'))) return ['karthik'];
  if (AUDIT_READ.some(p => pathname === p || pathname.startsWith(p + '/'))) return ['karthik', 'auditor'];
  if (pathname === '/ops' || pathname.startsWith('/ops/')) return ['karthik', 'auditor', ...v];
  if (pathname === '/owner' || pathname.startsWith('/owner/')) return ['karthik', 'anand', 'auditor', ...v];
  if (pathname === '/family' || pathname.startsWith('/family/')) return ['family', 'auditor', ...v];
  return [];
}
/** Where /review may send a visitor: only these exact dashboard pages, never an arbitrary address. */
const REVIEW_PAGES = ['/ops', '/ops/ledger', '/ops/portfolio', '/ops/sources', '/ops/risk', '/ops/costs', '/owner', '/family'];
export const safeNext = (next: string | null | undefined): string => (next && REVIEW_PAGES.includes(next) ? next : '/ops');
export const homeFor = (r: AccessRole) => (r === 'karthik' || r === 'viewer' || r === 'auditor' ? '/ops' : r === 'anand' ? '/owner' : '/family');
/** The viewer and the auditor are shown ONE clearly-labelled sample family; real family isolation is unchanged for everyone else. */
export const VIEWER_SAMPLE_FAMILY = 'fam-01';
