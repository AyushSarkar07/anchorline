import { getDb, migrate } from '../src/lib/db';
(async () => { process.env.AUTO_MIGRATE = '0'; const db = await getDb(); const ran = await migrate(db); console.log(ran.length ? `applied: ${ran.join(', ')}` : 'schema up to date'); await db.close(); })();
