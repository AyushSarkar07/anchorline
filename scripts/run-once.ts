import { buildLiveContext } from '../src/engine/context';
import { initialise, tick } from '../src/engine/scheduler';
(async () => { const ctx = await buildLiveContext('live'); await initialise(ctx); console.log(await tick(ctx)); await ctx.db.close(); })().catch(e => { console.error(e); process.exit(1); });
