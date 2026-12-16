import fs from 'node:fs';
import path from 'node:path';

/** Minimal async DB interface implemented by node-postgres (production) and PGlite (local/tests). */
export interface Db {
  query<T = any>(sql: string, params?: any[]): Promise<T[]>;
  one<T = any>(sql: string, params?: any[]): Promise<T | undefined>;
  exec(sql: string): Promise<void>;
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
  close(): Promise<void>;
  kind: 'pg' | 'pglite';
}

const NUMERIC_OID = 1700;
const INT8_OID = 20;

class PgDb implements Db {
  kind = 'pg' as const;
  constructor(private pool: any, private client?: any) {}
  private get target() { return this.client ?? this.pool; }
  async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    const r = await this.target.query(sql, params);
    return r.rows as T[];
  }
  async one<T = any>(sql: string, params: any[] = []) { return (await this.query<T>(sql, params))[0]; }
  async exec(sql: string) { await this.target.query(sql); }
  async tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    if (this.client) return fn(this); // already in a transaction
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(new PgDb(this.pool, client));
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      throw e;
    } finally { client.release(); }
  }
  async close() { if (!this.client) await this.pool.end(); }
}

class LiteDb implements Db {
  kind = 'pglite' as const;
  constructor(private pg: any, private inTx = false) {}
  async query<T = any>(sql: string, params: any[] = []): Promise<T[]> {
    const r = await this.pg.query(sql, params);
    return r.rows as T[];
  }
  async one<T = any>(sql: string, params: any[] = []) { return (await this.query<T>(sql, params))[0]; }
  async exec(sql: string) { await this.pg.exec(sql); }
  async tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    if (this.inTx) return fn(this);
    return this.pg.transaction(async (t: any) => fn(new LiteDb(t, true)));
  }
  async close() { if (!this.inTx) await this.pg.close(); }
}

export async function createPgDb(url: string): Promise<Db> {
  const pg = await import('pg');
  const Pool = (pg as any).default?.Pool ?? (pg as any).Pool;
  const types = (pg as any).default?.types ?? (pg as any).types;
  types.setTypeParser(NUMERIC_OID, (v: string) => parseFloat(v));
  types.setTypeParser(INT8_OID, (v: string) => parseInt(v, 10));
  const local = /localhost|127\.0\.0\.1/.test(url);
  const pool = new Pool({
    connectionString: url,
    max: Number(process.env.DB_POOL_MAX ?? 5),
    ssl: local ? undefined : { rejectUnauthorized: false },
    connectionTimeoutMillis: 10_000,
  });
  return new PgDb(pool);
}

export async function createLiteDb(dir?: string): Promise<Db> {
  const { PGlite, types } = await import('@electric-sql/pglite') as any;
  if (dir) fs.mkdirSync(path.dirname(dir), { recursive: true });
  const pg = new PGlite({
    ...(dir ? { dataDir: dir } : {}),
    parsers: {
      [types?.NUMERIC ?? NUMERIC_OID]: (v: string) => parseFloat(v),
      [types?.INT8 ?? INT8_OID]: (v: string) => parseInt(v, 10),
    },
  });
  await pg.waitReady;
  return new LiteDb(pg);
}

export async function migrate(db: Db, dir = path.join(/*turbopackIgnore: true*/ process.cwd(), 'db', 'migrations')): Promise<string[]> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  const applied = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).map(r => r.name));
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
  const ran: string[] = [];
  for (const f of files) {
    if (applied.has(f)) continue;
    const sql = fs.readFileSync(path.join(dir, f), 'utf8');
    await db.tx(async t => {
      await t.exec(sql);
      await t.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
    });
    ran.push(f);
  }
  return ran;
}

let singleton: Promise<Db> | undefined;
/** Shared DB handle. DATABASE_URL → Postgres; otherwise a local PGlite store (dev only). */
export function getDb(): Promise<Db> {
  if (!singleton) {
    singleton = (async () => {
      const url = process.env.DATABASE_URL;
      const db = url ? await createPgDb(url) : await createLiteDb(process.env.PGLITE_DIR ?? path.join(/*turbopackIgnore: true*/ process.cwd(), '.data', 'pglite'));
      // Embedded dev DB migrates itself. Hosted Postgres is migrated by `npm run migrate` / the worker at start-up,
      // so the serverless dashboard never needs the migration files at run time.
      if (!url && process.env.AUTO_MIGRATE !== '0') await migrate(db);
      return db;
    })();
  }
  return singleton;
}
export function resetDbSingleton() { singleton = undefined; }
