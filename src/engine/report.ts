import type { AppContext } from '@/lib/types';
import { fmtIST, fmtET, etDate } from '@/lib/calendar';
import { costSummary, openPositionsLive, pilotSessions, portfolioSummary, tradeList, holdingRemaining } from '@/lib/metrics';
import { getActivePolicy } from '@/lib/policy';
import { usd, pctf, recordError, audit } from '@/lib/util';
import { dailyCostRollup, ensureFixedCosts } from '@/lib/costs';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

export interface ReportModel { date: string; text: string; html: string; subject: string }

/** Build the daily report purely from database records (the same functions the dashboards use). */
export async function buildDailyReport(ctx: AppContext, tradeDate: string): Promise<ReportModel> {
  const db = ctx.db; const mode = ctx.mode; const now = ctx.now();
  const sess = ctx.calendar.session(tradeDate);
  const [pf, pol, open, sessions] = [await portfolioSummary(db, mode), await getActivePolicy(db, mode), await openPositionsLive(db, mode), await pilotSessions(db, mode, now, ctx.calendar)];
  const dayStart = new Date(now.getTime() - 24 * 3600_000);
  const events = await db.query<any>(`SELECT e.headline, e.url, e.publisher, e.published_at, e.status, e.status_note, o.decision, o.score, o.ticker, o.reasons FROM news_events e LEFT JOIN opportunities o ON o.event_id=e.id WHERE e.mode=$1 AND e.discovered_at >= $2 AND e.status <> 'duplicate' ORDER BY COALESCE(o.score,0) DESC, e.published_at DESC LIMIT 12`, [mode, dayStart]);
  const counts = await db.one<any>(`SELECT COUNT(*)::int AS events, COUNT(*) FILTER (WHERE status='duplicate')::int AS dups FROM news_events WHERE mode=$1 AND discovered_at >= $2`, [mode, dayStart]);
  const opps = await db.query<any>(`SELECT decision, COUNT(*)::int AS n FROM opportunities WHERE mode=$1 AND created_at >= $2 GROUP BY decision`, [mode, dayStart]);
  const newTrades = await tradeList(db, mode, `AND t.created_at >= $2 AND t.status NOT IN ('rejected','cancelled')`, [dayStart]);
  const closed = await tradeList(db, mode, `AND t.status='closed' AND t.exit_at >= $2`, [dayStart]);
  const jobs = await db.query<any>(`SELECT job, status, MAX(finished_at) AS at FROM job_runs WHERE started_at >= $1 GROUP BY job, status`, [dayStart]);
  const failedJobs = jobs.filter((j: any) => j.status === 'failed');
  const errs = await db.query<any>(`SELECT component, message, at FROM system_errors WHERE mode=$1 AND at >= $2 ORDER BY at DESC LIMIT 8`, [mode, dayStart]);
  const mails = await db.query<any>(`SELECT kind, status FROM emails_out WHERE mode=$2 AND created_at >= $1 AND status='failed'`, [dayStart, mode]);
  const blocked = await db.query<any>(`SELECT ticker, risk_result FROM opportunities WHERE mode=$1 AND created_at >= $2 AND status IN ('risk_blocked','broker_not_configured')`, [mode, dayStart]);
  await ensureFixedCosts(db, mode, now);
  const costs = await dailyCostRollup(db, mode, etDate(now));
  const costKnown = costs.reduce((s, r) => s + Number(r.amount ?? 0), 0);
  const costUnknown = costs.filter(r => r.amount == null || r.basis === 'not_configured').map(r => r.category);
  const cs = await costSummary(db, mode, 5);
  const demo = mode === 'demo';
  const subject = `${demo ? '[DEMO] ' : ''}ANCHORLINE daily report: ${tradeDate} (${newTrades.length} new, ${closed.length} closed, equity ${pf.equity != null ? usd(pf.equity, 0) : 'n/a'})`;

  const L: string[] = []; const H: string[] = [];
  const h = (t: string) => { L.push('', t.toUpperCase(), '='.repeat(t.length)); H.push(`<h2>${esc(t)}</h2>`); };
  const p = (t: string) => { L.push(t); H.push(`<p>${esc(t)}</p>`); };
  const li = (items: string[]) => { for (const i of items) L.push(`  • ${i}`); H.push('<ul>' + items.map(i => `<li>${esc(i)}</li>`).join('') + '</ul>'); };

  L.push(`ANCHORLINE: The Signal Ledger${demo ? '  [DEMO DATA, NOT THE LIVE PILOT]' : ''}`);
  H.push(`<h1>ANCHORLINE: The Signal Ledger${demo ? ' <span style="color:#b45309">[DEMO DATA]</span>' : ''}</h1>`);
  p(`Report for US session ${tradeDate}${sess ? ` (opens ${fmtIST(sess.open)}, closes ${fmtIST(sess.close)} = ${fmtET(sess.open)}–${fmtET(sess.close)}${sess.early ? ', EARLY CLOSE' : ''})` : '. US market is CLOSED today'}. Generated ${fmtIST(now)}. Active policy v${pol.version}.`);

  h('1. Market assessment');
  p(`News discovered in the last 24h: ${counts?.events ?? 0} items (${counts?.dups ?? 0} duplicates merged). Opportunities evaluated: ${opps.map(o => `${o.n} ${o.decision}`).join(', ') || 'none'}.`);
  if (events.length) li(events.map((e: any) => `${e.ticker ? e.ticker + ' · ' : ''}${e.headline}, ${e.publisher}${e.decision ? ` → ${e.decision} (score ${Number(e.score).toFixed(2)})` : ` → ${e.status}${e.status_note ? ': ' + e.status_note : ''}`}  ${e.url}`));
  else p('No significant news items were discovered.');

  h('2. Trades made');
  if (newTrades.length) {
    li(newTrades.map((t: any) => `${t.ticker} (${t.company}), ${t.entry_qty ? `bought ${t.entry_qty} @ ${usd(t.entry_price)}` : 'order ' + t.status}; ${t.allocation_pct != null ? Number(t.allocation_pct).toFixed(2) + '% of portfolio' : 'allocation pending fill'}; score ${Number(t.score).toFixed(2)}. News: "${t.headline}" ${t.news_url}. Why: ${t.explanation}. Risk checks: ${(t.risk_checks ?? []).filter((c: any) => c.passed).length}/${(t.risk_checks ?? []).length} passed.`));
  } else {
    const why: string[] = [];
    if (!ctx.llm) why.push('the LLM integration is not configured, so no news could be analysed');
    if (!ctx.broker) why.push('the Alpaca paper broker is not configured');
    if (!pol.config.trading_enabled) why.push('trading is disabled by the active policy');
    if (blocked.length) why.push(`${blocked.length} eligible opportunit${blocked.length === 1 ? 'y was' : 'ies were'} stopped by the risk engine (${[...new Set(blocked.flatMap((b: any) => (b.risk_result?.failed ?? [])))].join(', ') || 'see ledger'})`);
    const w = opps.find(o => o.decision === 'WATCH')?.n ?? 0; const r = opps.find(o => o.decision === 'REJECT')?.n ?? 0;
    if (w) why.push(`${w} item(s) were put on WATCH: relevant but not yet confirmed`);
    if (r) why.push(`${r} item(s) were rejected: insufficient materiality, evidence, direction or source reliability`);
    if (!events.length) why.push('no sufficiently relevant news arrived');
    p(`NO NEW TRADES. This is a deliberate quiet day, not a fault: ${why.join('; ') || 'no opportunity cleared the evidence threshold'}. The system never forces trades to hit the 20-trade target.`);
  }

  h('3. Open positions');
  if (open.length) li(open.map((t: any) => { const rem = holdingRemaining(t.deadline_at, now, ctx.calendar); return `${t.ticker}: entered ${t.entry_at ? fmtIST(t.entry_at) : 'n/a'}, market value ${usd(t.market_value)}, unrealised ${usd(t.unrealised_pnl)}, exposure ${t.exposure_pct != null ? t.exposure_pct.toFixed(2) + '%' : 'n/a'}; forced exit in ${rem.label}. Thesis: ${t.invalidation ? 'valid unless, ' + t.invalidation : 'see ledger'}`; }));
  else p('No open positions.');

  h('4. Closed positions (last 24h)');
  if (closed.length) li(closed.map((t: any) => `${t.ticker}: ${usd(t.entry_price)} → ${usd(t.exit_price)}, realised ${usd(t.realised_pnl)} (${pctf(t.return_pct)}); thesis ${t.thesis_correct ? 'SUPPORTED' : 'NOT supported'}; source impact: ${Object.entries(t.source_scores_after ?? {}).map(([s, v]: any) => `${s} ${v.before.toFixed(2)}→${v.after.toFixed(2)}`).join(', ') || 'n/a'}`));
  else p('No positions closed in the last 24h.');

  h('5. Portfolio summary');
  if (pf.has_data) li([
    `Starting capital ${usd(pf.starting_capital)} · Equity ${usd(pf.equity)} · Cash ${usd(pf.cash)} · Invested ${usd(pf.invested)}`,
    `Realised P&L ${usd(pf.realised_pnl)} · Unrealised P&L ${usd(pf.unrealised_pnl)} · Total return ${pctf(pf.total_return_pct)} (= (equity − ${usd(pf.starting_capital, 0)}) ÷ ${usd(pf.starting_capital, 0)})`,
    `Largest single-stock exposure ${pf.max_exposure_pct?.toFixed(2)}% (hard cap 10%) · Open positions ${pf.open_positions} · Completed trades ${pf.completed_trades} of ${pf.target_trades} target`,
  ]); else p(`No broker snapshot recorded yet. Completed trades: ${pf.completed_trades} of ${pf.target_trades} target.`);

  h('6. System health');
  const missed = sessions.filter(s => s.state === 'missed');
  li([
    failedJobs.length ? `Failed workflows: ${failedJobs.map((j: any) => j.job).join(', ')}` : 'All scheduled workflows that ran completed successfully.',
    errs.length ? `Recent errors: ${errs.map((e: any) => `${e.component}: ${e.message}`.slice(0, 120)).join(' | ')}` : 'No API, e-mail or execution errors in the last 24h.',
    mails.length ? `${mails.length} outbound e-mail(s) failed and will be retried.` : 'All outbound e-mails delivered.',
    missed.length ? `DISCLOSURE: pilot session(s) ${missed.map(m => m.date).join(', ')} occurred before this system began operating; they were not backfilled and no trades were invented for them.` : 'No pilot sessions missed.',
    `Operating cost today: ${usd(costKnown, 4)} known${costUnknown.length ? `, NOT CONFIGURED / unknown: ${[...new Set(costUnknown)].join(', ')}` : ''}. Cumulative known pilot cost ${usd(cs.known_total, 4)}.`,
  ]);
  const text = L.join('\n');
  const html = `<div style="font-family:Georgia,serif;max-width:760px;color:#0b1b34">${H.join('')}</div>`;
  return { date: tradeDate, text, html, subject };
}

/** Create (once per date) and send the daily report. Idempotent; a quiet day still sends. */
export async function sendDailyReport(ctx: AppContext, tradeDate: string): Promise<'sent' | 'already_sent' | 'queued_failed'> {
  const existing = await ctx.db.one<any>(`SELECT id, status FROM emails_out WHERE mode=$2 AND kind='daily-report' AND report_date=$1`, [tradeDate, ctx.mode]);
  if (existing?.status === 'sent') return 'already_sent';
  if (!existing) {
    const r = await buildDailyReport(ctx, tradeDate);
    await ctx.db.query(`INSERT INTO emails_out(mode, kind, to_addr, subject, body_text, body_html, status, report_date) VALUES ($6,'daily-report',$1,$2,$3,$4,'queued',$5) ON CONFLICT (mode, kind, report_date) DO NOTHING`, [ctx.reportTo, r.subject, r.text, r.html, tradeDate, ctx.mode]);
  }
  await flushOutbox(ctx);
  const after = await ctx.db.one<any>(`SELECT status FROM emails_out WHERE mode=$2 AND kind='daily-report' AND report_date=$1`, [tradeDate, ctx.mode]);
  return after?.status === 'sent' ? 'sent' : 'queued_failed';
}

/** Send every queued/failed e-mail (max 5 attempts). Failures are logged and retried on the next tick. */
export async function flushOutbox(ctx: AppContext): Promise<{ sent: number; failed: number }> {
  let sent = 0; let failed = 0;
  const rows = await ctx.db.query<any>(`SELECT * FROM emails_out WHERE mode=$1 AND status IN ('queued','failed') AND attempts < 5 ORDER BY created_at`, [ctx.mode]);
  for (const m of rows) {
    if (!ctx.mailer) { await ctx.db.query(`UPDATE emails_out SET status='failed', last_error='Mailer not configured (SMTP_* env vars)' WHERE id=$1`, [m.id]); failed++; continue; }
    try {
      const inReplyTo = m.in_reply_to_email ? (await ctx.db.one<any>('SELECT message_id FROM emails_in WHERE id=$1', [m.in_reply_to_email]))?.message_id : undefined;
      const r = await ctx.mailer.send({ to: m.to_addr, subject: m.subject, text: m.body_text, html: m.body_html ?? undefined, inReplyTo });
      await ctx.db.query(`UPDATE emails_out SET status='sent', attempts=attempts+1, sent_at=$2, message_id=$3, last_error=NULL WHERE id=$1`, [m.id, ctx.now(), r.messageId]);
      await audit(ctx.db, ctx.mode, 'system', 'email.sent', 'email_out', String(m.id), { kind: m.kind, to: m.to_addr });
      sent++;
    } catch (e) {
      failed++;
      const msg = (e instanceof Error ? e.message : String(e)).slice(0, 250);
      await ctx.db.query(`UPDATE emails_out SET status='failed', attempts=attempts+1, last_error=$2 WHERE id=$1`, [m.id, msg]);
      await recordError(ctx.db, ctx.mode, 'email.send', e, { id: m.id, kind: m.kind });
    }
  }
  return { sent, failed };
}
