import { getDb } from '@/lib/db';
import { requireRole } from '@/lib/auth';
import { DemoBanner, DemoTag } from '@/components/Shell';
import { Stat, Usd, Pct, LineChart, Table, Status, Time, Pill, Bar } from '@/components/ui';
import { familyViewForSession, validateAllocations } from '@/lib/families';
import { FIXED_RULES } from '@/lib/policy';
import { VIEWER_SAMPLE_FAMILY } from '@/lib/access';
import { VERIFY_METHOD_LABEL } from '@/lib/families';
import { fmtIST } from '@/lib/calendar';
export const dynamic = 'force-dynamic';

/** A family representative can only ever see the family bound to their session — there is no id in the URL to tamper with. */
export default async function FamilyPage() {
  const { session, mode } = await requireRole('family', 'viewer', 'auditor');
  const db = await getDb();
  const v = await familyViewForSession(db, mode, session.role === 'viewer' || session.role === 'auditor' ? { role: 'family', family: VIEWER_SAMPLE_FAMILY } : session, FIXED_RULES.STARTING_CAPITAL);
  const alloc = await validateAllocations(db);
  return (
    <>
      <DemoBanner mode={mode} />
      <><a className="skip" href="#main">Skip to content</a><main className="owner" id="main">
        <div className="topbar"><div><div className="brand">⚓ ANCHORLINE</div><h1>{v ? v.family.name : 'Family portfolio'} <DemoTag mode={mode} /></h1><div className="sub">Your family's share of the Anchorline Capital pilot portfolio</div></div><div style={{ fontSize: 13 }}><a href="/tutorial">Tutorial</a>{session.role !== 'viewer' && <> · <a href="/logout">Sign out</a></>}</div></div>
        {!v && <div className="banner err">No family is mapped to this access code.</div>}
        {v && (<>
          {v.family.is_placeholder
            ? <div className="banner demo" role="note"><b>ILLUSTRATIVE ALLOCATION.</b> Actual client ownership data has not been supplied. Every family is shown an equal share ({v.family.allocation_pct.toFixed(4)}% when rounded, exactly {v.family.share_label}) of the pooled portfolio so each family view can be shown. These figures are not your family's real ownership.</div>
            : <div className="banner info" role="note">{v.family.verification ? <Pill kind="ok">VERIFIED ALLOCATION</Pill> : <Pill kind="mid">RECORDED ALLOCATION</Pill>} Your family's ownership is {v.family.allocation_pct.toFixed(4)}% of the pooled portfolio (allocation version {v.family.version}).{v.family.verification ? ` Confirmed by ${VERIFY_METHOD_LABEL[v.family.verification.method] ?? v.family.verification.method} on ${fmtIST(v.family.verification.at)}. Basis: ${v.family.verification.note}` : ' Awaiting confirmation.'}</div>}
          <section className="statement" aria-label="Statement of your family's share">
            <header><p className="eyebrow">Private statement</p><h2>Statement of account</h2><p className="muted">{v.family.name} · allocation version {v.family.version} · valued on the latest recorded snapshot</p></header>
            <dl>
              <div><dt>Initial capital</dt><dd><Usd v={v.initial_capital} d={0} /></dd><dd className="n">{v.family.allocation_pct.toFixed(4)}% of ${FIXED_RULES.STARTING_CAPITAL.toLocaleString()}{v.family.is_placeholder ? ' (illustrative)' : ''}</dd></div>
              <div><dt>Realised return</dt><dd><Usd v={v.realised_pnl} d={0} signed /></dd><dd className="n">closed trades, your share</dd></div>
              <div><dt>Unrealised return</dt><dd><Usd v={v.unrealised_pnl} d={0} signed /></dd><dd className="n">open positions, your share</dd></div>
              <div className="total"><dt>Current value</dt><dd><Usd v={v.current_value} d={0} /></dd><dd className="n">overall portfolio return <b><Pct v={v.total_return_pct} /></b></dd></div>
            </dl>
          </section>
          <h2>Growth of your share</h2>
          <LineChart title="Value of your family's share" xLabel="Time (IST)" yLabel="Your share (USD)" points={v.growth.map(g => ({ x: g.at, y: g.value }))} baseline={{ y: v.initial_capital, label: 'Your initial capital' }} fmt={x => '$' + Math.round(x).toLocaleString()} />
          <div className="grid g2" style={{ marginTop: 14 }}>
            <div><h2>What your money is invested in</h2><Table head={['Stock', 'Your value', '% of portfolio']} right={[1, 2]} empty="Fully in cash. No open positions." rows={v.exposures.map(e => [<b key="a">{e.symbol}</b>, <Usd key="b" v={e.value} />, <Pct key="c" v={e.pct_of_family} signed={false} />])} /></div>
            <div><h2>Portfolio status</h2><ul><li>Positions are bought only for a specific news event and sold within 3 trading days.</li><li>No single stock may exceed 10% of the portfolio.</li><li>All trades are simulated (paper), no real money is at risk during the pilot.</li></ul></div>
          </div>
          <h2>Recent activity</h2>
          <Table head={['When', 'Stock', 'Reason (news)', 'Status', 'Your result']} right={[4]} empty="No trades yet." rows={v.recent.map(r => [<Time key="a" d={r.at} />, <b key="b">{r.ticker}</b>, r.headline, <Status key="c" s={r.status} />, r.pnl != null ? <Usd key="d" v={r.pnl} d={0} signed /> : <Pill key="d" kind="info">open</Pill>])} />
        </>)}
      </main></>
    </>
  );
}
