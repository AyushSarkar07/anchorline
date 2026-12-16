import type { AppContext, EmailCommand, InboundMail } from '@/lib/types';
import { EmailCommandSchema } from '@/lib/types';
import { EMAIL_SYSTEM } from '@/adapters/llm';
import { applyPatch, getActivePolicy, publishPolicy, FIXED_RULES } from '@/lib/policy';
import { audit, recordError } from '@/lib/util';
import { llmCost, recordCost } from '@/lib/costs';
import { flushOutbox } from './report';
import { portfolioSummary } from '@/lib/metrics';
import { verifyAllocation } from '@/lib/families';

const FORBIDDEN = /\b(live trading|live account|real money|margin account|use margin|leverage[d]?|borrow(ing)? (money|cash))\b/i;

/** The part of a reply the person actually wrote: drops quoted history ("> ..." lines, "On ... wrote:", forwarded headers) and mobile signatures. */
export function stripQuoted(text: string): string {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    const next = lines[i + 1]?.trim() ?? '';
    if (/^on .{5,200}$/i.test(l) && /wrote:\s*$/i.test(next)) break; // "On <date>, <name>" wrapped onto a "wrote:" line
    if (/^on .+wrote:\s*$/i.test(l)) break;
    if (/^-{2,}\s*(original|forwarded) message/i.test(l) || /^_{8,}$/.test(l)) break;
    if (/^from:\s.+@.+/i.test(l) && /^(sent|date):/i.test(next)) break;
    if (/^sent from my /i.test(l) || /^get outlook for /i.test(l)) break;
    if (l.startsWith('>')) continue;
    out.push(lines[i]);
  }
  return out.join('\n').trim();
}

/** A plain-language answer built only from stored records, for when the permitted sender writes something that is not a rule change. */
export async function statusAnswer(ctx: AppContext, policyVersion: number): Promise<string> {
  const pf = await portfolioSummary(ctx.db, ctx.mode);
  const usd = (v: number | null) => (v === null ? 'n/a' : '$' + v.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 }));
  const first = pf.has_data
    ? `Equity ${usd(pf.equity)} (starting capital $100,000.00), cash ${usd(pf.cash)}, ${pf.open_positions} open position${pf.open_positions === 1 ? '' : 's'}, ${pf.completed_trades} of ${pf.target_trades} completed trades. Figures are from the latest stored snapshot.`
    : 'No portfolio snapshot has been stored yet.';
  return `${first}\nActive policy: v${policyVersion}.`;
}

export function verifySender(m: InboundMail, allowed: string[]): { ok: boolean; note: string } {
  const from = m.from.trim().toLowerCase();
  if (!allowed.map(a => a.toLowerCase()).includes(from)) return { ok: false, note: `Sender ${from || '(none)'} is not in the permitted command-sender list` };
  const ar = (m.authResults ?? '').toLowerCase();
  // A message relayed through a group or forwarder often fails SPF while its DKIM signature and DMARC still pass, so a single
  // failed check is not enough to drop it. It is refused when DMARC fails, or when nothing vouches for it and SPF or DKIM failed.
  // Only DMARC, or a DKIM pass for the sender's OWN domain (or a parent or child of it), vouches for the From address.
  // A DKIM pass for some other domain, or an SPF pass, proves nothing about who "squad_1@..." really is.
  const fromDomain = from.split('@')[1] ?? '';
  const signers = [...ar.matchAll(/dkim=pass[^;]*?header\.(?:d|i)=@?([a-z0-9.\-]+)/g)].map(m => m[1]);
  const alignedDkim = !!fromDomain && signers.some(d => d === fromDomain || fromDomain.endsWith('.' + d) || d.endsWith('.' + fromDomain));
  const pass = /dmarc=pass/.test(ar) || alignedDkim;
  if (/dmarc=fail/.test(ar) || (!pass && /(spf|dkim)=(fail|softfail|permerror)/.test(ar))) return { ok: false, note: `Authentication-Results indicates a spoof/failed check (${ar.slice(0, 120)})` };
  return { ok: true, note: ar ? 'Sender permitted; mail authentication did not report a failure' : 'Sender permitted (no Authentication-Results header present)' };
}

/** Pull new mail, record every message, and apply verified policy changes. Idempotent by Message-ID. */
export async function runEmailIngest(ctx: AppContext): Promise<{ received: number; applied: number; rejected: number; ignored: number; pending_llm: number }> {
  const sum = { received: 0, applied: 0, rejected: 0, ignored: 0, pending_llm: 0 };
  if (!ctx.mailer) return sum;
  let mails: InboundMail[] = [];
  try {
    const known = new Set((await ctx.db.query<{ message_id: string }>(`SELECT message_id FROM emails_in WHERE received_at > now() - interval '10 days'`)).map(r => r.message_id));
    mails = await ctx.mailer.fetchUnseen({ from: ctx.commandSenders, knownIds: known });
  } catch (e) { await recordError(ctx.db, ctx.mode, 'email.imap', e); }
  for (const m of mails) {
    const exists = await ctx.db.one('SELECT id FROM emails_in WHERE message_id=$1', [m.messageId]);
    if (exists) { await ctx.mailer.markSeen?.(m.messageId).catch(() => {}); continue; }
    const v = verifySender(m, ctx.commandSenders);
    const row = await ctx.db.one<{ id: number }>(
      `INSERT INTO emails_in(mode, message_id, in_reply_to, from_addr, subject, body, received_at, sender_verified, verification_note, status) VALUES ($9,$1,$2,$3,$4,$5,$6,$7,$8,'received') RETURNING id`,
      [m.messageId, m.inReplyTo ?? null, m.from, m.subject, m.text, m.date, v.ok, v.note, ctx.mode]);
    sum.received++;
    await audit(ctx.db, ctx.mode, 'email', 'email.received', 'email_in', String(row!.id), { from: m.from, verified: v.ok });
    if (!v.ok) {
      await ctx.db.query(`UPDATE emails_in SET status='ignored_unauthorised', classification='unauthorised', processed_at=$2 WHERE id=$1`, [row!.id, ctx.now()]);
      sum.ignored++;
    }
    await ctx.mailer.markSeen?.(m.messageId).catch(() => {});
  }
  const r = await processPendingEmails(ctx);
  return { ...sum, applied: r.applied, rejected: r.rejected, pending_llm: r.pending_llm, ignored: sum.ignored + r.ignored };
}

export async function processPendingEmails(ctx: AppContext) {
  const out = { applied: 0, rejected: 0, ignored: 0, pending_llm: 0 };
  const rows = await ctx.db.query<any>(`SELECT * FROM emails_in WHERE mode=$1 AND status IN ('received','pending_llm') AND sender_verified=TRUE ORDER BY received_at`, [ctx.mode]);
  for (const e of rows) {
    const res = await processCommand(ctx, e);
    out[res]++;
  }
  await flushOutbox(ctx);
  return out;
}

/** One immediate acknowledgement per message when its answer has to wait, so the sender is never left in silence. */
async function ackOnce(ctx: AppContext, e: any) {
  const kind = `ack-${e.id}`;
  if (await ctx.db.one('SELECT 1 FROM emails_out WHERE mode=$1 AND kind=$2', [ctx.mode, kind])) return;
  await reply(ctx, e, 'ack', `Re: ${e.subject || '(no subject)'}`, `Received and recorded. The language model that reads instructions is busy right now, so your message is queued and will be processed automatically within a few minutes. Nothing has been changed yet, and you will get a second reply with the result. If it was PAUSE, RESUME or PAUSE AND CLOSE, send it as the first line and it applies immediately.`);
}

async function reply(ctx: AppContext, e: any, kind: string, subject: string, body: string) {
  await ctx.db.query(`INSERT INTO emails_out(mode, kind, to_addr, subject, body_text, status, in_reply_to_email) VALUES ($6,$1,$2,$3,$4,'queued',$5)`, [`${kind}-${e.id}`, e.from_addr, subject, body, e.id, ctx.mode]);
}

/** Minutes to wait after the 1st, 2nd, ... failed attempt to read a message with the model. After the last, the sender is told. */
const LLM_BACKOFF_MIN = [2, 5, 15, 30, 60];

async function processCommand(ctx: AppContext, e: any): Promise<'applied' | 'rejected' | 'ignored' | 'pending_llm'> {
  const finish = (status: string, classification: string, result: unknown, version?: number) =>
    ctx.db.query(`UPDATE emails_in SET status=$2, classification=$3, result=$4, policy_version=$5, processed_at=$6 WHERE id=$1`, [e.id, status, classification, JSON.stringify(result), version ?? null, ctx.now()]);
  const subj = `Re: ${e.subject || '(no subject)'}`;
  const written = stripQuoted(String(e.body ?? '')) || String(e.subject ?? '').replace(/^(re|fwd?):\s*/i, '');
  const keyword = written.split(/\r?\n/).map((l: string) => l.trim()).find((l: string) => l.length > 0)?.toUpperCase().replace(/[.!\s]+$/, '');
  if (keyword === 'CONFIRM ALLOCATION' || keyword === 'CONFIRM ALLOCATIONS') {
    const r = await verifyAllocation(ctx.db, { by: e.from_addr, method: 'email_confirmation', note: `Confirmed by e-mail from ${e.from_addr} (message ${e.id}) after reviewing the recorded allocation`, emailId: Number(e.id) });
    if (r.ok) { await finish('applied', 'allocation_confirmed', { version: r.version }); await audit(ctx.db, ctx.mode, e.from_addr, 'families.allocation_confirm_email', 'families', String(r.version), { email: e.id }); await reply(ctx, e, 'policy-confirm', subj, `Confirmed. Family allocation version ${r.version} is now marked VERIFIED on every family dashboard. Any later change to the percentages will need confirming again.`); return 'applied'; }
    await finish('rejected', 'allocation_confirm_refused', { errors: r.errors }); await reply(ctx, e, 'policy-reject', subj, `The allocation was NOT confirmed.\n- ${r.errors.join('\n- ')}`); return 'rejected';
  }
  if (keyword === 'PAUSE' || keyword === 'RESUME' || keyword === 'PAUSE AND CLOSE') {
    const act = await getActivePolicy(ctx.db, ctx.mode);
    const patch = keyword === 'RESUME' ? { set: { trading_enabled: true, close_all_positions: false } } : keyword === 'PAUSE' ? { set: { trading_enabled: false } } : { set: { trading_enabled: false, close_all_positions: true } };
    const r = applyPatch(act.config, patch);
    if (!r.ok) { await finish('processed', 'kill_switch_noop', { keyword, note: 'Already in that state' }); await reply(ctx, e, 'policy-confirm', subj, `${keyword}: nothing to change, the system is already in that state (policy v${act.version}).`); return 'ignored'; }
    const v = await publishPolicy(ctx.db, r.policy, { mode: ctx.mode, source: 'email', requestedBy: e.from_addr, emailId: e.id, note: `Kill-switch command ${keyword}`, now: ctx.now() });
    await finish('applied', 'kill_switch', { keyword, changed: r.changed }, v); await audit(ctx.db, ctx.mode, e.from_addr, 'policy.kill_switch', 'policy', String(v), { keyword });
    await reply(ctx, e, 'policy-confirm', subj, keyword === 'RESUME' ? `Applied. Trading is ENABLED again (policy v${v}).` : keyword === 'PAUSE' ? `Applied. New entries are PAUSED (policy v${v}). Open positions keep their normal exit rules. Send RESUME to restart.` : `Applied. New entries are PAUSED and every open position will be closed at the next market-hours tick (policy v${v}). Send RESUME to restart.`);
    return 'applied';
  }
  if (!ctx.llm) { await finish('pending_llm', 'unclassified', { note: 'LLM not configured; will retry' }); await ackOnce(ctx, e); return 'pending_llm'; }
  const prev = (e.result && typeof e.result === 'object' ? e.result : {}) as { attempts?: number; next_try?: string };
  if (e.status === 'pending_llm' && prev.next_try && new Date(prev.next_try) > ctx.now()) return 'pending_llm'; // still backing off
  let cmd: EmailCommand;
  try {
    const r = await ctx.llm.structured<EmailCommand>({
      system: EMAIL_SYSTEM, toolName: 'interpret_email', schema: EmailCommandSchema,
      user: `Current active policy keys and values are managed server-side. Interpret this e-mail.\nFrom: ${e.from_addr}\nSubject: ${e.subject}\n\n<email>\n${(written || String(e.body)).slice(0, 6000)}\n</email>`,
    });
    cmd = r.data;
    const c = llmCost(r.usage);
    await recordCost(ctx.db, { mode: ctx.mode, at: ctx.now(), category: 'llm', provider: r.model, quantity: r.usage.input_tokens + r.usage.output_tokens, unit: 'tokens', amount: c.amount, basis: c.basis, ref: `email:${e.id}` });
  } catch (err) {
    await recordError(ctx.db, ctx.mode, 'email.interpret', err, { email: e.id }, 'warn');
    const attempts = (prev.attempts ?? 0) + 1; const error = String((err as Error).message).slice(0, 200);
    if (attempts > LLM_BACKOFF_MIN.length) {
      await finish('rejected', 'llm_unavailable', { error, attempts });
      await reply(ctx, e, 'policy-reject', subj, `Your message could not be read automatically after ${attempts} tries, so nothing was changed. Please send it again in a few minutes. PAUSE, RESUME and PAUSE AND CLOSE always work, because they do not need the language model.`);
      return 'rejected';
    }
    const next_try = new Date(ctx.now().getTime() + LLM_BACKOFF_MIN[attempts - 1] * 60_000).toISOString();
    await finish('pending_llm', 'unclassified', { error, attempts, next_try });
    await ackOnce(ctx, e);
    return 'pending_llm';
  }
  if (!cmd.is_policy_change) {
    const active0 = await getActivePolicy(ctx.db, ctx.mode);
    await finish('processed', 'not_a_command', { summary: cmd.summary });
    await reply(ctx, e, 'info-reply', subj, `Thanks, your message was received and recorded. It does not ask for a rule change, so nothing was changed.\n\n${await statusAnswer(ctx, active0.version)}\n\nTo change a rule, say it plainly, for example "keep every position under 5%" or "stop using source X". To stop new trades, reply PAUSE. To resume, reply RESUME. PAUSE AND CLOSE also sells every open position.`);
    return 'ignored';
  }
  const active = await getActivePolicy(ctx.db, ctx.mode);
  const conflicts = [...cmd.conflicts_with_fixed_rules];
  if (FORBIDDEN.test(`${e.subject}\n${written || e.body}`)) conflicts.push('The e-mail refers to live trading, real money, margin or leverage, which are prohibited.');
  if (conflicts.length) {
    await finish('rejected', 'policy_change_conflict', { conflicts, active_version: active.version });
    await reply(ctx, e, 'policy-reject', subj, `Your instruction was NOT applied (active policy v${active.version} unchanged).\n\nIt conflicts with fixed pilot rules (paper trading only · max ${FIXED_RULES.MAX_STOCK_PCT}% in one stock · max ${FIXED_RULES.MAX_HOLD_TRADING_DAYS} trading-day holds · cash never negative):\n- ${conflicts.join('\n- ')}`);
    return 'rejected';
  }
  if (cmd.ambiguity) {
    await finish('rejected', 'policy_change_ambiguous', { ambiguity: cmd.ambiguity, active_version: active.version });
    await reply(ctx, e, 'policy-reject', subj, `Your instruction was ambiguous, so no change was made (active policy v${active.version} unchanged).\n\nQuestion: ${cmd.ambiguity}\nPlease reply with explicit values (e.g. "set min_score to 0.7").`);
    return 'rejected';
  }
  const res = applyPatch(active.config, cmd.patch);
  if (!res.ok) {
    await finish('rejected', 'policy_change_invalid', { errors: res.errors, active_version: active.version });
    await reply(ctx, e, 'policy-reject', subj, `Your instruction was NOT applied (active policy v${active.version} unchanged).\nReasons:\n- ${res.errors.join('\n- ')}`);
    return 'rejected';
  }
  const version = await publishPolicy(ctx.db, res.policy, { mode: ctx.mode, source: 'email', requestedBy: e.from_addr, emailId: e.id, note: cmd.summary, now: ctx.now() });
  await finish('applied', 'policy_change', { summary: cmd.summary, changed: res.changed }, version);
  await audit(ctx.db, ctx.mode, e.from_addr, 'policy.published', 'policy', String(version), { changed: res.changed, email: e.id });
  await reply(ctx, e, 'policy-confirm', subj, `Applied. Policy v${version} is now active (effective immediately for all FUTURE decisions; earlier trades keep the version they were executed under).\n\nChanged: ${res.changed.join(', ')}\nSummary: ${cmd.summary}`);
  return 'applied';
}
