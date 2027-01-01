// Cloudflare's D1 database for the unit tests: SQLite, which it is too, with the tables of one of our services.
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Database } from '../../../services/leaderboard/cloudflare/worker.ts';
import type {
  Database as UsageDatabase,
  Statement as UsageStatement,
} from '../../../services/usage/cloudflare/worker.ts';
import type { Query } from '../../../services/shared/cloudflare.ts';

/** What is done to a database before a migration. */
interface Earlier {
  before?: string;
  sql?: string;
}

/** An empty database of the service in this folder of services/, and as GitHub's jobs ask it (`query`). */
function tables(folder: string, earlier: Earlier = {}): { sqlite: DatabaseSync; query: Query } {
  const sqlite = new DatabaseSync(':memory:'),
    migrations = new URL(`../../../services/${folder}/cloudflare/migrations/`, import.meta.url);
  for (const file of readdirSync(migrations).sort()) {
    if (file === earlier.before) sqlite.exec(earlier.sql!);
    sqlite.exec(readFileSync(new URL(file, migrations), 'utf8'));
  }
  return { sqlite, query: async (sql, ...params) => sqlite.prepare(sql).all(...params) as Awaited<ReturnType<Query>> };
}

/** An empty leaderboard, as the Worker has it (`db`) and as GitHub's jobs do (`query`). */
export function leaderboardDatabase(earlier?: Earlier): { db: Database; query: Query } {
  const { sqlite, query } = tables('leaderboard', earlier);
  const statement = (sql: string, values: (string | number | null)[]): ReturnType<Database['prepare']> => ({
    bind: (...bound) => statement(sql, bound),
    first: async <T>() => (sqlite.prepare(sql).get(...values) ?? null) as T | null,
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...values) as T[] }),
  });
  return { db: { prepare: (sql) => statement(sql, []) }, query };
}

/** The same for the usage service. `rowsRead`: what it says that each statement read. */
export function usageDatabase({ rowsRead = 0 } = {}): { db: UsageDatabase; query: Query } {
  const { sqlite, query } = tables('usage');
  interface Bound extends UsageStatement {
    sql: string;
    values: (string | number)[];
  }
  const statement = (sql: string, values: (string | number)[]): Bound => ({
    sql,
    values,
    bind: (...bound) => statement(sql, bound),
  });
  const batch: UsageDatabase['batch'] = async <Row>(statements: UsageStatement[]) => {
    sqlite.exec('BEGIN');
    try {
      const answers = (statements as Bound[]).map(({ sql, values }) => ({
        results: sqlite.prepare(sql).all(...values) as Row[],
        meta: { rows_read: rowsRead },
      }));
      sqlite.exec('COMMIT');
      return answers;
    } catch (e) {
      sqlite.exec('ROLLBACK');
      throw e;
    }
  };
  return { db: { prepare: (sql) => statement(sql, []), batch }, query };
}
