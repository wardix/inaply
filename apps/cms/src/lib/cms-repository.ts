import type { PropertyRecord } from "./rbac";

export interface SignageScheduleRecord {
  propertyId: string;
  zone: string;
  playlistId: string;
  startHour: number;
  endHour: number;
}

export interface MeetingSessionRecord {
  propertyId: string;
  meetingRoomId: string;
  sessionCode: string;
  backdropTitle: string;
}

export interface RoomOrderRecord {
  orderId: string;
  propertyId: string;
  roomNumber: string;
  totalMinor: number;
  status: "pending" | "preparing" | "delivered" | "cancelled";
}

export interface IptvChannelRecord {
  propertyId: string;
  channelId: string;
  name: string;
  streamUrl: string;
}

export interface CloudSyncDelta {
  seq: number;
  ads: string[];
  messages: string[];
  force_checkout_rooms: string[];
  receivers: Array<Record<string, unknown>>;
}

export interface CmsRepository {
  getProperty(propertyId: string): PropertyRecord | null;
  verifyGatewayToken(propertyId: string, token: string): boolean;
  setRoomStatus(propertyId: string, roomNumber: string, status: "vacant" | "occupied"): boolean;
  getDelta(propertyId: string, sinceSeq: number): CloudSyncDelta;
  upsertSignageSchedule(record: SignageScheduleRecord): void;
  listSignageSchedules(propertyId: string): SignageScheduleRecord[];
  upsertMeetingSession(record: MeetingSessionRecord): void;
  listMeetingSessions(propertyId: string): MeetingSessionRecord[];
  upsertRoomOrder(record: RoomOrderRecord): void;
  listRoomOrders(propertyId: string): RoomOrderRecord[];
  upsertIptvChannel(record: IptvChannelRecord): void;
  listIptvChannels(propertyId: string): IptvChannelRecord[];
}

export function createInMemoryCmsRepository() {
  const properties = new Map<string, PropertyRecord>();
  const gatewayTokens = new Map<string, string>();
  const rooms = new Map<string, "vacant" | "occupied">();
  const deltaLogByProp = new Map<string, Array<{ seq: number; forceCheckoutRoom?: string }>>();
  let globalSeq = 0;

  const signageSchedules = new Map<string, SignageScheduleRecord>();
  const meetingSessions = new Map<string, MeetingSessionRecord>();
  const roomOrders = new Map<string, RoomOrderRecord>();
  const iptvChannels = new Map<string, IptvChannelRecord>();

  return {
    seedProperty(property: PropertyRecord): void {
      properties.set(property.id, { ...property });
    },

    getProperty(propertyId: string): PropertyRecord | null {
      return properties.get(propertyId) ?? null;
    },

    seedGatewayToken(propertyId: string, token: string): void {
      gatewayTokens.set(propertyId, token);
    },

    seedRoom(propertyId: string, roomNumber: string, status: "vacant" | "occupied"): void {
      if (!properties.has(propertyId)) {
        properties.set(propertyId, {
          id: propertyId,
          partnerId: "default-partner",
          name: propertyId,
        });
      }
      rooms.set(`${propertyId}:${roomNumber}`, status);
    },

    verifyGatewayToken(propertyId: string, token: string): boolean {
      const expected = gatewayTokens.get(propertyId);
      return Boolean(expected && expected === token);
    },

    setRoomStatus(propertyId: string, roomNumber: string, status: "vacant" | "occupied"): boolean {
      const key = `${propertyId}:${roomNumber}`;
      if (!rooms.has(key)) return false;
      rooms.set(key, status);
      if (status === "vacant") {
        const list = deltaLogByProp.get(propertyId) ?? [];
        list.push({ seq: ++globalSeq, forceCheckoutRoom: roomNumber });
        deltaLogByProp.set(propertyId, list);
      }
      return true;
    },

    getDelta(propertyId: string, sinceSeq: number): CloudSyncDelta {
      const events = (deltaLogByProp.get(propertyId) ?? []).filter((e) => e.seq > sinceSeq);
      const maxSeq = events.length > 0 ? events[events.length - 1].seq : sinceSeq;
      const force_checkout_rooms = events
        .map((e) => e.forceCheckoutRoom)
        .filter((r): r is string => Boolean(r));
      return {
        seq: maxSeq,
        ads: [],
        messages: [],
        force_checkout_rooms,
        receivers: [],
      };
    },

    upsertSignageSchedule(record: SignageScheduleRecord): void {
      const k = `${record.propertyId}:${record.zone}:${record.startHour}:${record.endHour}`;
      signageSchedules.set(k, { ...record });
    },

    listSignageSchedules(propertyId: string): SignageScheduleRecord[] {
      return [...signageSchedules.values()].filter((s) => s.propertyId === propertyId);
    },

    upsertMeetingSession(record: MeetingSessionRecord): void {
      const k = `${record.propertyId}:${record.meetingRoomId}`;
      meetingSessions.set(k, { ...record });
    },

    listMeetingSessions(propertyId: string): MeetingSessionRecord[] {
      return [...meetingSessions.values()].filter((m) => m.propertyId === propertyId);
    },

    upsertRoomOrder(record: RoomOrderRecord): void {
      const k = `${record.propertyId}:${record.orderId}`;
      roomOrders.set(k, { ...record });
    },

    listRoomOrders(propertyId: string): RoomOrderRecord[] {
      return [...roomOrders.values()].filter((o) => o.propertyId === propertyId);
    },

    upsertIptvChannel(record: IptvChannelRecord): void {
      const k = `${record.propertyId}:${record.channelId}`;
      iptvChannels.set(k, { ...record });
    },

    listIptvChannels(propertyId: string): IptvChannelRecord[] {
      return [...iptvChannels.values()].filter((c) => c.propertyId === propertyId);
    },
  };
}
