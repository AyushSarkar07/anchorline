import { publicReviewEnabled } from '@/lib/auth';
export const metadata = { title: 'Tutorial: ANCHORLINE' };

/** Public and data-free: a short guided tour of how to read the dashboard. */
export default function Tutorial() {
  const go = (path: string) => (publicReviewEnabled() ? `/review?next=${encodeURIComponent(path)}` : '/login');
  const steps: { title: string; body: string; path?: string; cta?: string }[] = [
    { title: 'Start at the Overview', body: 'It answers three questions at a glance: what is the portfolio worth now against the $100,000 start, is the system running, and how many of the 20 target trades are complete. The line under the title sums up the last 24 hours, and the chart below shows the portfolio against its starting equity.', path: '/ops', cta: 'Open the Overview' },
    { title: 'Open the Decision Ledger', body: 'Every decision the system made is listed here, including the ones it declined. TRADE means an order was placed, WATCH means it was close, REJECT means the evidence was not strong enough. Use the Trade, Watch and Reject filters, and open any row to read its evidence in place.', path: '/ops/ledger', cta: 'Open the Ledger' },
    { title: 'Follow one trade from headline to lesson', body: 'Click any trade row. The page walks through the whole signal path: the original news and its link, the model’s reading, the score, the risk checks, the paper order, monitoring, the exit and what the source learned. Every claim links back to a record.', path: '/ops/ledger', cta: 'Pick a trade' },
    { title: 'Check positions and the exit clock', body: 'Portfolio shows each open position with its market value, profit or loss and a countdown to its mandatory exit. Every position is sold within three trading days.', path: '/ops/portfolio', cta: 'Open Portfolio' },
    { title: 'See the rules hold', body: 'Risk Monitor compares each position with the 10% cap and lists the trades the risk engine stopped. The compliance proof re-derives every fixed rule from the stored broker records and shows the worst value ever recorded.', path: '/ops/risk', cta: 'Open Risk Monitor' },
    { title: 'Look at how sources are trusted', body: 'Source Intelligence shows how far each news source is trusted and how its score moved after each closed trade. One lucky win cannot make a source trusted.', path: '/ops/sources', cta: 'Open Source Intelligence' },
    { title: 'See the cost of running it', body: 'Operating Costs shows the daily cost and the usage behind it: model calls, tokens, news requests and e-mails.', path: '/ops/costs', cta: 'Open Operating Costs' },
    { title: 'Switch to the owner and family views', body: 'The owner view is the one-page answer for Mr Anand. The family view shows one family’s share only, so a family never sees another family’s data.', path: '/owner', cta: 'Open the Owner view' },
    { title: 'How rules change', body: 'Karthik changes the rules by e-mail from the authorised address. The system replies with the new policy version, or with a question if the request is unclear. PAUSE, RESUME and PAUSE AND CLOSE work as exact commands. The Emails and Policy page (Karthik and assessor views) lists every message and the policy version it produced.' },
    { title: 'Verify a trade yourself', body: 'Every order ID is the trade ID followed by -entry or -exit-1, so any trade can be matched to the broker’s own records.', path: '/verify', cta: 'How to verify' },
  ];
  return (
    <div className="land">
      <header className="land-nav"><a href="/" className="brand" style={{ textDecoration: 'none' }}><span className="anchor">⚓</span>ANCHORLINE</a><nav aria-label="Primary"><a href="/">Home</a><a href="/status">Status</a><a href="/verify">Verify a trade</a><a href="/tutorial" aria-current="page">Tutorial</a></nav></header>
      <main id="main" className="land-sec" style={{ borderTop: 0 }}>
        <p className="eyebrow">Tutorial</p>
        <h1 style={{ fontSize: 'clamp(30px,4vw,48px)', color: '#fff', fontWeight: 500, maxWidth: '20ch' }}>How to read this dashboard</h1>
        <p>Ten short steps, about three minutes. Each one opens the page it describes.</p>
        <ol className="index">{steps.map((s, i) => (
          <li key={s.title}>{s.path
            ? <a href={go(s.path)}><span className="n">{String(i + 1).padStart(2, '0')}</span><span><b>{s.title}</b><span className="d">{s.body}</span></span><span className="c">{s.cta}</span><span className="go" aria-hidden="true">→</span></a>
            : <div className="tstep"><span className="n">{String(i + 1).padStart(2, '0')}</span><span><b>{s.title}</b><span className="d">{s.body}</span></span><span /><span /></div>}</li>
        ))}</ol>
      </main>
      <footer className="land-foot"><span>ANCHORLINE · The Signal Ledger</span><span>Paper trading only. No real money is traded.</span></footer>
    </div>
  );
}
