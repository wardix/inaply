import { describe, expect, test } from "bun:test";
import path from "path";
import { discoverMigrations, runMigrations } from "./db-migrations";
import type { SqlExecutor } from "./pg-cms-repository";

function createFakeMigrationSqlExecutor() {
  const applied = new Map<string, { name: string; checksum: string }>();
  const executedSql: string[] = [];

  const sql: SqlExecutor = {
    async query<T = Record<string, unknown>>(text: string, values?: unknown[]) {
      const normalized = text.trim();
      executedSql.push(normalized);

      if (normalized.startsWith("SELECT version, name, checksum FROM schema_migrations")) {
        const rows = Array.from(applied.entries()).map(([version, meta]) => ({
          version,
          name: meta.name,
          checksum: meta.checksum,
        }));
        return { rows: rows as T[] };
      }

      if (normalized.startsWith("INSERT INTO schema_migrations")) {
        const [version, name, checksum] = (values ?? []) as [string, string, string];
        applied.set(version, { name, checksum });
        return { rows: [] as T[] };
      }

      return { rows: [] as T[] };
    },
  };

  return { sql, applied, executedSql };
}

describe("Versioned PostgreSQL Migrations", () => {
  test("discovers sorted migration files in apps/cms/db/migrations with checksums", () => {
    const migrationsDir = path.resolve(import.meta.dir, "../../db/migrations");
    const files = discoverMigrations(migrationsDir);

    expect(files.length).toBeGreaterThanOrEqual(2);
    expect(files[0].version).toBe("0001");
    expect(files[1].version).toBe("0002");
    expect(files[0].checksum).toMatch(/^[a-f0-9]{64}$/);
    expect(files[0].sql).toContain("CREATE TABLE");
    expect(files[1].sql).toContain("cms_users");
    expect(files[1].sql).toContain("revoked_tokens");
  });

  test("applies pending migrations in order and skips already-applied versions idempotently", async () => {
    const migrationsDir = path.resolve(import.meta.dir, "../../db/migrations");
    const files = discoverMigrations(migrationsDir);
    const { sql, applied } = createFakeMigrationSqlExecutor();

    const first = await runMigrations(sql, files);
    expect(first.applied).toEqual(files.map((f) => f.version));
    expect(first.skipped).toEqual([]);
    expect(applied.size).toBe(files.length);

    const second = await runMigrations(sql, files);
    expect(second.applied).toEqual([]);
    expect(second.skipped).toEqual(files.map((f) => f.version));
  });

  test("rejects tampered migration whose checksum mismatches applied record", async () => {
    const { sql } = createFakeMigrationSqlExecutor();
    const initial = [
      { version: "0001", name: "0001_init.sql", checksum: "aaa", sql: "CREATE TABLE t1 (id INT);" },
    ];
    await runMigrations(sql, initial);

    const tampered = [
      { version: "0001", name: "0001_init.sql", checksum: "bbb", sql: "CREATE TABLE t1 (id TEXT);" },
    ];
    await expect(runMigrations(sql, tampered)).rejects.toThrow(/checksum mismatch/i);
  });
});
