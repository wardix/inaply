import { describe, expect, test } from "bun:test";
import { createPgCmsRepository, type SqlExecutor } from "./pg-cms-repository";

describe("PostgreSQL CMS Repository", () => {
  test("executes parameterized queries scoped by property_id", async () => {
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const mockSql: SqlExecutor = {
      async query<T = Record<string, unknown>>(text: string, values: unknown[] = []) {
        queries.push({ text, values });
        if (text.includes("FROM properties")) {
          return {
            rows: [{ id: "prop-1", partner_id: "partner-a", name: "Grand Hotel" } as T],
          };
        }
        return { rows: [] };
      },
    };

    const repo = createPgCmsRepository(mockSql);
    const prop = await repo.getProperty("prop-1");
    expect(prop).toEqual({ id: "prop-1", partnerId: "partner-a", name: "Grand Hotel" });
    expect(queries[0].text).toContain("$1");
    expect(queries[0].values).toEqual(["prop-1"]);

    await repo.upsertRoomOrder({
      orderId: "ord-1",
      propertyId: "prop-1",
      roomNumber: "301",
      totalMinor: 85_000,
      status: "pending",
    });
    expect(queries[1].text).toContain("INSERT INTO room_orders");
    expect(queries[1].values).toEqual(["ord-1", "prop-1", "301", 85_000, "pending"]);
  });
});
