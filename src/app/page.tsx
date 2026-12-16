import { redirect } from 'next/navigation';
import { getSession, homeFor, publicReviewEnabled } from '@/lib/auth';
import { FIXED_RULES } from '@/lib/policy';
import { landingFacts, nextMarketMoment } from '@/lib/landing';
import { Countdown } from '@/components/Countdown';

const STEPS: [string, string][] = [
  ['News discovered', 'Filings, wires and central-bank releases are fetched, de-duplicated and stored with their original link and timestamps.'],
  ['AI analysis', 'A language model returns a structured reading of the event: what happened, direction, materiality, contradictions, reasons not to trade.'],
  ['Opportunity scoring', 'Seven explained factors become a score. The outcome is TRADE, WATCH or REJECT, and all three are recorded.'],
  ['Risk validation', 'A separate deterministic engine runs the checks. The model cannot bypass it, and any unknown input fails closed.'],
  ['Paper order execution', 'Orders go to an Alpaca paper account only. A position exists when the broker reports a fill, not when a request succeeds.'],
  ['Position monitoring', 'Open positions are reconciled with the broker and carry a countdown to their mandatory exit.'],
  ['Trade exit', 'Every position is sold automatically before its third trading day ends, calendar-aware, with retries and alerts.'],
  ['Source reliability learning', 'The result updates the score of each source that triggered the trade. One lucky win cannot make a source trusted.'],
];

export default async function Home() {
  const s = await getSession();
  if (s) redirect(homeFor(s.role));
  const f = await landingFacts(); const nowIso = new Date().toISOString(); const mm = nextMarketMoment();
  const go = (path: string) => (publicReviewEnabled() ? `/review?next=${encodeURIComponent(path)}` : '/login');
  const INDEX: [string, string, string, string, string][] = [
    ['Decision Ledger', 'Every decision with its news, reasoning, score and risk checks.', f ? `${f.decisions} decisions` : '', '/ops/ledger', '01'],
    ['Portfolio', 'Positions, cash, returns and the equity curve.', f ? `${f.open} open · ${f.trades} trades` : '', '/ops/portfolio', '02'],
    ['Source Intelligence', 'How far each news source is trusted, and how that changed.', f ? `${f.sources} sources` : '', '/ops/sources', '03'],
    ['Risk Monitor', 'Positions against the cap, exit countdowns, rules re-checked from the records.', f ? `${f.passing} of ${f.total} hold` : '', '/ops/risk', '04'],
    ['Owner view', 'The one-page answer for Mr Anand.', '', '/owner', '05'],
  ];
  return (
    <div className="land">
      {f && (
        <div className="live-bar" role="status">
          <span><i className="dot" aria-hidden="true" />Live paper pilot</span>
          {f.cycleMinutes !== null && <span>Last cycle {f.cycleMinutes === 0 ? 'under a minute' : `${f.cycleMinutes} min`} ago</span>}
          <span>{f.passing} of {f.total} rules hold</span>
          <Countdown label={mm.label} at={mm.at} serverNow={nowIso} />
          <a href="/status">System status</a>
        </div>
      )}
      <a className="skip" href="#main">Skip to content</a>
      <header className="land-nav">
        <div className="brand"><span className="anchor">⚓</span>ANCHORLINE</div>
        <nav aria-label="Primary"><a href="#trace">How a decision is traced</a><a href="#rules">Fixed rules</a><a href="#views">Who sees what</a><a href="/verify">Verify a trade</a><a href="/status">Status</a><a href="/tutorial">Tutorial</a></nav>
      </header>
      <main id="main">
        <section className="land-hero" aria-labelledby="h1">
          <div>
            <p className="eyebrow">Autonomous paper-trading operations</p>
            <h1 id="h1">Every decision has a signal. Every signal has a reason.</h1>
            <p className="lede">Anchorline is a paper-trading pilot for a family office in Coimbatore. It reads the news, buys US stocks only when the evidence is there, and sells every position within three trading days. Each trade keeps its reason and its source.</p>
            <div className="actions"><a className="btn primary" href={publicReviewEnabled() ? '/review' : '/login'}>{publicReviewEnabled() ? 'Open the live dashboard' : 'Sign in to the ledger'}</a><a className="btn line" href="/verify">How to verify</a></div>
          </div>
          {f && f.equity !== null ? (
            <dl className="facts" aria-label="The pilot right now">
              <div><dt>The pilot right now</dt><dd className="num">${Math.round(f.equity).toLocaleString('en-US')} {f.returnPct !== null && <span className="muted-d">{f.returnPct >= 0 ? '+' : ''}{f.returnPct.toFixed(2)}%</span>}</dd></div>
              <div><dt>Completed trades</dt><dd className="num">{f.completed} <span className="muted-d">of {f.target}, never forced</span></dd></div>
              <div><dt>Open positions</dt><dd className="num">{f.open}{f.cashPct !== null && <span className="muted-d"> · {f.cashPct.toFixed(0)}% cash</span>}</dd></div>
              <div><dt>Largest position</dt><dd className="num">{f.largestPct !== null ? `${f.largestPct.toFixed(1)}%` : 'none'} <span className="muted-d">of the {FIXED_RULES.MAX_STOCK_PCT}% cap</span></dd></div>
              <div><dt>Rules holding</dt><dd className="num">{f.passing} of {f.total}</dd></div>
              <div><dt>Pilot window</dt><dd>14 – 23 December 2026 <span className="muted-d">· paper money only</span></dd></div>
            </dl>
          ) : (
            <dl className="facts" aria-label="The pilot at a glance">
              <div><dt>Capital</dt><dd>${FIXED_RULES.STARTING_CAPITAL.toLocaleString()} paper</dd></div>
              <div><dt>Pilot window</dt><dd>14 – 23 December 2026</dd></div>
              <div><dt>Target</dt><dd>{FIXED_RULES.TARGET_COMPLETED_TRADES} completed trades, never forced</dd></div>
            </dl>
          )}
        </section>
        <p className="strip" aria-label="Sources it reads">Reads · SEC Form 8-K · Alpaca news · PR Newswire · Federal Reserve</p>
        <section className="land-sec" id="browse" aria-labelledby="h-browse">
          <h2 id="h-browse">Browse the live dashboards</h2>
          <p>Open to anyone. Every figure comes from the broker or the database.</p>
          <ol className="index">{INDEX.map(([name, desc, count, path, n]) => (
            <li key={name}><a href={go(path)}><span className="n">{n}</span><span><b>{name}</b><span className="d">{desc}</span></span><span className="c">{count}</span><span className="go" aria-hidden="true">→</span></a></li>
          ))}</ol>
        </section>
        <section className="land-sec" id="trace" aria-labelledby="h-trace">
          <h2 id="h-trace">One trade, traced from headline to lesson</h2>
          <p>The Decision Ledger gives every position a single page with its original news link, the model’s reasoning, the score breakdown, each risk check, the broker’s order and fills, the exit, and what the sources learned.</p>
          <ol className="trace" style={{ marginTop: 26 }}>{STEPS.map(([t, d], i) => <li key={t}><span className="n">{String(i + 1).padStart(2, '0')}</span><div><b>{t}</b><span>{d}</span></div></li>)}</ol>
        </section>
        <section className="land-sec" id="rules" aria-labelledby="h-rules">
          <h2 id="h-rules">Four rules no e-mail, setting or model can change</h2>
          <p>They are constants in the code. Everything else (score thresholds, position size, watch-lists) is a versioned policy that Karthik can change by e-mail. Every trade records the version it ran under.</p>
          <div className="rules">
            <div><b>Paper only</b><span>The trading endpoint is hard-wired to the Alpaca paper API. No live account, no real money.</span></div>
            <div><b>{FIXED_RULES.MAX_STOCK_PCT}% per stock</b><span>No holding may exceed {FIXED_RULES.MAX_STOCK_PCT}% of portfolio equity, measured on current market value.</span></div>
            <div><b>{FIXED_RULES.MAX_HOLD_TRADING_DAYS} trading days</b><span>Every position is closed automatically within three trading days of entry.</span></div>
            <div><b>Cash ≥ $0</b><span>Pending orders reserve cash. No margin, no borrowing.</span></div>
          </div>
        </section>
        <section className="land-sec" id="views" aria-labelledby="h-views">
          <h2 id="h-views">Three views of one ledger</h2>
          <div className="views">
            <div><h3>Investment operations</h3><p>For Karthik. Every trade, its evidence, the risk checks, source reliability, e-mail commands, policy versions, daily cost and system health.</p></div>
            <div><h3>Owner overview</h3><p>For Mr Anand. It answers three questions: is the portfolio growing, is the system running, is it inside its rules.</p></div>
            <div><h3>Family portfolio</h3><p>For each of the 14 families. Only that family’s share. Nothing about any other family is sent to the browser.</p></div>
          </div>
        </section>
        <section className="land-sec" aria-labelledby="h-honest">
          <h2 id="h-honest">What is real and what is not</h2>
          <p>The pilot runs on an Alpaca paper account from 14 to 23 December 2026 with ${FIXED_RULES.STARTING_CAPITAL.toLocaleString()} of simulated capital. Every figure on the dashboards comes from the broker or the database. A quiet day is a valid, explained outcome, and the {FIXED_RULES.TARGET_COMPLETED_TRADES}-trade target is shown as a count and never forced.</p>
        </section>
      </main>
      <footer className="land-foot"><span>ANCHORLINE · The Signal Ledger</span><span>Paper trading only. No real money is traded.</span></footer>
    </div>
  );
}
