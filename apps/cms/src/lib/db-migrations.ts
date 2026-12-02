import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import type { SqlExecutor } from "./pg-cms-repository";

export interface MigrationFile {
  version: string;
  name: string;
  checksum: string;
  sql: string;
}

export interface MigrationRunResult {
  applied: string[];
  skipped: string[];
}

export function discoverMigrations(migrationsDir: string): MigrationFile[] {
  if (!fs.existsSync(migrationsDir)) {
    return [];
  }

  const entries = fs
    .readdirSync(migrationsDir)
    .filter((name) => /^\d{4}_.+\.sql$/.test(name))
    .sort((a, b) => a.localeCompare(b));

  return entries.map((name) => {
    const version = name.slice(0, 4);
    const sql = fs.readFileSync(path.join(migrationsDir, name), "utf8");
    const checksum = createHash("sha256").update(sql, "utf8").digest("hex");
    return { version, name, checksum, sql };
  });
}

export async function runMigrations(
  sql: SqlExecutor,
  migrations: MigrationFile[]
): Promise<MigrationRunResult> {
  await sql.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version     TEXT PRIMARY KEY,
      name        TEXT NOT NULL,
      checksum    TEXT NOT NULL,
      applied_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  const existing = await sql.query<{ version: string; name: string; checksum: string }>(
    "SELECT version, name, checksum FROM schema_migrations ORDER BY version ASC"
  );
  const appliedMap = new Map(existing.rows.map((r) => [r.version, r]));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const migration of migrations) {
    const prev = appliedMap.get(migration.version);
    if (prev) {
      if (prev.checksum !== migration.checksum) {
        throw new Error(
          `Migration ${migration.version} (${migration.name}) checksum mismatch: expected ${prev.checksum}, got ${migration.checksum}`
        );
      }
      skipped.push(migration.version);
      continue;
    }

    await sql.query(migration.sql);
    await sql.query(
      "INSERT INTO schema_migrations (version, name, checksum) VALUES ($1, $2, $3)",
      [migration.version, migration.name, migration.checksum]
    );
    applied.push(migration.version);
  }

  return { applied, skipped };
}
