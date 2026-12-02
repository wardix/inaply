import { createAdCampaign, type GuestSegment } from "./ads-campaign";
import { calculateMeteredAmount, type PropertyLineInput } from "./billing";
import type { ApiSession } from "./cms-auth";
import type { CmsRepository, StoredAdCampaign } from "./cms-repository";
import type { MessagePriority } from "./guest-messages";
import {
  CloudbedsAdapter,
  LittleHotelierAdapter,
  OperaAdapter,
  RealtaAdapter,
  VHPAdapter,
  type PMSAdapter,
} from "./pms-adapter";
import {
  authorizePropertyAccess,
  filterVisibleProperties,
  type AuthUser,
  type PropertyRecord,
  type UserRole,
} from "./rbac";
import { filterIptvChannels, type OrderLineInput } from "./room-order";
import { sanitizeWelcomeBranding } from "./welcome-branding";

export type { ApiSession } from "./cms-auth";

export interface ApiResponse<T = unknown> {
  status: number;
  body: T;
  headers?: Record<string, string>;
}

const FO_ROLES = new Set<UserRole>(["hotel_fo", "hotel_gm", "super_admin", "partner_admin"]);
const MARKETING_ROLES = new Set<UserRole>([
  "hotel_marketing",
  "hotel_gm",
  "super_admin",
  "partner_admin",
]);
const READ_PROPERTY_ROLES = new Set<UserRole>([
  "super_admin",
  "partner_admin",
  "hotel_gm",
  "hotel_marketing",
  "hotel_fo",
  "noc_support",
]);

const PMS_ADAPTERS: Record<string, PMSAdapter> = {
  vhp: new VHPAdapter(),
  realta: new RealtaAdapter(),
  cloudbeds: new CloudbedsAdapter(),
  little_hotelier: new LittleHotelierAdapter(),
  opera: new OperaAdapter(),
};

function toAuthUser(session: ApiSession): AuthUser {
  return {
    id: session.userId,
    role: session.role,
    propertyId: session.propertyId,
    partnerId: session.partnerId,
  };
}

async function authorizeProperty(
  repo: CmsRepository,
  session: ApiSession | null,
  propertyId: string,
  allowedRoles: Set<UserRole>
): Promise<{ ok: true; property: PropertyRecord } | { ok: false; response: ApiResponse }> {
  if (!session) {
    return { ok: false, response: { status: 401, body: { error: "Unauthorized" } } };
  }
  if (!allowedRoles.has(session.role)) {
    return { ok: false, response: { status: 403, body: { error: "Forbidden" } } };
  }
  const property = await repo.getProperty(propertyId);
  if (!property) {
    return { ok: false, response: { status: 404, body: { error: "Property not found" } } };
  }
  const authz = authorizePropertyAccess(toAuthUser(session), property);
  if (authz.status === 403) {
    return { ok: false, response: { status: 403, body: { error: "Forbidden" } } };
  }
  return { ok: true, property };
}

export function createCmsApiHandlers(repo: CmsRepository) {
  let idSeq = 0;

  return {
    async listProperties(input: { session: ApiSession | null }): Promise<ApiResponse> {
      if (!input.session) {
        return { status: 401, body: { error: "Unauthorized" } };
      }
      const all = await repo.listProperties();
      const visible = filterVisibleProperties(toAuthUser(input.session), all);
      return { status: 200, body: { properties: visible } };
    },

    async createProperty(input: {
      session: ApiSession | null;
      id: string;
      partnerId: string;
      name: string;
    }): Promise<ApiResponse> {
      if (!input.session) {
        return { status: 401, body: { error: "Unauthorized" } };
      }
      if (input.session.role === "partner_admin") {
        if (input.session.partnerId !== input.partnerId) {
          return { status: 403, body: { error: "Forbidden" } };
        }
      } else if (input.session.role !== "super_admin") {
        return { status: 403, body: { error: "Forbidden" } };
      }
      if (!input.id.trim() || !input.partnerId.trim() || !input.name.trim()) {
        return { status: 400, body: { error: "id, partnerId, and name are required" } };
      }
      const property = await repo.upsertProperty({
        id: input.id.trim(),
        partnerId: input.partnerId.trim(),
        name: input.name.trim(),
      });
      return { status: 201, body: { property } };
    },

    async createGateway(input: {
      session: ApiSession | null;
      propertyId: string;
      name: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(
        repo,
        input.session,
        input.propertyId,
        new Set<UserRole>(["super_admin", "partner_admin", "hotel_gm"])
      );
      if (!auth.ok) return auth.response;
      if (!input.name.trim()) {
        return { status: 400, body: { error: "name is required" } };
      }
      const gateway = await repo.createGateway({
        propertyId: input.propertyId,
        name: input.name.trim(),
      });
      return { status: 201, body: { gateway } };
    },

    async createRoom(input: {
      session: ApiSession | null;
      propertyId: string;
      roomNumber: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(
        repo,
        input.session,
        input.propertyId,
        new Set<UserRole>(["super_admin", "partner_admin", "hotel_gm", "hotel_fo"])
      );
      if (!auth.ok) return auth.response;
      if (!input.roomNumber.trim()) {
        return { status: 400, body: { error: "roomNumber is required" } };
      }
      try {
        const room = await repo.createRoom({
          propertyId: input.propertyId,
          roomNumber: input.roomNumber.trim(),
        });
        return { status: 201, body: { room } };
      } catch (err) {
        return { status: 409, body: { error: (err as Error).message } };
      }
    },

    async createReceiver(input: {
      session: ApiSession | null;
      gatewayId: string;
      roomId: string;
      deviceId: string;
    }): Promise<ApiResponse> {
      if (!input.session) {
        return { status: 401, body: { error: "Unauthorized" } };
      }
      if (!new Set<UserRole>(["super_admin", "partner_admin", "hotel_gm"]).has(input.session.role)) {
        return { status: 403, body: { error: "Forbidden" } };
      }
      if (!input.gatewayId || !input.roomId || !input.deviceId.trim()) {
        return { status: 400, body: { error: "gatewayId, roomId, and deviceId are required" } };
      }
      try {
        const receiver = await repo.createReceiver({
          gatewayId: input.gatewayId,
          roomId: input.roomId,
          deviceId: input.deviceId.trim(),
        });
        const prop = await repo.getProperty(receiver.propertyId);
        if (prop && authorizePropertyAccess(toAuthUser(input.session), prop).status === 403) {
          return { status: 403, body: { error: "Forbidden" } };
        }
        return { status: 201, body: { receiver } };
      } catch (err) {
        return { status: 400, body: { error: (err as Error).message } };
      }
    },

    async foCheckIn(input: {
      session: ApiSession | null;
      propertyId: string;
      roomNumber: string;
      guestName: string;
      segment?: string;
      checkoutAt?: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(repo, input.session, input.propertyId, FO_ROLES);
      if (!auth.ok) return auth.response;
      if (!input.guestName.trim()) {
        return { status: 400, body: { error: "guestName is required" } };
      }
      const room = await repo.checkInRoom({
        propertyId: input.propertyId,
        roomNumber: input.roomNumber,
        guestName: input.guestName.trim(),
        segment: input.segment,
        checkoutAt: input.checkoutAt,
      });
      if (!room) {
        return { status: 404, body: { error: "Room not found" } };
      }
      await repo.recordAuditLog({
        propertyId: input.propertyId,
        actor_id: input.session!.userId,
        room_id: room.id,
        action: "check_in",
        timestamp: new Date().toISOString(),
      });
      return { status: 200, body: { status: "checked_in", room } };
    },

    async foCheckOut(input: {
      session: ApiSession | null;
      propertyId: string;
      roomNumber: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(repo, input.session, input.propertyId, FO_ROLES);
      if (!auth.ok) return auth.response;

      const room = await repo.getRoom(input.propertyId, input.roomNumber);
      const ok = await repo.setRoomStatus(input.propertyId, input.roomNumber, "vacant");
      if (!ok || !room) {
        return { status: 404, body: { error: "Room not found" } };
      }
      await repo.recordAuditLog({
        propertyId: input.propertyId,
        actor_id: input.session!.userId,
        room_id: room.id,
        action: "check_out",
        timestamp: new Date().toISOString(),
      });
      return { status: 200, body: { status: "checked_out", roomNumber: input.roomNumber } };
    },

    async foRoomMove(input: {
      session: ApiSession | null;
      propertyId: string;
      fromRoomNumber: string;
      toRoomNumber: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(repo, input.session, input.propertyId, FO_ROLES);
      if (!auth.ok) return auth.response;
      const moved = await repo.roomMove({
        propertyId: input.propertyId,
        fromRoomNumber: input.fromRoomNumber,
        toRoomNumber: input.toRoomNumber,
      });
      if (!moved.ok) {
        return { status: 400, body: { error: moved.error ?? "Room move failed" } };
      }
      const toRoom = await repo.getRoom(input.propertyId, input.toRoomNumber);
      await repo.recordAuditLog({
        propertyId: input.propertyId,
        actor_id: input.session!.userId,
        room_id: toRoom?.id ?? input.toRoomNumber,
        action: "room_move",
        timestamp: new Date().toISOString(),
      });
      return {
        status: 200,
        body: {
          status: "moved",
          fromRoomNumber: input.fromRoomNumber,
          toRoomNumber: input.toRoomNumber,
        },
      };
    },

    async foExtendStay(input: {
      session: ApiSession | null;
      propertyId: string;
      roomNumber: string;
      checkoutAt: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(repo, input.session, input.propertyId, FO_ROLES);
      if (!auth.ok) return auth.response;
      if (!input.checkoutAt.trim()) {
        return { status: 400, body: { error: "checkoutAt is required" } };
      }
      const res = await repo.extendRoomStay({
        propertyId: input.propertyId,
        roomNumber: input.roomNumber,
        checkoutAt: input.checkoutAt,
      });
      if (!res.ok) {
        return { status: 400, body: { error: "Room is not occupied or does not exist" } };
      }
      const room = await repo.getRoom(input.propertyId, input.roomNumber);
      await repo.recordAuditLog({
        propertyId: input.propertyId,
        actor_id: input.session!.userId,
        room_id: room?.id ?? input.roomNumber,
        action: "extend_stay",
        timestamp: new Date().toISOString(),
      });
      return { status: 200, body: { status: "extended", checkoutAt: input.checkoutAt } };
    },

    async pmsWebhook(input: {
      authorized: boolean;
      propertyId: string;
      vendor: string;
      payload: Record<string, unknown>;
    }): Promise<ApiResponse> {
      if (!input.authorized) {
        return { status: 401, body: { error: "Unauthorized" } };
      }
      const prop = await repo.getProperty(input.propertyId);
      if (!prop) {
        return { status: 404, body: { error: "Property not found" } };
      }
      const adapter = PMS_ADAPTERS[input.vendor.toLowerCase()];
      if (!adapter) {
        return { status: 400, body: { error: `Unsupported PMS vendor: ${input.vendor}` } };
      }
      let ev;
      try {
        ev = adapter.normalize(input.payload);
      } catch (err) {
        return { status: 400, body: { error: (err as Error).message } };
      }

      if (ev.type === "CheckIn") {
        const room = await repo.checkInRoom({
          propertyId: input.propertyId,
          roomNumber: ev.room_number,
          guestName: ev.guest_name ?? "Guest",
          segment: ev.segment,
          checkoutAt: ev.checkout_at,
          pmsResvId: ev.pms_resv_id,
        });
        if (!room) return { status: 404, body: { error: "Room not found" } };
        return { status: 200, body: { status: "processed", event: ev.type, ignored: false } };
      }

      if (ev.type === "RoomMove") {
        const res = await repo.roomMove({
          propertyId: input.propertyId,
          fromRoomNumber: ev.from_room_number ?? ev.room_number,
          toRoomNumber: ev.room_number,
          pmsResvId: ev.pms_resv_id,
        });
        if (!res.ok) return { status: 400, body: { error: res.error ?? "Room move failed" } };
        return { status: 200, body: { status: "processed", event: ev.type, ignored: false } };
      }

      if (ev.type === "UpdateStay") {
        const res = await repo.extendRoomStay({
          propertyId: input.propertyId,
          roomNumber: ev.room_number,
          checkoutAt: ev.checkout_at ?? new Date().toISOString(),
          pmsResvId: ev.pms_resv_id,
        });
        return {
          status: 200,
          body: { status: "processed", event: ev.type, ignored: Boolean(res.ignored) },
        };
      }

      const out = await repo.checkOutRoom({
        propertyId: input.propertyId,
        roomNumber: ev.room_number,
        pmsResvId: ev.pms_resv_id,
      });
      return {
        status: 200,
        body: { status: "processed", event: ev.type, ignored: Boolean(out.ignored) },
      };
    },

    async createAd(input: {
      session: ApiSession | null;
      id?: string;
      propertyId: string;
      title: string;
      mediaUrl: string;
      mimeType: string;
      ctaUrl?: string;
      targetSegments: GuestSegment[];
      startsAt: string;
      endsAt: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(repo, input.session, input.propertyId, MARKETING_ROLES);
      if (!auth.ok) return auth.response;
      try {
        const validated = createAdCampaign({
          propertyId: input.propertyId,
          title: input.title,
          mediaUrl: input.mediaUrl,
          mimeType: input.mimeType,
          targetSegments: input.targetSegments,
          startsAt: new Date(input.startsAt),
          endsAt: new Date(input.endsAt),
        });
        const stored: StoredAdCampaign = {
          id: input.id?.trim() || `ad-${++idSeq}`,
          propertyId: validated.propertyId,
          title: validated.title,
          mediaUrl: validated.mediaUrl,
          mimeType: validated.mimeType,
          ctaUrl: input.ctaUrl,
          targetSegments: validated.targetSegments,
          active: validated.active,
          startsAt: validated.startsAt.toISOString(),
          endsAt: validated.endsAt.toISOString(),
        };
        const saved = await repo.createAdCampaign(stored);
        return { status: 201, body: { ad: saved } };
      } catch (err) {
        return { status: 400, body: { error: (err as Error).message } };
      }
    },

    async listAds(input: {
      session: ApiSession | null;
      propertyId: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(
        repo,
        input.session,
        input.propertyId,
        READ_PROPERTY_ROLES
      );
      if (!auth.ok) return auth.response;
      const ads = await repo.listAdCampaigns(input.propertyId);
      return { status: 200, body: { ads } };
    },

    async createMessage(input: {
      session: ApiSession | null;
      id?: string;
      propertyId: string;
      roomNumber: string | null;
      title: string;
      body: string;
      priority: MessagePriority;
      showAsOverlay: boolean;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(repo, input.session, input.propertyId, FO_ROLES);
      if (!auth.ok) return auth.response;
      if (input.roomNumber !== null) {
        const room = await repo.getRoom(input.propertyId, input.roomNumber);
        if (!room) {
          return {
            status: 403,
            body: { error: "Forbidden: room does not belong to target property" },
          };
        }
      }
      const message = await repo.createGuestMessage({
        id: input.id?.trim() || `msg-${++idSeq}`,
        propertyId: input.propertyId,
        roomNumber: input.roomNumber,
        title: input.title,
        body: input.body,
        priority: input.priority,
        showAsOverlay: input.showAsOverlay,
        isBroadcast: input.roomNumber === null,
      });
      return { status: 201, body: { message } };
    },

    async listMessages(input: {
      session: ApiSession | null;
      propertyId: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(
        repo,
        input.session,
        input.propertyId,
        READ_PROPERTY_ROLES
      );
      if (!auth.ok) return auth.response;
      const messages = await repo.listGuestMessages(input.propertyId);
      return { status: 200, body: { messages } };
    },

    async getBranding(input: {
      session: ApiSession | null;
      propertyId: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(
        repo,
        input.session,
        input.propertyId,
        READ_PROPERTY_ROLES
      );
      if (!auth.ok) return auth.response;
      const branding =
        (await repo.getPropertyBranding(input.propertyId)) ??
        sanitizeWelcomeBranding({ hotelName: auth.property.name });
      return { status: 200, body: { branding } };
    },

    async updateBranding(input: {
      session: ApiSession | null;
      propertyId: string;
      hotelName?: string;
      themeColor?: string;
      logoUrl?: string;
      welcomeTitle?: string;
      welcomeSubtitle?: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(repo, input.session, input.propertyId, MARKETING_ROLES);
      if (!auth.ok) return auth.response;
      const sanitized = sanitizeWelcomeBranding({
        hotelName: input.hotelName?.trim() || auth.property.name,
        themeColor: input.themeColor,
        logoUrl: input.logoUrl,
        welcomeTitle: input.welcomeTitle,
        welcomeSubtitle: input.welcomeSubtitle,
      });
      const branding = await repo.upsertPropertyBranding(input.propertyId, sanitized);
      return { status: 200, body: { branding } };
    },

    async syncDelta(input: {
      gatewayToken: string | null;
      propertyId: string;
      sinceSeq: number;
    }): Promise<ApiResponse> {
      if (
        !input.gatewayToken ||
        !(await repo.verifyGatewayToken(input.propertyId, input.gatewayToken))
      ) {
        return { status: 401, body: { error: "Unauthorized" } };
      }
      const delta = await repo.getDelta(input.propertyId, input.sinceSeq);
      return { status: 200, body: delta };
    },

    async ingestTelemetry(input: {
      gatewayToken: string | null;
      propertyId: string;
      raw: Record<string, unknown>;
    }): Promise<ApiResponse> {
      if (
        !input.gatewayToken ||
        !(await repo.verifyGatewayToken(input.propertyId, input.gatewayToken))
      ) {
        return { status: 401, body: { error: "Unauthorized" } };
      }
      const protocol = typeof input.raw.protocol === "string" ? input.raw.protocol : "";
      if (!protocol) {
        return { status: 400, body: { error: "protocol is required" } };
      }
      const session_duration =
        typeof input.raw.session_duration === "number" &&
        Number.isFinite(input.raw.session_duration)
          ? Math.max(0, input.raw.session_duration)
          : 0;
      const timestamp =
        typeof input.raw.timestamp === "string" && input.raw.timestamp
          ? input.raw.timestamp
          : new Date().toISOString();

      await repo.recordTelemetry({
        property_id: input.propertyId,
        protocol,
        session_duration,
        ad_id: typeof input.raw.ad_id === "string" ? input.raw.ad_id : undefined,
        timestamp,
      });
      return { status: 202, body: { accepted: true } };
    },

    async dailyAnalytics(input: {
      session: ApiSession | null;
      propertyId: string;
      date: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(
        repo,
        input.session,
        input.propertyId,
        READ_PROPERTY_ROLES
      );
      if (!auth.ok) return auth.response;
      const report = await repo.getDailyAnalytics(input.propertyId, input.date);
      return { status: 200, body: { report } };
    },

    async qrRedirect(input: { propertyId: string; adId: string }): Promise<ApiResponse> {
      const ad = await repo.getRegisteredAd(input.propertyId, input.adId);
      if (!ad || !ad.ctaUrl) {
        return { status: 404, body: { error: "Ad not found" } };
      }
      try {
        const parsed = new URL(ad.ctaUrl);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return { status: 404, body: { error: "Invalid redirect target" } };
        }
      } catch {
        return { status: 404, body: { error: "Invalid redirect target" } };
      }
      await repo.incrementQrClick(input.propertyId, input.adId);
      return { status: 302, body: {}, headers: { location: ad.ctaUrl } };
    },

    async generateInvoice(input: {
      session: ApiSession | null;
      partnerId: string;
      period: string;
      discountBps: number;
      properties: PropertyLineInput[];
    }): Promise<ApiResponse> {
      if (!input.session) {
        return { status: 401, body: { error: "Unauthorized" } };
      }
      if (input.session.role === "partner_admin") {
        if (input.session.partnerId !== input.partnerId) {
          return { status: 403, body: { error: "Forbidden" } };
        }
      } else if (input.session.role !== "super_admin") {
        return { status: 403, body: { error: "Forbidden" } };
      }

      const existing = await repo.getPartnerInvoice(input.partnerId, input.period);
      if (existing) {
        return { status: 200, body: { invoice: existing } };
      }

      let grossTotalMinor = 0;
      for (const prop of input.properties) {
        grossTotalMinor += calculateMeteredAmount(prop);
      }
      const clampedBps = Math.max(0, Math.min(10_000, input.discountBps));
      const discountTotalMinor = Math.round((grossTotalMinor * clampedBps) / 10_000);
      const netTotalMinor = grossTotalMinor - discountTotalMinor;

      const invoice = await repo.upsertPartnerInvoice({
        invoiceId: `inv-${input.partnerId}-${input.period}`,
        partnerId: input.partnerId,
        period: input.period,
        grossTotalMinor,
        discountTotalMinor,
        netTotalMinor,
      });
      return { status: 201, body: { invoice } };
    },

    async listInvoices(input: {
      session: ApiSession | null;
      partnerId: string;
    }): Promise<ApiResponse> {
      if (!input.session) {
        return { status: 401, body: { error: "Unauthorized" } };
      }
      if (input.session.role === "partner_admin") {
        if (input.session.partnerId !== input.partnerId) {
          return { status: 403, body: { error: "Forbidden" } };
        }
      } else if (input.session.role !== "super_admin") {
        return { status: 403, body: { error: "Forbidden" } };
      }
      const invoices = await repo.listPartnerInvoices(input.partnerId);
      return { status: 200, body: { invoices } };
    },

    async upsertSignageSchedule(input: {
      session: ApiSession | null;
      propertyId: string;
      zone: string;
      playlistId: string;
      startHour: number;
      endHour: number;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(repo, input.session, input.propertyId, MARKETING_ROLES);
      if (!auth.ok) return auth.response;
      if (
        !Number.isInteger(input.startHour) ||
        !Number.isInteger(input.endHour) ||
        input.startHour < 0 ||
        input.endHour > 24 ||
        input.startHour >= input.endHour
      ) {
        return { status: 400, body: { error: "Invalid schedule hours" } };
      }
      await repo.upsertSignageSchedule({
        propertyId: input.propertyId,
        zone: input.zone,
        playlistId: input.playlistId,
        startHour: input.startHour,
        endHour: input.endHour,
      });
      return { status: 200, body: { status: "saved" } };
    },

    async listSignageSchedules(input: {
      session: ApiSession | null;
      propertyId: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(
        repo,
        input.session,
        input.propertyId,
        READ_PROPERTY_ROLES
      );
      if (!auth.ok) return auth.response;
      const schedules = await repo.listSignageSchedules(input.propertyId);
      return { status: 200, body: { schedules } };
    },

    async upsertMeetingSession(input: {
      session: ApiSession | null;
      propertyId: string;
      meetingRoomId: string;
      sessionCode: string;
      backdropTitle: string;
      expiresAt: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(repo, input.session, input.propertyId, FO_ROLES);
      if (!auth.ok) return auth.response;
      if (!input.sessionCode.trim() || Number.isNaN(new Date(input.expiresAt).getTime())) {
        return { status: 400, body: { error: "Valid sessionCode and expiresAt are required" } };
      }
      await repo.upsertMeetingSession({
        propertyId: input.propertyId,
        meetingRoomId: input.meetingRoomId,
        sessionCode: input.sessionCode.trim(),
        backdropTitle: input.backdropTitle,
        expiresAt: input.expiresAt,
      });
      return { status: 200, body: { status: "saved" } };
    },

    async listMeetingSessions(input: {
      session: ApiSession | null;
      propertyId: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(
        repo,
        input.session,
        input.propertyId,
        READ_PROPERTY_ROLES
      );
      if (!auth.ok) return auth.response;
      const sessions = await repo.listMeetingSessions(input.propertyId);
      return { status: 200, body: { sessions } };
    },

    async createRoomOrder(input: {
      session: ApiSession | null;
      propertyId: string;
      roomNumber: string;
      items: OrderLineInput[];
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(repo, input.session, input.propertyId, FO_ROLES);
      if (!auth.ok) return auth.response;
      const room = await repo.getRoom(input.propertyId, input.roomNumber);
      if (!room || room.status !== "occupied") {
        return { status: 400, body: { error: `Room ${input.roomNumber} is not occupied` } };
      }
      if (!Array.isArray(input.items) || input.items.length === 0) {
        return { status: 400, body: { error: "Order must contain at least one item" } };
      }

      let totalMinor = 0;
      for (const line of input.items) {
        if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
          return { status: 400, body: { error: `Invalid quantity for item ${line.itemId}` } };
        }
        const item = await repo.getRoomCatalogItem(input.propertyId, line.itemId);
        if (!item || !item.active || !Number.isInteger(item.priceMinor) || item.priceMinor < 0) {
          return { status: 400, body: { error: `Item ${line.itemId} is unavailable` } };
        }
        totalMinor += item.priceMinor * line.quantity;
      }

      const order = {
        orderId: `ord-${++idSeq}`,
        propertyId: input.propertyId,
        roomNumber: input.roomNumber,
        totalMinor,
        status: "pending" as const,
      };
      await repo.upsertRoomOrder(order);
      return { status: 201, body: { order } };
    },

    async listRoomOrders(input: {
      session: ApiSession | null;
      propertyId: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(
        repo,
        input.session,
        input.propertyId,
        READ_PROPERTY_ROLES
      );
      if (!auth.ok) return auth.response;
      const orders = await repo.listRoomOrders(input.propertyId);
      return { status: 200, body: { orders } };
    },

    async listIptvChannels(input: {
      session: ApiSession | null;
      propertyId: string;
      roomPackage: string;
    }): Promise<ApiResponse> {
      const auth = await authorizeProperty(
        repo,
        input.session,
        input.propertyId,
        READ_PROPERTY_ROLES
      );
      if (!auth.ok) return auth.response;
      const all = await repo.listIptvChannels(input.propertyId);
      const filtered = filterIptvChannels(
        all.map((c) => ({
          channelId: c.channelId,
          propertyId: c.propertyId,
          name: c.name,
          streamUrl: c.streamUrl,
          allowedPackages: c.allowedPackages ?? ["basic"],
        })),
        input.propertyId,
        input.roomPackage
      );
      return { status: 200, body: { channels: filtered } };
    },
  };
}
