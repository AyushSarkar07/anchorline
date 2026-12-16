import fs from 'node:fs';
import { getDb } from '../src/lib/db';
import { saveRealAllocations } from '../src/lib/families';
/** Usage: npm run families:load -- allocations.csv   (header: family_id,name,allocation_pct). Same validation as the dashboard. */
(async () => {
  const file = process.argv[2]; if (!file) throw new Error('Usage: families:load -- allocations.csv');
  const rows = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(1).map(l => l.split(',').map(s => s.trim())).map(([id, name, pct]) => ({ id, name, pct }));
  const db = await getDb();
  const r = await saveRealAllocations(db, { user: 'cli', role: 'karthik', demoOnly: false, mode: 'live' }, rows);
  if (!r.ok) { console.error('Rejected, nothing saved:\n- ' + r.errors.join('\n- ')); process.exit(1); }
  console.log(`Saved allocation version ${r.version}.`); await db.close();
})().catch(e => { console.error(e.message); process.exit(1); });
