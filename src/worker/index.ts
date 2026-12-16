import http from 'node:http';
import { buildLiveContext, consoleLog, integrationStatus } from '@/engine/context';
import { initialise, tick } from '@/engine/scheduler';
import { recordError } from '@/lib/util';
import { migrate } from '@/lib/db';
import { audit } from '@/lib/util';

/**
 * Long-running autonomous worker. Deploy this as its own process (Railway / Fly / Render / a VM) — NOT inside a
 * serverless request. All state lives in Postgres, so restarts are safe (job slots + client_order_ids are idempotent).
 */
async function main() {
  const ctx = await buildLiveContext('live');
  const st = integrationStatus();
  ctx.log('info', 'worker starting', { ...st, db: ctx.db.kind });
  if (!st.alpaca) ctx.log('warn', 'ALPACA_KEY_ID/ALPACA_SECRET_KEY missing, trading is DISABLED (fail closed)');
  if (!st.llm) ctx.log('warn', 'no LLM key (GEMINI_API_KEY or ANTHROPIC_API_KEY), news will not be analysed');
  if (!st.mail) ctx.log('warn', 'SMTP_*/IMAP_* missing, reports cannot be sent and commands cannot be read');
  if (process.env.DATABASE_URL) ctx.log('info', 'migrations applied', await migrate(ctx.db));
  await initialise(ctx);
  // Report which integrations this process holds, so the dashboard (which never sees the secrets) can show the truth.
  const report = () => audit(ctx.db, 'live', 'worker', 'worker.integrations', undefined, undefined, st).catch(() => {});
  await report(); setInterval(report, 30 * 60_000);

  let busy = false; let lastTick: Date | null = null;
  const run = async () => {
    if (busy) return; busy = true;
    try { const r = await tick(ctx); lastTick = new Date(); if (r.ran.length || r.skipped.length) consoleLog('info', 'tick', r); }
    catch (e) { consoleLog('error', 'tick failed', { error: String(e) }); await recordError(ctx.db, 'live', 'scheduler', e).catch(() => {}); }
    finally { busy = false; }
  };
  await run();
  const timer = setInterval(run, Number(process.env.TICK_MS ?? 30_000));

  const port = Number(process.env.PORT ?? 8080);
  const server = http.createServer((req, res) => {
    if (req.url === '/healthz') { res.writeHead(lastTick && Date.now() - lastTick.getTime() < 180_000 ? 200 : 503, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: !!lastTick, last_tick: lastTick, integrations: st })); }
    else { res.writeHead(404); res.end(); }
  }).listen(port, () => consoleLog('info', `health endpoint on :${port}/healthz`));

  const stop = async (sig: string) => { consoleLog('info', `received ${sig}, shutting down`); clearInterval(timer); server.close(); await ctx.db.close().catch(() => {}); process.exit(0); };
  process.on('SIGTERM', () => void stop('SIGTERM')); process.on('SIGINT', () => void stop('SIGINT'));
}
main().catch(e => { console.error('fatal', e); process.exit(1); });
