import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "crypto";
import path from "path";
import { Pool } from "pg";
import { discoverMigrations, runMigrations } from "./db-migrations";
import { createPgCmsRepository, type SqlExecutor } from "./pg-cms-repository";

const DATABASE_URL = (process.env.DATABASE_URL ?? "").trim();

describe("PostgreSQL Real Database Integration Tests", () => {
  let pool: Pool | null = null;
  let sql: SqlExecutor | null = null;

  const partnerA = randomUUID();
  const partnerB = randomUUID();
  const propA = randomUUID();
  const propB = randomUUID();

  beforeAll(async () => {
    if (!DATABASE_URL) return;
    pool = new Pool({ connectionString: DATABASE_URL });
    sql = {
      async query<T = Record<string, unknown>>(text: string, values?: unknown[]) {
        const res = await pool!.query(text, values);
        return { rows: res.rows as T[] };
      },
    };
  });

  afterAll(async () => {
    if (pool) {
      await pool.query("DELETE FROM properties WHERE id IN ($1, $2)", [propA, propB]).catch(() => {});
      await pool.query("DELETE FROM partners WHERE id IN ($1, $2)", [partnerA, partnerB]).catch(() => {});
      await pool.end();
    }
  });

  test.skipIf(!DATABASE_URL)(
    "applies versioned migrations idempotently and enforces CRUD + multi-tenant isolation in PostgreSQL",
    async () => {
      const migrationsDir = path.resolve(import.meta.dir, "../../db/migrations");
      const files = discoverMigrations(migrationsDir);

      const firstRun = await runMigrations(sql!, files);
      expect(firstRun.applied.length + firstRun.skipped.length).toBe(files.length);

      // Re-running migrations must be idempotent (0 newly applied)
      const secondRun = await runMigrations(sql!, files);
      expect(secondRun.applied).toEqual([]);
      expect(secondRun.skipped.length).toBe(files.length);

      // Seed two separate partners & properties
      await sql!.query(
        "INSERT INTO partners (id, name, slug, support_email) VALUES ($1, $2, $3, $4)",
        [partnerA, "Partner A", `partner-a-${partnerA.slice(0, 8)}`, "a@inaply.id"]
      );
      await sql!.query(
        "INSERT INTO partners (id, name, slug, support_email) VALUES ($1, $2, $3, $4)",
        [partnerB, "Partner B", `partner-b-${partnerB.slice(0, 8)}`, "b@inaply.id"]
      );

      const repo = createPgCmsRepository(sql!);
      await repo.upsertProperty({ id: propA, partnerId: partnerA, name: "Grand Hotel A" });
      await repo.upsertProperty({ id: propB, partnerId: partnerB, name: "Beach Resort B" });

      const fetchedA = await repo.getProperty(propA);
      expect(fetchedA?.name).toBe("Grand Hotel A");

      // Create ads & messages in both properties
      const adA = await repo.createAdCampaign({
        id: randomUUID(),
        propertyId: propA,
        title: "Spa Promo A",
        mediaUrl: "https://cdn.inaply.id/spa-a.jpg",
        mimeType: "image/jpeg",
        targetSegments: ["leisure", "vip"],
        startsAt: "2026-12-01T00:00:00Z",
        endsAt: "2026-12-31T23:59:59Z",
        active: true,
      });
      await repo.createAdCampaign({
        id: randomUUID(),
        propertyId: propB,
        title: "Secret Promo B",
        mediaUrl: "https://cdn.inaply.id/spa-b.jpg",
        mimeType: "image/jpeg",
        targetSegments: ["corporate"],
        startsAt: "2026-12-01T00:00:00Z",
        endsAt: "2026-12-31T23:59:59Z",
        active: true,
      });

      const msgA = await repo.createGuestMessage({
        id: randomUUID(),
        propertyId: propA,
        roomNumber: null,
        title: "Welcome A",
        body: "Enjoy your stay at A",
        priority: "normal",
        showAsOverlay: true,
        isBroadcast: true,
      });
      await repo.createGuestMessage({
        id: randomUUID(),
        propertyId: propB,
        roomNumber: null,
        title: "Welcome B",
        body: "Enjoy your stay at B",
        priority: "normal",
        showAsOverlay: true,
        isBroadcast: true,
      });

      // Multi-tenant isolation checks directly against PostgreSQL
      const adsA = await repo.listAdCampaigns(propA);
      expect(adsA.map((a) => a.id)).toEqual([adA.id]);
      expect(adsA.some((a) => a.title === "Secret Promo B")).toBe(false);

      const msgsA = await repo.listGuestMessages(propA);
      expect(msgsA.map((m) => m.id)).toEqual([msgA.id]);
      expect(msgsA.some((m) => m.title === "Welcome B")).toBe(false);

      // Signage upsert idempotency & tenant isolation
      await repo.upsertSignageSchedule({
        propertyId: propA,
        zone: "lobby",
        playlistId: "pl-1",
        startHour: 8,
        endHour: 20,
      });
      await repo.upsertSignageSchedule({
        propertyId: propA,
        zone: "lobby",
        playlistId: "pl-2",
        startHour: 8,
        endHour: 20,
      });
      await repo.upsertSignageSchedule({
        propertyId: propB,
        zone: "lobby",
        playlistId: "pl-b",
        startHour: 9,
        endHour: 21,
      });

      const sigA = await repo.listSignageSchedules(propA);
      expect(sigA.length).toBe(1);
      expect(sigA[0].playlistId).toBe("pl-2");
    }
  );
});
