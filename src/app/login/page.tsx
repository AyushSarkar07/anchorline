import { SignalNetwork } from '@/components/SignalNetwork';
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
    <main className="login-split">
      <section className="ls-art dark" aria-label="About Anchorline">
        <SignalNetwork className="ls-net" density={1.25} />
        <div className="ls-copy">
          <div className="brand"><span className="anchor">⚓</span>ANCHORLINE</div>
          <h1>Every decision has a signal.<br /><em>Every signal has a reason.</em></h1>
          <p>An autonomous, evidence-led paper-trading office for Anchorline Capital. News comes in on the left; decisions, each with its proof, come out on the right.</p>
          <ol className="ls-path" aria-label="The signal path">{['News discovered', 'Source verified', 'AI interpretation', 'Opportunity scored', 'Risk validated', 'Paper order', 'Position monitored', 'Trade closed', 'Source learning'].map(x => <li key={x}>{x}</li>)}</ol>
        </div>
      </section>
      <section className="ls-form">
        <div className="login-card">
          <p className="eyebrow">Private access</p>
          <h2>Sign in</h2>
          <p className="muted">Choose your view and enter the access code you were given.</p>
          {!cfg.hasSecret && <p className="banner warn">Authentication is not configured (SESSION_SECRET missing). Access is disabled until the deployment is configured.</p>}
          {cfg.demoAccess && <p className="banner demo">DEMO ACCESS is enabled: codes <code>demo-karthik</code>, <code>demo-anand</code>, <code>demo-family</code> unlock only the labelled DEMO replay data, never the live pilot.</p>}
          {e && <p className="banner err" role="alert">Access code not recognised. Check the code and the view, then try again.</p>}
          <form action={login} className="form">
            <label>View<select name="role" defaultValue={role}><option value="karthik">Karthik, Investment Operations</option><option value="anand">Mr Anand, Owner</option><option value="family">Family representative</option><option value="auditor">Assessor, audit view</option></select></label>
            <label>Family ID (family view only)<input name="family" placeholder="fam-01" defaultValue={f ?? ''} autoComplete="off" /></label>
            <label>Access code<input name="code" type="password" autoComplete="off" required /></label>
            <button type="submit">Enter</button>
          </form>
          <p className="ls-back"><a href="/">← Back to the public overview</a></p>
        </div>
      </section>
    </main>
  );
}
