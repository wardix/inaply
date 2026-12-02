import type { AdCampaign } from "./ads-campaign";
import type { AnonymousTelemetryEvent, DailyAnalyticsReport } from "./analytics";
import type { PartnerInvoice } from "./billing";
import type { AuditLogEntry } from "./fo-console";
import type { MessagePriority } from "./guest-messages";
import type { PropertyRecord } from "./rbac";
import type { WelcomeBranding } from "./welcome-branding";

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
  expiresAt: string;
}

export interface RoomOrderRecord {
  orderId: string;
  propertyId: string;
  roomNumber: string;
  totalMinor: number;
  status: "pending" | "preparing" | "delivered" | "cancelled";
}

export interface RoomCatalogItemRecord {
  propertyId: string;
  itemId: string;
  name: string;
  priceMinor: number;
  active: boolean;
}

export interface IptvChannelRecord {
  propertyId: string;
  channelId: string;
  name: string;
  streamUrl: string;
  allowedPackages?: string[];
}

export interface CloudSyncDelta {
  seq: number;
  ads: string[];
  messages: string[];
  force_checkout_rooms: string[];
  receivers: Array<Record<string, unknown>>;
}

export interface RoomStatusRecord {
  id: string;
  propertyId: string;
  roomNumber: string;
  status: "vacant" | "occupied";
  guestName?: string;
  segment?: string;
  checkoutAt?: string;
  pmsResvId?: string;
}

export interface GatewayRecord {
  id: string;
  propertyId: string;
  name: string;
}

export interface ReceiverRecord {
  id: string;
  propertyId: string;
  gatewayId: string;
  roomId: string;
  deviceId: string;
}

export interface StoredAdCampaign extends Omit<AdCampaign, "startsAt" | "endsAt"> {
  id: string;
  ctaUrl?: string;
  startsAt: string;
  endsAt: string;
}

export interface StoredGuestMessage {
  id: string;
  propertyId: string;
  roomNumber: string | null;
  title: string;
  body: string;
  priority: MessagePriority;
  showAsOverlay: boolean;
  isBroadcast: boolean;
}

export interface CmsRepository {
  getProperty(propertyId: string): Promise<PropertyRecord | null>;
  listProperties(): Promise<PropertyRecord[]>;
  upsertProperty(property: PropertyRecord): Promise<PropertyRecord>;

  createGateway(input: { propertyId: string; name: string }): Promise<GatewayRecord>;
  createRoom(input: { propertyId: string; roomNumber: string }): Promise<RoomStatusRecord>;
  createReceiver(input: {
    gatewayId: string;
    roomId: string;
    deviceId: string;
  }): Promise<ReceiverRecord>;

  verifyGatewayToken(propertyId: string, token: string): Promise<boolean>;

  getRoom(propertyId: string, roomNumber: string): Promise<RoomStatusRecord | null>;
  setRoomStatus(
    propertyId: string,
    roomNumber: string,
    status: "vacant" | "occupied"
  ): Promise<boolean>;
  checkInRoom(input: {
    propertyId: string;
    roomNumber: string;
    guestName: string;
    segment?: string;
    checkoutAt?: string;
    pmsResvId?: string;
  }): Promise<RoomStatusRecord | null>;
  extendRoomStay(input: {
    propertyId: string;
    roomNumber: string;
    checkoutAt: string;
    pmsResvId?: string;
  }): Promise<{ ok: boolean; ignored?: boolean }>;
  checkOutRoom(input: {
    propertyId: string;
    roomNumber: string;
    pmsResvId?: string;
  }): Promise<{ ok: boolean; ignored?: boolean }>;
  roomMove(input: {
    propertyId: string;
    fromRoomNumber: string;
    toRoomNumber: string;
    pmsResvId?: string;
  }): Promise<{ ok: boolean; error?: string }>;
  recordAuditLog(entry: AuditLogEntry & { propertyId: string }): Promise<void>;

  getDelta(propertyId: string, sinceSeq: number): Promise<CloudSyncDelta>;

  createAdCampaign(record: StoredAdCampaign): Promise<StoredAdCampaign>;
  listAdCampaigns(propertyId: string): Promise<StoredAdCampaign[]>;
  getRegisteredAd(propertyId: string, adId: string): Promise<StoredAdCampaign | null>;

  createGuestMessage(record: StoredGuestMessage): Promise<StoredGuestMessage>;
  listGuestMessages(propertyId: string): Promise<StoredGuestMessage[]>;

  upsertPropertyBranding(
    propertyId: string,
    branding: WelcomeBranding
  ): Promise<WelcomeBranding>;
  getPropertyBranding(propertyId: string): Promise<WelcomeBranding | null>;

  recordTelemetry(event: AnonymousTelemetryEvent): Promise<void>;
  getDailyAnalytics(propertyId: string, date: string): Promise<DailyAnalyticsReport>;
  incrementQrClick(propertyId: string, adId: string): Promise<void>;

  upsertPartnerInvoice(invoice: PartnerInvoice): Promise<PartnerInvoice>;
  getPartnerInvoice(partnerId: string, period: string): Promise<PartnerInvoice | null>;
  listPartnerInvoices(partnerId: string): Promise<PartnerInvoice[]>;

  upsertSignageSchedule(record: SignageScheduleRecord): Promise<void>;
  listSignageSchedules(propertyId: string): Promise<SignageScheduleRecord[]>;

  upsertMeetingSession(record: MeetingSessionRecord): Promise<void>;
  listMeetingSessions(propertyId: string): Promise<MeetingSessionRecord[]>;

  upsertRoomCatalogItem(item: RoomCatalogItemRecord): Promise<void>;
  getRoomCatalogItem(
    propertyId: string,
    itemId: string
  ): Promise<RoomCatalogItemRecord | null>;

  upsertRoomOrder(record: RoomOrderRecord): Promise<void>;
  listRoomOrders(propertyId: string): Promise<RoomOrderRecord[]>;

  upsertIptvChannel(record: IptvChannelRecord): Promise<void>;
  listIptvChannels(propertyId: string): Promise<IptvChannelRecord[]>;
}

type DeltaEvent = {
  seq: number;
  forceCheckoutRoom?: string;
  adId?: string;
  messageId?: string;
};

export function createInMemoryCmsRepository() {
  const properties = new Map<string, PropertyRecord>();
  const gatewayTokens = new Map<string, string>();
  const gateways = new Map<string, GatewayRecord>();
  const rooms = new Map<string, RoomStatusRecord>();
  const roomsById = new Map<string, RoomStatusRecord>();
  const receivers = new Map<string, ReceiverRecord>();
  const receiverDeviceIds = new Set<string>();
  const deltaLogByProp = new Map<string, DeltaEvent[]>();
  const auditLogs: Array<AuditLogEntry & { propertyId: string }> = [];

  const ads = new Map<string, StoredAdCampaign>();
  const messages = new Map<string, StoredGuestMessage>();
  const brandings = new Map<string, WelcomeBranding>();
  const telemetryByProp = new Map<string, AnonymousTelemetryEvent[]>();
  const qrClicks = new Map<string, number>();
  const invoices = new Map<string, PartnerInvoice>();

  const signageSchedules = new Map<string, SignageScheduleRecord>();
  const meetingSessions = new Map<string, MeetingSessionRecord>();
  const roomCatalog = new Map<string, RoomCatalogItemRecord>();
  const roomOrders = new Map<string, RoomOrderRecord>();
  const iptvChannels = new Map<string, IptvChannelRecord>();

  let globalSeq = 0;
  let idSeq = 0;

  function appendDelta(propertyId: string, event: Omit<DeltaEvent, "seq">): void {
    const list = deltaLogByProp.get(propertyId) ?? [];
    list.push({ seq: ++globalSeq, ...event });
    deltaLogByProp.set(propertyId, list);
  }

  return {
    seedProperty(property: PropertyRecord): void {
      properties.set(property.id, { ...property });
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
      const key = `${propertyId}:${roomNumber}`;
      const existing = rooms.get(key);
      const record: RoomStatusRecord = existing
        ? { ...existing, status }
        : {
            id: `room-${++idSeq}`,
            propertyId,
            roomNumber,
            status,
          };
      rooms.set(key, record);
      roomsById.set(record.id, record);
    },

    async getProperty(propertyId: string): Promise<PropertyRecord | null> {
      return properties.get(propertyId) ?? null;
    },

    async listProperties(): Promise<PropertyRecord[]> {
      return [...properties.values()].map((p) => ({ ...p }));
    },

    async upsertProperty(property: PropertyRecord): Promise<PropertyRecord> {
      const saved = { ...property };
      properties.set(saved.id, saved);
      return saved;
    },

    async createGateway(input: { propertyId: string; name: string }): Promise<GatewayRecord> {
      if (!properties.has(input.propertyId)) {
        throw new Error(`Unknown property ${input.propertyId}`);
      }
      const gw: GatewayRecord = {
        id: `gw-${++idSeq}`,
        propertyId: input.propertyId,
        name: input.name,
      };
      gateways.set(gw.id, gw);
      return { ...gw };
    },

    async createRoom(input: {
      propertyId: string;
      roomNumber: string;
    }): Promise<RoomStatusRecord> {
      if (!properties.has(input.propertyId)) {
        throw new Error(`Unknown property ${input.propertyId}`);
      }
      const key = `${input.propertyId}:${input.roomNumber}`;
      if (rooms.has(key)) {
        throw new Error(
          `Duplicate room_number ${input.roomNumber} in property ${input.propertyId}`
        );
      }
      const room: RoomStatusRecord = {
        id: `room-${++idSeq}`,
        propertyId: input.propertyId,
        roomNumber: input.roomNumber,
        status: "vacant",
      };
      rooms.set(key, room);
      roomsById.set(room.id, room);
      return { ...room };
    },

    async createReceiver(input: {
      gatewayId: string;
      roomId: string;
      deviceId: string;
    }): Promise<ReceiverRecord> {
      const gw = gateways.get(input.gatewayId);
      if (!gw) {
        throw new Error(`Unknown gateway ${input.gatewayId}`);
      }
      const room = roomsById.get(input.roomId);
      if (!room) {
        throw new Error(`Unknown room ${input.roomId}`);
      }
      if (gw.propertyId !== room.propertyId) {
        throw new Error(
          `Cross-property mismatch: gateway ${gw.id} and room ${room.id} belong to different properties`
        );
      }
      if (receiverDeviceIds.has(input.deviceId)) {
        throw new Error(`Duplicate global device_id ${input.deviceId}`);
      }
      receiverDeviceIds.add(input.deviceId);
      const rcv: ReceiverRecord = {
        id: `rcv-${++idSeq}`,
        propertyId: gw.propertyId,
        gatewayId: input.gatewayId,
        roomId: input.roomId,
        deviceId: input.deviceId,
      };
      receivers.set(rcv.id, rcv);
      return { ...rcv };
    },

    async verifyGatewayToken(propertyId: string, token: string): Promise<boolean> {
      const expected = gatewayTokens.get(propertyId);
      return Boolean(expected && expected === token);
    },

    async getRoom(propertyId: string, roomNumber: string): Promise<RoomStatusRecord | null> {
      const r = rooms.get(`${propertyId}:${roomNumber}`);
      return r ? { ...r } : null;
    },

    async setRoomStatus(
      propertyId: string,
      roomNumber: string,
      status: "vacant" | "occupied"
    ): Promise<boolean> {
      const key = `${propertyId}:${roomNumber}`;
      const room = rooms.get(key);
      if (!room) return false;
      room.status = status;
      if (status === "vacant") {
        room.guestName = undefined;
        room.segment = undefined;
        room.checkoutAt = undefined;
        room.pmsResvId = undefined;
        appendDelta(propertyId, { forceCheckoutRoom: roomNumber });
      }
      return true;
    },

    async checkInRoom(input: {
      propertyId: string;
      roomNumber: string;
      guestName: string;
      segment?: string;
      checkoutAt?: string;
      pmsResvId?: string;
    }): Promise<RoomStatusRecord | null> {
      const key = `${input.propertyId}:${input.roomNumber}`;
      const room = rooms.get(key);
      if (!room) return null;
      room.status = "occupied";
      room.guestName = input.guestName;
      room.segment = input.segment;
      room.checkoutAt = input.checkoutAt;
      room.pmsResvId = input.pmsResvId;
      return { ...room };
    },

    async extendRoomStay(input: {
      propertyId: string;
      roomNumber: string;
      checkoutAt: string;
      pmsResvId?: string;
    }): Promise<{ ok: boolean; ignored?: boolean }> {
      const room = rooms.get(`${input.propertyId}:${input.roomNumber}`);
      if (!room || room.status !== "occupied") {
        return { ok: false };
      }
      if (input.pmsResvId && room.pmsResvId && room.pmsResvId !== input.pmsResvId) {
        return { ok: true, ignored: true };
      }
      room.checkoutAt = input.checkoutAt;
      return { ok: true };
    },

    async checkOutRoom(input: {
      propertyId: string;
      roomNumber: string;
      pmsResvId?: string;
    }): Promise<{ ok: boolean; ignored?: boolean }> {
      const room = rooms.get(`${input.propertyId}:${input.roomNumber}`);
      if (!room) return { ok: false };
      if (input.pmsResvId && (room.status !== "occupied" || room.pmsResvId !== input.pmsResvId)) {
        return { ok: true, ignored: true };
      }
      room.status = "vacant";
      room.guestName = undefined;
      room.segment = undefined;
      room.checkoutAt = undefined;
      room.pmsResvId = undefined;
      appendDelta(input.propertyId, { forceCheckoutRoom: input.roomNumber });
      return { ok: true };
    },

    async roomMove(input: {
      propertyId: string;
      fromRoomNumber: string;
      toRoomNumber: string;
      pmsResvId?: string;
    }): Promise<{ ok: boolean; error?: string }> {
      const fromRoom = rooms.get(`${input.propertyId}:${input.fromRoomNumber}`);
      const toRoom = rooms.get(`${input.propertyId}:${input.toRoomNumber}`);
      if (!fromRoom || !toRoom) {
        return { ok: false, error: "Room not found" };
      }
      if (fromRoom.status !== "occupied") {
        return { ok: false, error: `Source room ${input.fromRoomNumber} is not occupied` };
      }
      const sameResv =
        !input.pmsResvId || !fromRoom.pmsResvId || fromRoom.pmsResvId === input.pmsResvId;
      const guestName = fromRoom.guestName;
      const segment = fromRoom.segment;
      const checkoutAt = fromRoom.checkoutAt;
      const resvId = input.pmsResvId ?? fromRoom.pmsResvId;

      if (sameResv && input.fromRoomNumber !== input.toRoomNumber) {
        fromRoom.status = "vacant";
        fromRoom.guestName = undefined;
        fromRoom.segment = undefined;
        fromRoom.checkoutAt = undefined;
        fromRoom.pmsResvId = undefined;
        appendDelta(input.propertyId, { forceCheckoutRoom: input.fromRoomNumber });
      }

      toRoom.status = "occupied";
      toRoom.guestName = guestName;
      toRoom.segment = segment;
      toRoom.checkoutAt = checkoutAt;
      toRoom.pmsResvId = resvId;
      return { ok: true };
    },

    async recordAuditLog(entry: AuditLogEntry & { propertyId: string }): Promise<void> {
      auditLogs.push({ ...entry });
    },

    async getDelta(propertyId: string, sinceSeq: number): Promise<CloudSyncDelta> {
      const events = (deltaLogByProp.get(propertyId) ?? []).filter((e) => e.seq > sinceSeq);
      const maxSeq = events.length > 0 ? events[events.length - 1].seq : sinceSeq;
      const forceCheckout = new Set<string>();
      const adIds = new Set<string>();
      const messageIds = new Set<string>();
      for (const ev of events) {
        if (ev.forceCheckoutRoom) forceCheckout.add(ev.forceCheckoutRoom);
        if (ev.adId) adIds.add(ev.adId);
        if (ev.messageId) messageIds.add(ev.messageId);
      }
      return {
        seq: maxSeq,
        ads: [...adIds],
        messages: [...messageIds],
        force_checkout_rooms: [...forceCheckout],
        receivers: [],
      };
    },

    async createAdCampaign(record: StoredAdCampaign): Promise<StoredAdCampaign> {
      const saved = { ...record, targetSegments: [...record.targetSegments] };
      ads.set(`${saved.propertyId}:${saved.id}`, saved);
      appendDelta(saved.propertyId, { adId: saved.id });
      return saved;
    },

    async listAdCampaigns(propertyId: string): Promise<StoredAdCampaign[]> {
      return [...ads.values()]
        .filter((a) => a.propertyId === propertyId)
        .map((a) => ({ ...a, targetSegments: [...a.targetSegments] }));
    },

    async getRegisteredAd(propertyId: string, adId: string): Promise<StoredAdCampaign | null> {
      const ad = ads.get(`${propertyId}:${adId}`);
      return ad ? { ...ad, targetSegments: [...ad.targetSegments] } : null;
    },

    async createGuestMessage(record: StoredGuestMessage): Promise<StoredGuestMessage> {
      const saved = { ...record };
      messages.set(`${saved.propertyId}:${saved.id}`, saved);
      appendDelta(saved.propertyId, { messageId: saved.id });
      return saved;
    },

    async listGuestMessages(propertyId: string): Promise<StoredGuestMessage[]> {
      return [...messages.values()].filter((m) => m.propertyId === propertyId);
    },

    async upsertPropertyBranding(
      propertyId: string,
      branding: WelcomeBranding
    ): Promise<WelcomeBranding> {
      const saved = { ...branding };
      brandings.set(propertyId, saved);
      return saved;
    },

    async getPropertyBranding(propertyId: string): Promise<WelcomeBranding | null> {
      const b = brandings.get(propertyId);
      return b ? { ...b } : null;
    },

    async recordTelemetry(event: AnonymousTelemetryEvent): Promise<void> {
      const list = telemetryByProp.get(event.property_id) ?? [];
      list.push({ ...event });
      telemetryByProp.set(event.property_id, list);
    },

    async getDailyAnalytics(propertyId: string, date: string): Promise<DailyAnalyticsReport> {
      const events = (telemetryByProp.get(propertyId) ?? []).filter((e) =>
        e.timestamp.startsWith(date)
      );
      const protocol_counts: Record<string, number> = {};
      const hourCounts = new Map<number, number>();
      let ad_impressions = 0;

      for (const ev of events) {
        protocol_counts[ev.protocol] = (protocol_counts[ev.protocol] ?? 0) + 1;
        if (ev.ad_id) ad_impressions++;
        const hour = new Date(ev.timestamp).getUTCHours();
        if (!Number.isNaN(hour)) {
          hourCounts.set(hour, (hourCounts.get(hour) ?? 0) + 1);
        }
      }

      let peak_hour_utc: number | null = null;
      let maxCount = -1;
      for (const [hour, count] of hourCounts.entries()) {
        if (count > maxCount) {
          maxCount = count;
          peak_hour_utc = hour;
        }
      }

      return {
        property_id: propertyId,
        date,
        total_sessions: events.length,
        protocol_counts,
        ad_impressions,
        peak_hour_utc,
      };
    },

    async incrementQrClick(propertyId: string, adId: string): Promise<void> {
      const k = `${propertyId}:${adId}`;
      qrClicks.set(k, (qrClicks.get(k) ?? 0) + 1);
    },

    async upsertPartnerInvoice(invoice: PartnerInvoice): Promise<PartnerInvoice> {
      const k = `${invoice.partnerId}:${invoice.period}`;
      const existing = invoices.get(k);
      if (existing) return { ...existing };
      const saved = { ...invoice };
      invoices.set(k, saved);
      return saved;
    },

    async getPartnerInvoice(
      partnerId: string,
      period: string
    ): Promise<PartnerInvoice | null> {
      const inv = invoices.get(`${partnerId}:${period}`);
      return inv ? { ...inv } : null;
    },

    async listPartnerInvoices(partnerId: string): Promise<PartnerInvoice[]> {
      return [...invoices.values()]
        .filter((inv) => inv.partnerId === partnerId)
        .map((inv) => ({ ...inv }));
    },

    async upsertSignageSchedule(record: SignageScheduleRecord): Promise<void> {
      const k = `${record.propertyId}:${record.zone}:${record.startHour}:${record.endHour}`;
      signageSchedules.set(k, { ...record });
    },

    async listSignageSchedules(propertyId: string): Promise<SignageScheduleRecord[]> {
      return [...signageSchedules.values()].filter((s) => s.propertyId === propertyId);
    },

    async upsertMeetingSession(record: MeetingSessionRecord): Promise<void> {
      const k = `${record.propertyId}:${record.meetingRoomId}`;
      meetingSessions.set(k, { ...record });
    },

    async listMeetingSessions(propertyId: string): Promise<MeetingSessionRecord[]> {
      return [...meetingSessions.values()].filter((m) => m.propertyId === propertyId);
    },

    async upsertRoomCatalogItem(item: RoomCatalogItemRecord): Promise<void> {
      roomCatalog.set(`${item.propertyId}:${item.itemId}`, { ...item });
    },

    async getRoomCatalogItem(
      propertyId: string,
      itemId: string
    ): Promise<RoomCatalogItemRecord | null> {
      const item = roomCatalog.get(`${propertyId}:${itemId}`);
      return item ? { ...item } : null;
    },

    async upsertRoomOrder(record: RoomOrderRecord): Promise<void> {
      const k = `${record.propertyId}:${record.orderId}`;
      roomOrders.set(k, { ...record });
    },

    async listRoomOrders(propertyId: string): Promise<RoomOrderRecord[]> {
      return [...roomOrders.values()].filter((o) => o.propertyId === propertyId);
    },

    async upsertIptvChannel(record: IptvChannelRecord): Promise<void> {
      const k = `${record.propertyId}:${record.channelId}`;
      iptvChannels.set(k, {
        ...record,
        allowedPackages: record.allowedPackages ? [...record.allowedPackages] : ["basic"],
      });
    },

    async listIptvChannels(propertyId: string): Promise<IptvChannelRecord[]> {
      return [...iptvChannels.values()]
        .filter((c) => c.propertyId === propertyId)
        .map((c) => ({
          ...c,
          allowedPackages: c.allowedPackages ? [...c.allowedPackages] : ["basic"],
        }));
    },
  };
}
