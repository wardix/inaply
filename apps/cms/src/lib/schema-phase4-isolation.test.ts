import { describe, expect, test } from "bun:test";
import { createInMemoryCmsRepository, type CmsRepository } from "./cms-repository";

describe("Phase 4 Schema & Repository Tenant Isolation", () => {
  test("scopes signage, meeting-room, room-order, and iptv operations by property_id without duplicates on upsert", async () => {
    const repo: CmsRepository = createInMemoryCmsRepository();

    await repo.upsertSignageSchedule({
      propertyId: "prop-1",
      zone: "lobby",
      playlistId: "pl-1",
      startHour: 8,
      endHour: 12,
    });
    // Upsert same signage slot again -> must update, not duplicate
    await repo.upsertSignageSchedule({
      propertyId: "prop-1",
      zone: "lobby",
      playlistId: "pl-2",
      startHour: 8,
      endHour: 12,
    });

    await repo.upsertMeetingSession({
      propertyId: "prop-1",
      meetingRoomId: "ballroom-a",
      sessionCode: "CONF-1",
      backdropTitle: "Tech Summit",
      expiresAt: "2026-12-02T16:00:00.000Z",
    });
    // Upsert same meetingRoomId again -> must update, not duplicate
    await repo.upsertMeetingSession({
      propertyId: "prop-1",
      meetingRoomId: "ballroom-a",
      sessionCode: "CONF-2",
      backdropTitle: "Tech Summit Day 2",
      expiresAt: "2026-12-02T20:00:00.000Z",
    });

    await repo.upsertRoomOrder({
      orderId: "ord-1",
      propertyId: "prop-1",
      roomNumber: "301",
      totalMinor: 85_000,
      status: "pending",
    });
    await repo.upsertIptvChannel({
      propertyId: "prop-1",
      channelId: "ch-1",
      name: "News HD",
      streamUrl: "udp://239.1.1.1:5000",
      allowedPackages: ["basic"],
    });

    // prop-1 sees its own records (no duplicates)
    const schedules = await repo.listSignageSchedules("prop-1");
    expect(schedules).toHaveLength(1);
    expect(schedules[0].playlistId).toBe("pl-2");

    const sessions = await repo.listMeetingSessions("prop-1");
    expect(sessions).toHaveLength(1);
    expect(sessions[0].sessionCode).toBe("CONF-2");
    expect(sessions[0].expiresAt).toBe("2026-12-02T20:00:00.000Z");

    expect(await repo.listRoomOrders("prop-1")).toHaveLength(1);
    expect(await repo.listIptvChannels("prop-1")).toHaveLength(1);

    // prop-2 sees ZERO records from prop-1
    expect(await repo.listSignageSchedules("prop-2")).toHaveLength(0);
    expect(await repo.listMeetingSessions("prop-2")).toHaveLength(0);
    expect(await repo.listRoomOrders("prop-2")).toHaveLength(0);
    expect(await repo.listIptvChannels("prop-2")).toHaveLength(0);
  });
});
