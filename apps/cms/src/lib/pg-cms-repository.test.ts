import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";
import type { CmsRepository } from "./cms-repository";
import { createPgCmsRepository, type SqlExecutor } from "./pg-cms-repository";

describe("PostgreSQL CMS Repository", () => {
  test("implements full CmsRepository interface with parameterized, tenant-scoped & idempotent SQL", async () => {
    const queries: Array<{ text: string; values: unknown[] }> = [];
    const mockSql: SqlExecutor = {
      async query<T = Record<string, unknown>>(text: string, values: unknown[] = []) {
        queries.push({ text, values });
        if (text.includes("FROM properties")) {
          return {
            rows: [{ id: "prop-1", partner_id: "partner-a", name: "Grand Hotel" } as T],
          };
        }
        if (text.includes("FROM gateway_tokens")) {
          return { rows: [{ ok: 1 } as T] };
        }
        if (text.includes("UPDATE rooms")) {
          return { rows: [{ room_number: "301" } as T] };
        }
        if (text.includes("FROM cloud_sync_events")) {
          return {
            rows: [
              {
                seq: 7,
                event_type: "force_checkout",
                payload: { room_number: "301" },
              } as T,
            ],
          };
        }
        if (text.includes("FROM signage_schedules")) {
          return {
            rows: [
              {
                property_id: "prop-1",
                zone: "lobby",
                playlist_id: "pl-1",
                start_hour: 8,
                end_hour: 12,
              } as T,
            ],
          };
        }
        if (text.includes("FROM meeting_sessions")) {
          return {
            rows: [
              {
                property_id: "prop-1",
                meeting_room_id: "ballroom-a",
                session_code: "CONF-2",
                backdrop_title: "Summit",
                expires_at: "2026-12-02T16:00:00.000Z",
              } as T,
            ],
          };
        }
        if (text.includes("FROM room_orders")) {
          return {
            rows: [
              {
                id: "ord-1",
                property_id: "prop-1",
                room_number: "301",
                total_minor: 85000,
                status: "pending",
              } as T,
            ],
          };
        }
        if (text.includes("FROM iptv_channels")) {
          return {
            rows: [
              {
                property_id: "prop-1",
                channel_id: "ch-1",
                name: "News HD",
                stream_url: "udp://239.1.1.1:5000",
                allowed_packages: ["basic"],
              } as T,
            ],
          };
        }
        return { rows: [] };
      },
    };

    const repo: CmsRepository = createPgCmsRepository(mockSql);

    const prop = await repo.getProperty("prop-1");
    expect(prop).toEqual({ id: "prop-1", partnerId: "partner-a", name: "Grand Hotel" });
    expect(queries[0].text).toContain("$1");
    expect(queries[0].values).toEqual(["prop-1"]);

    // verifyGatewayToken hashes raw token (never queries raw token directly)
    const tokenOk = await repo.verifyGatewayToken("prop-1", "raw-secret-token");
    expect(tokenOk).toBe(true);
    const tokenQuery = queries.find((q) => q.text.includes("FROM gateway_tokens"));
    expect(tokenQuery).toBeDefined();
    expect(tokenQuery!.values[0]).toBe("prop-1");
    expect(tokenQuery!.values[1]).not.toBe("raw-secret-token");
    expect(String(tokenQuery!.values[1])).toHaveLength(64);

    // setRoomStatus + getDelta
    const statusOk = await repo.setRoomStatus("prop-1", "301", "vacant");
    expect(statusOk).toBe(true);
    const delta = await repo.getDelta("prop-1", 5);
    expect(delta.seq).toBe(7);
    expect(delta.force_checkout_rooms).toEqual(["301"]);

    // upsertSignageSchedule must be idempotent with ON CONFLICT
    await repo.upsertSignageSchedule({
      propertyId: "prop-1",
      zone: "lobby",
      playlistId: "pl-1",
      startHour: 8,
      endHour: 12,
    });
    const signageUpsert = queries.find((q) => q.text.includes("INSERT INTO signage_schedules"));
    expect(signageUpsert).toBeDefined();
    expect(signageUpsert!.text).toContain("ON CONFLICT (property_id, zone, start_hour, end_hour)");
    expect(signageUpsert!.text).toContain("DO UPDATE SET playlist_id = EXCLUDED.playlist_id");

    // upsertMeetingSession must parameterize expires_at and update it on conflict
    await repo.upsertMeetingSession({
      propertyId: "prop-1",
      meetingRoomId: "ballroom-a",
      sessionCode: "CONF-2",
      backdropTitle: "Summit",
      expiresAt: "2026-12-02T16:00:00.000Z",
    });
    const meetingUpsert = queries.find((q) => q.text.includes("INSERT INTO meeting_sessions"));
    expect(meetingUpsert).toBeDefined();
    expect(meetingUpsert!.text).not.toContain("interval '4 hours'");
    expect(meetingUpsert!.text).toContain("$5");
    expect(meetingUpsert!.text).toContain("expires_at = EXCLUDED.expires_at");
    expect(meetingUpsert!.values).toEqual([
      "prop-1",
      "ballroom-a",
      "CONF-2",
      "Summit",
      "2026-12-02T16:00:00.000Z",
    ]);

    // upsertRoomOrder must guard against cross-tenant id collision
    await repo.upsertRoomOrder({
      orderId: "ord-1",
      propertyId: "prop-1",
      roomNumber: "301",
      totalMinor: 85_000,
      status: "pending",
    });
    const orderUpsert = queries.find((q) => q.text.includes("INSERT INTO room_orders"));
    expect(orderUpsert).toBeDefined();
    expect(orderUpsert!.text).toContain("WHERE room_orders.property_id = EXCLUDED.property_id");

    // list methods scoped by property_id
    expect(await repo.listSignageSchedules("prop-1")).toHaveLength(1);
    expect(await repo.listMeetingSessions("prop-1")).toHaveLength(1);
    expect(await repo.listRoomOrders("prop-1")).toHaveLength(1);
    expect(await repo.listIptvChannels("prop-1")).toHaveLength(1);
  });

  test("schema.sql defines unique constraint for signage_schedules upsert", () => {
    const schemaPath = join(import.meta.dir, "../../db/schema.sql");
    const schema = readFileSync(schemaPath, "utf8");
    expect(schema).toContain("UNIQUE (property_id, zone, start_hour, end_hour)");
  });
});
