import { getDb } from '@/lib/db';
import { defaultCalendar } from '@/lib/calendar';
import type { AppContext, LogFn, Mode } from '@/lib/types';
import { AlpacaBroker } from '@/adapters/alpaca';
import { AnthropicLlm, GeminiLlm } from '@/adapters/llm';
import { SmtpImapMailer, mailConfigFromEnv } from '@/adapters/mailer';
import { buildSources } from '@/adapters/news';
import { UNIVERSE } from '@/lib/universe';
import { redact } from '@/lib/util';

export const REPORT_TO_DEFAULT = 'squad_1@pg27.mesaschool.co';

export const consoleLog: LogFn = (level, msg, detail) => {
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg: redact(msg), ...(detail !== undefined ? { detail: JSON.parse(redact(JSON.stringify(detail))) } : {}) });
  (level === 'error' ? console.error : console.log)(line);
};

export interface IntegrationStatus { alpaca: boolean; llm: boolean; mail: boolean; sec_user_agent: boolean; database: 'postgres' | 'pglite' }
export function integrationStatus(env = process.env): Omit<IntegrationStatus, 'database'> {
  return { alpaca: !!(env.ALPACA_KEY_ID && env.ALPACA_SECRET_KEY), llm: !!(env.ANTHROPIC_API_KEY || env.GEMINI_API_KEY), mail: !!mailConfigFromEnv(env), sec_user_agent: !!env.SEC_USER_AGENT };
}

/** Wire the LIVE pilot context from environment variables. Missing integrations stay null → the engine fails closed. */
export async function buildLiveContext(mode: Mode = 'live'): Promise<AppContext> {
  const env = process.env;
  const db = await getDb();
  const broker = env.ALPACA_KEY_ID && env.ALPACA_SECRET_KEY ? new AlpacaBroker(env.ALPACA_KEY_ID, env.ALPACA_SECRET_KEY) : null;
  const pref = (env.LLM_PROVIDER || '').toLowerCase();
  const llm = pref === 'gemini' && env.GEMINI_API_KEY ? new GeminiLlm(env.GEMINI_API_KEY)
    : env.ANTHROPIC_API_KEY && pref !== 'gemini' ? new AnthropicLlm(env.ANTHROPIC_API_KEY)
    : env.GEMINI_API_KEY ? new GeminiLlm(env.GEMINI_API_KEY) : null;
  const mc = mailConfigFromEnv(env);
  const mailer = mc ? new SmtpImapMailer(mc) : null;
  const ua = env.HTTP_USER_AGENT || 'AnchorlinePilot/1.0 (paper-trading research)';
  const symbols = Object.keys(UNIVERSE);
  const sources = buildSources({ broker, userAgent: ua, secUserAgent: env.SEC_USER_AGENT, blsUserAgent: env.BLS_USER_AGENT, getSymbols: () => symbols });
  const commandSenders = resolveCommandSenders(env);
  return { db, mode, broker, llm, mailer, sources, calendar: defaultCalendar, now: () => new Date(), log: consoleLog, reportTo: env.REPORT_TO || REPORT_TO_DEFAULT, commandSenders, maxPriceAgeSeconds: Number(env.MAX_PRICE_AGE_SECONDS ?? 180) };
}

/**
 * Who may send commands. COMMAND_SENDERS is the permanent list. A trial address (TRIAL_SENDERS) is added ONLY until
 * TRIAL_SENDERS_UNTIL, so a test sender can never outlive its window, even if nobody remembers to remove it.
 */
export function resolveCommandSenders(env: Record<string, string | undefined>, nowMs = Date.now()): string[] {
  const split = (v?: string) => (v ?? '').split(',').map(s => s.trim()).filter(Boolean);
  const main = split(env.COMMAND_SENDERS || REPORT_TO_DEFAULT);
  const until = env.TRIAL_SENDERS_UNTIL ? Date.parse(env.TRIAL_SENDERS_UNTIL) : NaN;
  return Number.isFinite(until) && nowMs < until ? [...main, ...split(env.TRIAL_SENDERS)] : main;
}
