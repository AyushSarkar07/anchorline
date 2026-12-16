import { buildLiveContext } from '../src/engine/context';
import { initialise } from '../src/engine/scheduler';
import { seedDemo } from '../src/demo/seed';
/** One-off bootstrap for a fresh database: default policy, sources, 14 family rows, and the watermarked DEMO replay. */
(async () => {
  const ctx = await buildLiveContext('live'); await initialise(ctx);
  const r = await seedDemo(ctx.db); console.log('live policy + sources + families ready; demo replay seeded:', r);
  await ctx.db.close();
})().catch(e => { console.error(e); process.exit(1); });
