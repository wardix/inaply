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

export interface IptvChannelRecord {
  propertyId: string;
  channelId: string;
  name: string;
  streamUrl: string;
}

export interface CmsRepository {
  verifyGatewayToken(propertyId: string, token: string): boolean;
  setRoomStatus(propertyId: string, roomNumber: string, status: "vacant" | "occupied"): boolean;
  getDelta(propertyId: string, sinceSeq: number): { seq: number; force_checkout_rooms: string[] };
  upsertSignageSchedule(record: SignageScheduleRecord): void;
  listSignageSchedules(propertyId: string): SignageScheduleRecord[];
  upsertMeetingSession(record: MeetingSessionRecord): void;
  listMeetingSessions(propertyId: string): MeetingSessionRecord[];
  upsertIptvChannel(record: IptvChannelRecord): void;
  listIptvChannels(propertyId: string): IptvChannelRecord[];
}

export function createInMemoryCmsRepository() {
  const gatewayTokens = new Map<string, string>();
  const rooms = new Map<string, "vacant" | "occupied">();
  const forceCheckoutRoomsByProp = new Map<string, string[]>();
  const signageSchedules: SignageScheduleRecord[] = [];
  const meetingSessions: MeetingSessionRecord[] = [];
  const iptvChannels: IptvChannelRecord[] = [];

  return {
    seedGatewayToken(propertyId: string, token: string): void {
      gatewayTokens.set(propertyId, token);
    },

    seedRoom(propertyId: string, roomNumber: string, status: "vacant" | "occupied"): void {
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
        const list = forceCheckoutRoomsByProp.get(propertyId) ?? [];
        list.push(roomNumber);
        forceCheckoutRoomsByProp.set(propertyId, list);
      }
      return true;
    },

    getDelta(propertyId: string, sinceSeq: number): { seq: number; force_checkout_rooms: string[] } {
      return {
        seq: sinceSeq + 1,
        force_checkout_rooms: [...(forceCheckoutRoomsByProp.get(propertyId) ?? [])],
      };
    },

    upsertSignageSchedule(record: SignageScheduleRecord): void {
      signageSchedules.push({ ...record });
    },

    listSignageSchedules(propertyId: string): SignageScheduleRecord[] {
      return signageSchedules.filter((s) => s.propertyId === propertyId);
    },

    upsertMeetingSession(record: MeetingSessionRecord): void {
      meetingSessions.push({ ...record });
    },

    listMeetingSessions(propertyId: string): MeetingSessionRecord[] {
      return meetingSessions.filter((m) => m.propertyId === propertyId);
    },

    upsertIptvChannel(record: IptvChannelRecord): void {
      iptvChannels.push({ ...record });
    },

    listIptvChannels(propertyId: string): IptvChannelRecord[] {
      return iptvChannels.filter((c) => c.propertyId === propertyId);
    },
  };
}
