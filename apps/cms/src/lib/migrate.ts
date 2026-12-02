import path from "path";
import { Pool } from "pg";
import { discoverMigrations, runMigrations } from "./db-migrations";
import type { SqlExecutor } from "./pg-cms-repository";

async function main() {
  const databaseUrl = (process.env.DATABASE_URL ?? "").trim();
  if (!databaseUrl) {
    console.error("Error: DATABASE_URL environment variable is required to run migrations.");
    process.exit(1);
  }

  const migrationsDir = path.resolve(import.meta.dir, "../../db/migrations");
  const files = discoverMigrations(migrationsDir);
  if (files.length === 0) {
    console.log("No migration files found.");
    return;
  }

  const pool = new Pool({ connectionString: databaseUrl });
  const sql: SqlExecutor = {
    async query<T = Record<string, unknown>>(text: string, values?: unknown[]) {
      const res = await pool.query(text, values);
      return { rows: res.rows as T[] };
    },
  };

  try {
    const result = await runMigrations(sql, files);
    console.log(
      `Migrations complete. Applied: [${result.applied.join(", ")}], Skipped: [${result.skipped.join(", ")}]`
    );
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
