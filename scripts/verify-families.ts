import { getDb } from '../src/lib/db';
import { verifyAllocation } from '../src/lib/families';
/** Usage: npm run families:verify -- "Your name" "Where the figures came from"   Records an operator sign-off on the CURRENT allocation version. */
(async () => {
  const [by, note] = process.argv.slice(2); if (!by || !note) throw new Error('Usage: families:verify -- "<name>" "<basis, at least a sentence>"');
  const db = await getDb();
  const r = await verifyAllocation(db, { by, method: 'operator_statement', note });
  if (!r.ok) { console.error('Not confirmed:\n- ' + r.errors.join('\n- ')); process.exit(1); }
  console.log(`Allocation version ${r.version} is confirmed.`); await db.close();
})().catch(e => { console.error(e.message); process.exit(1); });
