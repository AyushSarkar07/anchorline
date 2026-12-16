import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { authConfig, encode, homeFor, verifyCode, type Role } from '@/lib/auth';

async function login(form: FormData) {
  'use server';
  const role = String(form.get('role')) as Role; const code = String(form.get('code') ?? ''); const family = String(form.get('family') ?? '') || undefined;
  if (!['karthik', 'anand', 'family', 'auditor'].includes(role)) redirect('/login?e=1');
  const back = `/login?e=1&r=${role}${family ? `&f=${encodeURIComponent(family)}` : ''}`;
  const s = verifyCode(role, code, family);
  if (!s) redirect(back);
  (await cookies()).set('al_session', encode(s), { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 12 * 3600 });
  redirect(homeFor(s.role));
}

export default async function Login({ searchParams }: { searchParams: Promise<{ e?: string; r?: string; f?: string }> }) {
  const { e, r, f } = await searchParams; const role = ['karthik', 'anand', 'family', 'auditor'].includes(r ?? '') ? r! : 'karthik'; const cfg = authConfig();
  return (
    <main className="login">
      <div className="login-card">
        <div className="brand"><span className="anchor">⚓</span> ANCHORLINE</div>
        <h1>The Signal Ledger</h1>
        <p className="muted">Autonomous, evidence-led paper-trading operations for Anchorline Capital.</p>
        {!cfg.hasSecret && <p className="banner warn">Authentication is not configured (SESSION_SECRET missing). Access is disabled until the deployment is configured.</p>}
        {cfg.demoAccess && <p className="banner demo">DEMO ACCESS is enabled: codes <code>demo-karthik</code>, <code>demo-anand</code>, <code>demo-family</code> unlock only the labelled DEMO replay data, never the live pilot.</p>}
        {e && <p className="banner err" role="alert">Access code not recognised. Check the code and the view, then try again.</p>}
        <form action={login} className="form">
          <label>View<select name="role" defaultValue={role}><option value="karthik">Karthik, Investment Operations</option><option value="anand">Mr Anand, Owner</option><option value="family">Family representative</option><option value="auditor">Assessor, read-only audit view</option></select></label>
          <label>Family ID (family view only)<input name="family" placeholder="fam-01" defaultValue={f ?? ''} autoComplete="off" /></label>
          <label>Access code<input name="code" type="password" autoComplete="off" required /></label>
          <button type="submit">Enter</button>
        </form>
      </div>
    </main>
  );
}
