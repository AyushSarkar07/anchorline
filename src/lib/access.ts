/**
 * Who may open which path. One table shared by the edge proxy and the tests.
 * `viewer` is the optional public read-only reviewer (PUBLIC_REVIEW=1): no login, no e-mail contents, no audit trail, no editing.
 */
export type AccessRole = 'karthik' | 'anand' | 'family' | 'viewer';
const KARTHIK_ONLY = ['/ops/emails', '/ops/activity', '/ops/families'];

export function rolesFor(pathname: string, publicReview: boolean): AccessRole[] {
  const v: AccessRole[] = publicReview ? ['viewer'] : [];
  if (KARTHIK_ONLY.some(p => pathname === p || pathname.startsWith(p + '/'))) return ['karthik'];
  if (pathname === '/ops' || pathname.startsWith('/ops/')) return ['karthik', ...v];
  if (pathname === '/owner' || pathname.startsWith('/owner/')) return ['karthik', 'anand', ...v];
  if (pathname === '/family' || pathname.startsWith('/family/')) return ['family', ...v];
  return [];
}
export const homeFor = (r: AccessRole) => (r === 'karthik' || r === 'viewer' ? '/ops' : r === 'anand' ? '/owner' : '/family');
/** The viewer is shown ONE clearly-labelled sample family; real family isolation is unchanged for everyone else. */
export const VIEWER_SAMPLE_FAMILY = 'fam-01';
