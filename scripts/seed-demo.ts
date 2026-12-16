import { getDb } from '../src/lib/db';
import { seedDemo } from '../src/demo/seed';
(async () => { const db = await getDb(); const r = await seedDemo(db); console.log('demo replay seeded (mode=demo):', r); await db.close(); })().catch(e => { console.error(e); process.exit(1); });
