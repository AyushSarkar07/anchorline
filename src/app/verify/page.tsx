import { FIXED_RULES } from '@/lib/policy';
export const metadata = { title: 'How to verify a trade: ANCHORLINE' };

/** Public, data-free explainer: how anyone can check a trade against the broker's own records. */
export default function Verify() {
  const steps: [string, string][] = [
    ['Find the order at the broker', 'In the Alpaca paper account, open Orders and search the client order ID. Every ANCHORLINE order ID is its trade ID followed by -entry or -exit-1, for example T-1a2b3c4d5e-entry.'],
    ['Open the same trade in the ledger', 'Open the dashboard (the link on the home page works, no code needed), go to Decision Ledger, then the trade with that ID. It shows the original news link, the model’s reasoning, the seven score factors, every risk check and the fills.'],
    ['Open the cited news yourself', 'Each trade stores the original URL and both the publication time and the time the system discovered it. The risk engine refuses a trade whose cited page does not open.'],
    ['Compare fills and cash with Alpaca', 'The fills in the ledger come from the broker’s own order record, never from the submit call. Positions and cash on the Risk Monitor can be compared with Alpaca’s Positions and Account pages.'],
    ['Check the rule version', 'Each trade records the policy version it ran under. Rule changes arrive by e-mail from one permitted address and appear under Emails and Policy with their version.'],
  ];
  return (
    <div className="land">
      <header className="land-nav"><a href="/" className="brand" style={{ textDecoration: 'none' }}><span className="anchor">⚓</span>ANCHORLINE</a><nav aria-label="Primary"><a href="/">Home</a><a href="/login">Sign in</a><a href="/tutorial">Tutorial</a></nav></header>
      <main id="main" className="land-sec" style={{ borderTop: 0 }}>
        <h1 style={{ fontSize: 'clamp(30px,4vw,48px)', color: '#fff', fontWeight: 500, maxWidth: '20ch' }}>How to verify a trade</h1>
        <p>This page shows no portfolio data. It explains how a reader can check any trade against records that ANCHORLINE does not control.</p>
        <ol className="trace" style={{ marginTop: 26 }}>{steps.map(([t, d], i) => <li key={t}><span className="n">{String(i + 1).padStart(2, '0')}</span><div><b>{t}</b><span>{d}</span></div></li>)}</ol>
        <h2 style={{ marginTop: 40 }}>What cannot be bent</h2>
        <p>Paper trading only, at most {FIXED_RULES.MAX_STOCK_PCT}% of equity in one stock (a position that drifts past 9.5% is sold), every position closed within {FIXED_RULES.MAX_HOLD_TRADING_DAYS} trading days, and cash never negative. The code is public at github.com/AyushSarkar07/anchorline.</p>
      </main>
      <footer className="land-foot"><span>ANCHORLINE · The Signal Ledger</span><span>Paper trading only. No real money is traded.</span></footer>
    </div>
  );
}
