import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import { projectRoot } from "../paths";

export interface Queryable {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}

export interface Database extends Queryable {
  withTransaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

export function isPublished(): boolean {
  return (process.env.CURSOR_APP_ID?.trim() ?? "") !== "";
}

export async function openDatabase(options?: { memory?: boolean; dataDir?: string }): Promise<Database> {
  const databaseUrl = process.env.DATABASE_URL?.trim() ?? "";
  if (databaseUrl) {
    const pool = new pg.Pool({ connectionString: databaseUrl, max: 5 });
    const db: Database = {
      async query(text, params = []) {
        return (await pool.query(text, params)).rows;
      },
      async exec(sqlText) {
        await pool.query(sqlText);
      },
      async withTransaction(fn) {
        const client = await pool.connect();
        try {
          await client.query("begin");
          const tx: Queryable = {
            async query(text, params = []) {
              return (await client.query(text, params)).rows;
            },
          };
          const result = await fn(tx);
          await client.query("commit");
          return result;
        } catch (error) {
          await client.query("rollback");
          throw error;
        } finally {
          client.release();
        }
      },
      async close() {
        await pool.end();
      },
    };
    await migrate(db);
    return db;
  }

  const building = process.env.npm_lifecycle_event === "build";
  if ((isPublished() || process.env.NODE_ENV === "production") && !building && process.env.WFA_ALLOW_PGLITE !== "1") {
    throw new Error("DATABASE_URL is not set");
  }

  const lite = new PGlite(options?.memory || process.env.WFA_PGLITE_MEMORY === "1" ? undefined : (options?.dataDir ?? ".pglite"));
  const db: Database = {
    async query(text, params = []) {
      return (await lite.query(text, params)).rows as never;
    },
    async exec(sqlText) {
      await lite.exec(sqlText);
    },
    async withTransaction(fn) {
      return lite.transaction(async (tx) => {
        const q: Queryable = {
          async query(text, params = []) {
            return (await tx.query(text, params)).rows as never;
          },
        };
        return fn(q);
      });
    },
    async close() {
      await lite.close();
    },
  };
  await migrate(db);
  return db;
}

export async function migrate(db: Database): Promise<void> {
  await db.exec("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
  const done = new Set((await db.query<{ name: string }>("select name from schema_migrations")).map((row) => row.name));
  const dir = path.join(projectRoot(), "migrations");
  const files = (await readdir(dir).catch(() => [])).filter((file) => file.endsWith(".sql")).sort();
  for (const file of files) {
    if (done.has(file)) continue;
    const sqlText = await readFile(path.join(dir, file), "utf8");
    const statements = sqlText.split(/;\s*\n/).map((part) => part.trim()).filter(Boolean);
    await db.withTransaction(async (tx) => {
      for (const statement of statements) await tx.query(statement);
      await tx.query("insert into schema_migrations (name) values ($1)", [file]);
    });
  }
}
