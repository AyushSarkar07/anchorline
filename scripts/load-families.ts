import fs from 'node:fs';
import { getDb } from '../src/lib/db';
import { FAMILY_COUNT } from '../src/lib/families';
/** Usage: npm run families:load -- allocations.csv   (header: family_id,name,allocation_pct) */
(async () => {
  const file = process.argv[2]; if (!file) throw new Error('Usage: families:load -- allocations.csv');
  const rows = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(1).map(l => l.split(',').map(s => s.trim()));
  if (rows.length !== FAMILY_COUNT) throw new Error(`Expected ${FAMILY_COUNT} families, got ${rows.length}`);
  const total = rows.reduce((s, r) => s + Number(r[2]), 0);
  if (Math.abs(total - 100) > 1e-6) throw new Error(`Allocations must total 100%, got ${total}`);
  const db = await getDb();
  await db.tx(async t => { await t.query('DELETE FROM families'); for (const [id, name, pct] of rows) await t.query('INSERT INTO families(id,name,allocation_pct,is_placeholder) VALUES ($1,$2,$3,FALSE)', [id, name, Number(pct)]); });
  console.log('Loaded real family allocations (total 100%).'); await db.close();
})().catch(e => { console.error(e.message); process.exit(1); });
