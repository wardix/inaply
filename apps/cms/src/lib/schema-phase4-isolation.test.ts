import { describe, expect, test } from "bun:test";
import { createInMemoryCmsRepository } from "./cms-repository";

describe("Phase 4 Schema & Repository Tenant Isolation", () => {
  test("scopes signage, meeting-room, room-order, and iptv operations by property_id without duplicates on upsert", () => {
    const repo = createInMemoryCmsRepository();

    repo.upsertSignageSchedule({
      propertyId: "prop-1",
      zone: "lobby",
      playlistId: "pl-1",
      startHour: 8,
      endHour: 12,
    });
    repo.upsertMeetingSession({
      propertyId: "prop-1",
      meetingRoomId: "ballroom-a",
      sessionCode: "CONF-1",
      backdropTitle: "Tech Summit",
    });
    // Upsert same meetingRoomId again -> must update, not duplicate
    repo.upsertMeetingSession({
      propertyId: "prop-1",
      meetingRoomId: "ballroom-a",
      sessionCode: "CONF-2",
      backdropTitle: "Tech Summit Day 2",
    });
    repo.upsertRoomOrder({
      orderId: "ord-1",
      propertyId: "prop-1",
      roomNumber: "301",
      totalMinor: 85_000,
      status: "pending",
    });
    repo.upsertIptvChannel({
      propertyId: "prop-1",
      channelId: "ch-1",
      name: "News HD",
      streamUrl: "udp://239.1.1.1:5000",
    });

    // prop-1 sees its own records (no duplicates)
    expect(repo.listSignageSchedules("prop-1")).toHaveLength(1);
    expect(repo.listMeetingSessions("prop-1")).toHaveLength(1);
    expect(repo.listMeetingSessions("prop-1")[0].sessionCode).toBe("CONF-2");
    expect(repo.listRoomOrders("prop-1")).toHaveLength(1);
    expect(repo.listIptvChannels("prop-1")).toHaveLength(1);

    // prop-2 sees ZERO records from prop-1
    expect(repo.listSignageSchedules("prop-2")).toHaveLength(0);
    expect(repo.listMeetingSessions("prop-2")).toHaveLength(0);
    expect(repo.listRoomOrders("prop-2")).toHaveLength(0);
    expect(repo.listIptvChannels("prop-2")).toHaveLength(0);
  });
});
