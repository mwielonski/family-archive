import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { drizzle as drizzlePg, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite, type PgliteDatabase } from 'drizzle-orm/pglite';
import * as schema from '@familytree/schema';

export type Db = NodePgDatabase<typeof schema> | PgliteDatabase<typeof schema>;

export interface DbHandle {
  db: Db;
  kind: 'pg' | 'pglite';
  execSql(sqlText: string): Promise<void>;
  queryRaw<T extends Record<string, unknown> = Record<string, unknown>>(
    sqlText: string,
    params?: unknown[],
  ): Promise<T[]>;
  close(): Promise<void>;
}

export async function createDb(connectionString: string): Promise<DbHandle> {
  if (connectionString.startsWith('pglite://')) {
    const target = connectionString.slice('pglite://'.length);
    let dataDir: string | undefined;
    if (target && target !== 'memory') {
      dataDir = path.resolve(process.cwd(), target);
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const client = await PGlite.create({
      ...(dataDir ? { dataDir } : {}),
      extensions: { vector },
    });
    const db = drizzlePglite(client, { schema });
    return {
      db,
      kind: 'pglite',
      async execSql(sqlText: string) {
        await client.exec(sqlText);
      },
      async queryRaw<T extends Record<string, unknown>>(sqlText: string, params: unknown[] = []) {
        const res = await client.query<T>(sqlText, params);
        return res.rows;
      },
      async close() {
        await client.close();
      },
    };
  }

  const pool = new Pool({
    connectionString,
    max: 10,
    idleTimeoutMillis: 30_000,
  });
  const db = drizzlePg(pool, { schema });
  return {
    db,
    kind: 'pg',
    async execSql(sqlText: string) {
      await pool.query(sqlText);
    },
    async queryRaw<T extends Record<string, unknown>>(sqlText: string, params: unknown[] = []) {
      const res = await pool.query<T>(sqlText, params);
      return res.rows;
    },
    async close() {
      await pool.end();
    },
  };
}
