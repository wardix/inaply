import { createHash } from "crypto";
import type { AnonymousTelemetryEvent, DailyAnalyticsReport } from "./analytics";
import type { PartnerInvoice } from "./billing";
import type {
  CloudSyncDelta,
  CmsRepository,
  GatewayRecord,
  IptvChannelRecord,
  MeetingSessionRecord,
  ReceiverRecord,
  RoomCatalogItemRecord,
  RoomOrderRecord,
  RoomStatusRecord,
  SignageScheduleRecord,
  StoredAdCampaign,
  StoredGuestMessage,
} from "./cms-repository";
import type { AuditLogEntry } from "./fo-console";
import type { PropertyRecord } from "./rbac";
import type { WelcomeBranding } from "./welcome-branding";

export interface SqlExecutor {
  query<T = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<{ rows: T[] }>;
}

function hashGatewayToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

function slugifyPropertyCode(id: string, name: string): string {
  const base = `${name}-${id}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  return base || id;
}

export function createPgCmsRepository(sql: SqlExecutor): CmsRepository {
  return {
    async getProperty(propertyId: string): Promise<PropertyRecord | null> {
      const res = await sql.query<{ id: string; partner_id: string; name: string }>(
        "SELECT id, partner_id, name FROM properties WHERE id = $1 LIMIT 1",
        [propertyId]
      );
      const row = res.rows[0];
      if (!row) return null;
      return { id: row.id, partnerId: row.partner_id, name: row.name };
    },

    async listProperties(): Promise<PropertyRecord[]> {
      const res = await sql.query<{ id: string; partner_id: string; name: string }>(
        "SELECT id, partner_id, name FROM properties ORDER BY created_at ASC"
      );
      return res.rows.map((row) => ({
        id: row.id,
        partnerId: row.partner_id,
        name: row.name,
      }));
    },

    async upsertProperty(property: PropertyRecord): Promise<PropertyRecord> {
      const res = await sql.query<{ id: string; partner_id: string; name: string }>(
        `INSERT INTO properties (id, partner_id, name, code, wifi_ssid)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id)
         DO UPDATE SET partner_id = EXCLUDED.partner_id, name = EXCLUDED.name
         RETURNING id, partner_id, name`,
        [
          property.id,
          property.partnerId,
          property.name,
          slugifyPropertyCode(property.id, property.name),
          "Hotel-WiFi",
        ]
      );
      const row = res.rows[0];
      return row
        ? { id: row.id, partnerId: row.partner_id, name: row.name }
        : { ...property };
    },

    async createGateway(input: { propertyId: string; name: string }): Promise<GatewayRecord> {
      const res = await sql.query<{ id: string; property_id: string; serial_number: string }>(
        `INSERT INTO gateways (property_id, serial_number, agent_version)
         VALUES ($1, $2, $3)
         RETURNING id, property_id, serial_number`,
        [input.propertyId, input.name, "1.0.0"]
      );
      const row = res.rows[0];
      return {
        id: row?.id ?? "",
        propertyId: row?.property_id ?? input.propertyId,
        name: row?.serial_number ?? input.name,
      };
    },

    async createRoom(input: {
      propertyId: string;
      roomNumber: string;
    }): Promise<RoomStatusRecord> {
      const res = await sql.query<{
        id: string;
        property_id: string;
        room_number: string;
        status: "vacant" | "occupied";
      }>(
        `INSERT INTO rooms (property_id, room_number, status)
         VALUES ($1, $2, 'vacant')
         RETURNING id, property_id, room_number, status`,
        [input.propertyId, input.roomNumber]
      );
      const row = res.rows[0];
      return {
        id: row?.id ?? "",
        propertyId: row?.property_id ?? input.propertyId,
        roomNumber: row?.room_number ?? input.roomNumber,
        status: row?.status ?? "vacant",
      };
    },

    async createReceiver(input: {
      gatewayId: string;
      roomId: string;
      deviceId: string;
    }): Promise<ReceiverRecord> {
      const roomRes = await sql.query<{ id: string; property_id: string }>(
        "SELECT id, property_id FROM rooms WHERE id = $1 LIMIT 1",
        [input.roomId]
      );
      const gwRes = await sql.query<{ id: string; property_id: string }>(
        "SELECT id, property_id FROM gateways WHERE id = $1 LIMIT 1",
        [input.gatewayId]
      );
      const room = roomRes.rows[0];
      const gw = gwRes.rows[0];
      if (!gw) throw new Error(`Unknown gateway ${input.gatewayId}`);
      if (!room) throw new Error(`Unknown room ${input.roomId}`);
      if (gw.property_id !== room.property_id) {
        throw new Error(
          `Cross-property mismatch: gateway ${gw.id} and room ${room.id} belong to different properties`
        );
      }
      const res = await sql.query<{
        id: string;
        property_id: string;
        room_id: string;
        device_id: string;
      }>(
        `INSERT INTO receivers (property_id, room_id, device_id, lan_ip)
         VALUES ($1, $2, $3, '0.0.0.0')
         RETURNING id, property_id, room_id, device_id`,
        [gw.property_id, input.roomId, input.deviceId]
      );
      const row = res.rows[0];
      return {
        id: row?.id ?? "",
        propertyId: row?.property_id ?? gw.property_id,
        gatewayId: input.gatewayId,
        roomId: row?.room_id ?? input.roomId,
        deviceId: row?.device_id ?? input.deviceId,
      };
    },

    async verifyGatewayToken(propertyId: string, token: string): Promise<boolean> {
      if (!propertyId || !token) return false;
      const tokenHash = hashGatewayToken(token);
      const res = await sql.query<{ ok: number }>(
        `SELECT 1 AS ok
         FROM gateway_tokens
         WHERE property_id = $1
           AND token_hash = $2
           AND revoked_at IS NULL
           AND (expires_at IS NULL OR expires_at > now())
         LIMIT 1`,
        [propertyId, tokenHash]
      );
      return res.rows.length > 0;
    },

    async getRoom(propertyId: string, roomNumber: string): Promise<RoomStatusRecord | null> {
      const res = await sql.query<{
        id: string;
        property_id: string;
        room_number: string;
        status: "vacant" | "occupied";
        guest_name?: string | null;
        segment?: string | null;
        checkout_at?: string | null;
        pms_resv_id?: string | null;
      }>(
        `SELECT id, property_id, room_number, status, guest_name, segment, checkout_at, pms_resv_id
         FROM rooms
         WHERE property_id = $1 AND room_number = $2
         LIMIT 1`,
        [propertyId, roomNumber]
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        propertyId: row.property_id,
        roomNumber: row.room_number,
        status: row.status,
        guestName: row.guest_name ?? undefined,
        segment: row.segment ?? undefined,
        checkoutAt: row.checkout_at ?? undefined,
        pmsResvId: row.pms_resv_id ?? undefined,
      };
    },

    async setRoomStatus(
      propertyId: string,
      roomNumber: string,
      status: "vacant" | "occupied"
    ): Promise<boolean> {
      const res = await sql.query<{ room_number: string }>(
        `UPDATE rooms
         SET status = $3,
             guest_name = CASE WHEN $3 = 'vacant' THEN NULL ELSE guest_name END,
             checkout_at = CASE WHEN $3 = 'vacant' THEN NULL ELSE checkout_at END,
             pms_resv_id = CASE WHEN $3 = 'vacant' THEN NULL ELSE pms_resv_id END
         WHERE property_id = $1 AND room_number = $2
         RETURNING room_number`,
        [propertyId, roomNumber, status]
      );
      if (res.rows.length === 0) return false;
      if (status === "vacant") {
        await sql.query(
          `INSERT INTO cloud_sync_events (property_id, event_type, payload)
           VALUES ($1, 'force_checkout', $2::jsonb)`,
          [propertyId, JSON.stringify({ room_number: roomNumber })]
        );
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
      const res = await sql.query<{
        id: string;
        property_id: string;
        room_number: string;
        status: "vacant" | "occupied";
        guest_name?: string | null;
        segment?: string | null;
        checkout_at?: string | null;
        pms_resv_id?: string | null;
      }>(
        `UPDATE rooms
         SET status = 'occupied',
             guest_name = $3,
             segment = COALESCE($4, segment),
             checkout_at = $5,
             pms_resv_id = $6
         WHERE property_id = $1 AND room_number = $2
         RETURNING id, property_id, room_number, status, guest_name, segment, checkout_at, pms_resv_id`,
        [
          input.propertyId,
          input.roomNumber,
          input.guestName,
          input.segment ?? null,
          input.checkoutAt ?? null,
          input.pmsResvId ?? null,
        ]
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        propertyId: row.property_id,
        roomNumber: row.room_number,
        status: row.status,
        guestName: row.guest_name ?? undefined,
        segment: row.segment ?? undefined,
        checkoutAt: row.checkout_at ?? undefined,
        pmsResvId: row.pms_resv_id ?? undefined,
      };
    },

    async extendRoomStay(input: {
      propertyId: string;
      roomNumber: string;
      checkoutAt: string;
      pmsResvId?: string;
    }): Promise<{ ok: boolean; ignored?: boolean }> {
      const room = await this.getRoom(input.propertyId, input.roomNumber);
      if (!room || room.status !== "occupied") {
        return { ok: false };
      }
      if (input.pmsResvId && room.pmsResvId && room.pmsResvId !== input.pmsResvId) {
        return { ok: true, ignored: true };
      }
      await sql.query(
        `UPDATE rooms SET checkout_at = $3 WHERE property_id = $1 AND room_number = $2`,
        [input.propertyId, input.roomNumber, input.checkoutAt]
      );
      return { ok: true };
    },

    async checkOutRoom(input: {
      propertyId: string;
      roomNumber: string;
      pmsResvId?: string;
    }): Promise<{ ok: boolean; ignored?: boolean }> {
      const room = await this.getRoom(input.propertyId, input.roomNumber);
      if (!room) return { ok: false };
      if (input.pmsResvId && (room.status !== "occupied" || room.pmsResvId !== input.pmsResvId)) {
        return { ok: true, ignored: true };
      }
      const ok = await this.setRoomStatus(input.propertyId, input.roomNumber, "vacant");
      return { ok };
    },

    async roomMove(input: {
      propertyId: string;
      fromRoomNumber: string;
      toRoomNumber: string;
      pmsResvId?: string;
    }): Promise<{ ok: boolean; error?: string }> {
      const fromRoom = await this.getRoom(input.propertyId, input.fromRoomNumber);
      const toRoom = await this.getRoom(input.propertyId, input.toRoomNumber);
      if (!fromRoom || !toRoom) {
        return { ok: false, error: "Room not found" };
      }
      if (fromRoom.status !== "occupied") {
        return { ok: false, error: `Source room ${input.fromRoomNumber} is not occupied` };
      }
      const sameResv =
        !input.pmsResvId || !fromRoom.pmsResvId || fromRoom.pmsResvId === input.pmsResvId;
      if (sameResv && input.fromRoomNumber !== input.toRoomNumber) {
        await this.setRoomStatus(input.propertyId, input.fromRoomNumber, "vacant");
      }
      await this.checkInRoom({
        propertyId: input.propertyId,
        roomNumber: input.toRoomNumber,
        guestName: fromRoom.guestName ?? "Guest",
        segment: fromRoom.segment,
        checkoutAt: fromRoom.checkoutAt,
        pmsResvId: input.pmsResvId ?? fromRoom.pmsResvId,
      });
      return { ok: true };
    },

    async recordAuditLog(entry: AuditLogEntry & { propertyId: string }): Promise<void> {
      await sql.query(
        `INSERT INTO fo_audit_logs (property_id, actor_id, room_id, action, created_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [entry.propertyId, entry.actor_id, entry.room_id, entry.action, entry.timestamp]
      );
    },

    async getDelta(propertyId: string, sinceSeq: number): Promise<CloudSyncDelta> {
      const res = await sql.query<{
        seq: number;
        event_type: string;
        payload: { room_number?: string; ad_id?: string; message_id?: string };
      }>(
        `SELECT seq, event_type, payload
         FROM cloud_sync_events
         WHERE property_id = $1 AND seq > $2
         ORDER BY seq ASC`,
        [propertyId, sinceSeq]
      );
      let maxSeq = sinceSeq;
      const forceCheckout = new Set<string>();
      const ads = new Set<string>();
      const messages = new Set<string>();

      for (const row of res.rows) {
        const seqNum = Number(row.seq);
        if (seqNum > maxSeq) maxSeq = seqNum;
        if (row.event_type === "force_checkout" && row.payload?.room_number) {
          forceCheckout.add(row.payload.room_number);
        } else if (row.event_type === "ad_campaign" && row.payload?.ad_id) {
          ads.add(row.payload.ad_id);
        } else if (row.event_type === "guest_message" && row.payload?.message_id) {
          messages.add(row.payload.message_id);
        }
      }

      return {
        seq: maxSeq,
        ads: [...ads],
        messages: [...messages],
        force_checkout_rooms: [...forceCheckout],
        receivers: [],
      };
    },

    async createAdCampaign(record: StoredAdCampaign): Promise<StoredAdCampaign> {
      await sql.query(
        `INSERT INTO ad_campaigns (id, property_id, title, media_type, media_url, cta_url, target_segments, is_active, starts_at, ends_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (id)
         DO UPDATE SET title = EXCLUDED.title, media_url = EXCLUDED.media_url, cta_url = EXCLUDED.cta_url, is_active = EXCLUDED.is_active
         WHERE ad_campaigns.property_id = EXCLUDED.property_id`,
        [
          record.id,
          record.propertyId,
          record.title,
          record.mimeType,
          record.mediaUrl,
          record.ctaUrl ?? null,
          record.targetSegments,
          record.active,
          record.startsAt,
          record.endsAt,
        ]
      );
      await sql.query(
        `INSERT INTO cloud_sync_events (property_id, event_type, payload)
         VALUES ($1, 'ad_campaign', $2::jsonb)`,
        [record.propertyId, JSON.stringify({ ad_id: record.id })]
      );
      return { ...record, targetSegments: [...record.targetSegments] };
    },

    async listAdCampaigns(propertyId: string): Promise<StoredAdCampaign[]> {
      const res = await sql.query<{
        id: string;
        property_id: string;
        title: string;
        media_type: string;
        media_url: string;
        cta_url: string | null;
        target_segments: string[];
        is_active: boolean;
        starts_at: string;
        ends_at: string;
      }>(
        `SELECT id, property_id, title, media_type, media_url, cta_url, target_segments, is_active, starts_at, ends_at
         FROM ad_campaigns
         WHERE property_id = $1`,
        [propertyId]
      );
      return res.rows.map((r) => ({
        id: r.id,
        propertyId: r.property_id,
        title: r.title,
        mimeType: r.media_type,
        mediaUrl: r.media_url,
        ctaUrl: r.cta_url ?? undefined,
        targetSegments: (r.target_segments ?? []) as StoredAdCampaign["targetSegments"],
        active: r.is_active,
        startsAt: String(r.starts_at),
        endsAt: String(r.ends_at),
      }));
    },

    async getRegisteredAd(propertyId: string, adId: string): Promise<StoredAdCampaign | null> {
      const res = await sql.query<{
        id: string;
        property_id: string;
        title: string;
        media_type: string;
        media_url: string;
        cta_url: string | null;
        target_segments: string[];
        is_active: boolean;
        starts_at: string;
        ends_at: string;
      }>(
        `SELECT id, property_id, title, media_type, media_url, cta_url, target_segments, is_active, starts_at, ends_at
         FROM ad_campaigns
         WHERE property_id = $1 AND id = $2
         LIMIT 1`,
        [propertyId, adId]
      );
      const r = res.rows[0];
      if (!r) return null;
      return {
        id: r.id,
        propertyId: r.property_id,
        title: r.title,
        mimeType: r.media_type,
        mediaUrl: r.media_url,
        ctaUrl: r.cta_url ?? undefined,
        targetSegments: (r.target_segments ?? []) as StoredAdCampaign["targetSegments"],
        active: r.is_active,
        startsAt: String(r.starts_at),
        endsAt: String(r.ends_at),
      };
    },

    async createGuestMessage(record: StoredGuestMessage): Promise<StoredGuestMessage> {
      let roomUuid: string | null = null;
      if (record.roomNumber !== null) {
        const room = await this.getRoom(record.propertyId, record.roomNumber);
        if (!room) {
          throw new Error("Forbidden: room does not belong to target property");
        }
        roomUuid = room.id;
      }
      await sql.query(
        `INSERT INTO guest_messages (id, property_id, room_id, title, body, priority, show_as_overlay)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          record.id,
          record.propertyId,
          roomUuid,
          record.title,
          record.body,
          record.priority,
          record.showAsOverlay,
        ]
      );
      await sql.query(
        `INSERT INTO cloud_sync_events (property_id, event_type, payload)
         VALUES ($1, 'guest_message', $2::jsonb)`,
        [record.propertyId, JSON.stringify({ message_id: record.id })]
      );
      return { ...record };
    },

    async listGuestMessages(propertyId: string): Promise<StoredGuestMessage[]> {
      const res = await sql.query<{
        id: string;
        property_id: string;
        room_number: string | null;
        title: string;
        body: string;
        priority: StoredGuestMessage["priority"];
        show_as_overlay: boolean;
      }>(
        `SELECT gm.id, gm.property_id, r.room_number, gm.title, gm.body, gm.priority, gm.show_as_overlay
         FROM guest_messages gm
         LEFT JOIN rooms r ON r.id = gm.room_id
         WHERE gm.property_id = $1`,
        [propertyId]
      );
      return res.rows.map((r) => ({
        id: r.id,
        propertyId: r.property_id,
        roomNumber: r.room_number ?? null,
        title: r.title,
        body: r.body,
        priority: r.priority,
        showAsOverlay: r.show_as_overlay,
        isBroadcast: r.room_number === null,
      }));
    },

    async upsertPropertyBranding(
      propertyId: string,
      branding: WelcomeBranding
    ): Promise<WelcomeBranding> {
      await sql.query(
        `UPDATE properties SET branding_config = $2::jsonb WHERE id = $1`,
        [propertyId, JSON.stringify(branding)]
      );
      return { ...branding };
    },

    async getPropertyBranding(propertyId: string): Promise<WelcomeBranding | null> {
      const res = await sql.query<{ branding_config: WelcomeBranding | null }>(
        `SELECT branding_config FROM properties WHERE id = $1 LIMIT 1`,
        [propertyId]
      );
      const cfg = res.rows[0]?.branding_config;
      if (!cfg || !cfg.hotelName) return null;
      return cfg;
    },

    async recordTelemetry(event: AnonymousTelemetryEvent): Promise<void> {
      await sql.query(
        `INSERT INTO analytics_events (property_id, protocol, session_duration, ad_id, occurred_at)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          event.property_id,
          event.protocol,
          event.session_duration,
          event.ad_id ?? null,
          event.timestamp,
        ]
      );
    },

    async getDailyAnalytics(propertyId: string, date: string): Promise<DailyAnalyticsReport> {
      const res = await sql.query<{
        protocol: string;
        ad_id: string | null;
        occurred_at: string;
      }>(
        `SELECT protocol, ad_id, occurred_at
         FROM analytics_events
         WHERE property_id = $1 AND occurred_at::date = $2::date`,
        [propertyId, date]
      );
      const protocol_counts: Record<string, number> = {};
      const hourCounts = new Map<number, number>();
      let ad_impressions = 0;

      for (const row of res.rows) {
        protocol_counts[row.protocol] = (protocol_counts[row.protocol] ?? 0) + 1;
        if (row.ad_id) ad_impressions++;
        const hour = new Date(row.occurred_at).getUTCHours();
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
        total_sessions: res.rows.length,
        protocol_counts,
        ad_impressions,
        peak_hour_utc,
      };
    },

    async incrementQrClick(propertyId: string, adId: string): Promise<void> {
      await sql.query(
        `INSERT INTO qr_clicks (property_id, ad_id) VALUES ($1, $2)`,
        [propertyId, adId]
      );
    },

    async upsertPartnerInvoice(invoice: PartnerInvoice): Promise<PartnerInvoice> {
      const res = await sql.query<{
        invoice_id: string;
        partner_id: string;
        period: string;
        gross_total_minor: number;
        discount_total_minor: number;
        net_total_minor: number;
      }>(
        `INSERT INTO partner_invoices (invoice_id, partner_id, period, gross_total_minor, discount_total_minor, net_total_minor)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (partner_id, period) DO NOTHING
         RETURNING invoice_id, partner_id, period, gross_total_minor, discount_total_minor, net_total_minor`,
        [
          invoice.invoiceId,
          invoice.partnerId,
          invoice.period,
          invoice.grossTotalMinor,
          invoice.discountTotalMinor,
          invoice.netTotalMinor,
        ]
      );
      if (res.rows[0]) {
        const r = res.rows[0];
        return {
          invoiceId: r.invoice_id,
          partnerId: r.partner_id,
          period: r.period,
          grossTotalMinor: Number(r.gross_total_minor),
          discountTotalMinor: Number(r.discount_total_minor),
          netTotalMinor: Number(r.net_total_minor),
        };
      }
      const existing = await this.getPartnerInvoice(invoice.partnerId, invoice.period);
      return existing ?? invoice;
    },

    async getPartnerInvoice(
      partnerId: string,
      period: string
    ): Promise<PartnerInvoice | null> {
      const res = await sql.query<{
        invoice_id: string;
        partner_id: string;
        period: string;
        gross_total_minor: number;
        discount_total_minor: number;
        net_total_minor: number;
      }>(
        `SELECT invoice_id, partner_id, period, gross_total_minor, discount_total_minor, net_total_minor
         FROM partner_invoices
         WHERE partner_id = $1 AND period = $2
         LIMIT 1`,
        [partnerId, period]
      );
      const r = res.rows[0];
      if (!r) return null;
      return {
        invoiceId: r.invoice_id,
        partnerId: r.partner_id,
        period: r.period,
        grossTotalMinor: Number(r.gross_total_minor),
        discountTotalMinor: Number(r.discount_total_minor),
        netTotalMinor: Number(r.net_total_minor),
      };
    },

    async listPartnerInvoices(partnerId: string): Promise<PartnerInvoice[]> {
      const res = await sql.query<{
        invoice_id: string;
        partner_id: string;
        period: string;
        gross_total_minor: number;
        discount_total_minor: number;
        net_total_minor: number;
      }>(
        `SELECT invoice_id, partner_id, period, gross_total_minor, discount_total_minor, net_total_minor
         FROM partner_invoices
         WHERE partner_id = $1`,
        [partnerId]
      );
      return res.rows.map((r) => ({
        invoiceId: r.invoice_id,
        partnerId: r.partner_id,
        period: r.period,
        grossTotalMinor: Number(r.gross_total_minor),
        discountTotalMinor: Number(r.discount_total_minor),
        netTotalMinor: Number(r.net_total_minor),
      }));
    },

    async upsertSignageSchedule(record: SignageScheduleRecord): Promise<void> {
      await sql.query(
        `INSERT INTO signage_schedules (property_id, zone, playlist_id, start_hour, end_hour)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (property_id, zone, start_hour, end_hour)
         DO UPDATE SET playlist_id = EXCLUDED.playlist_id`,
        [record.propertyId, record.zone, record.playlistId, record.startHour, record.endHour]
      );
    },

    async listSignageSchedules(propertyId: string): Promise<SignageScheduleRecord[]> {
      const res = await sql.query<{
        property_id: string;
        zone: string;
        playlist_id: string;
        start_hour: number;
        end_hour: number;
      }>(
        `SELECT property_id, zone, playlist_id, start_hour, end_hour
         FROM signage_schedules
         WHERE property_id = $1`,
        [propertyId]
      );
      return res.rows.map((r) => ({
        propertyId: r.property_id,
        zone: r.zone,
        playlistId: r.playlist_id,
        startHour: Number(r.start_hour),
        endHour: Number(r.end_hour),
      }));
    },

    async upsertMeetingSession(record: MeetingSessionRecord): Promise<void> {
      await sql.query(
        `INSERT INTO meeting_sessions (property_id, meeting_room_id, session_code, backdrop_title, expires_at)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (property_id, meeting_room_id)
         DO UPDATE SET session_code = EXCLUDED.session_code, backdrop_title = EXCLUDED.backdrop_title, expires_at = EXCLUDED.expires_at`,
        [
          record.propertyId,
          record.meetingRoomId,
          record.sessionCode,
          record.backdropTitle,
          record.expiresAt,
        ]
      );
    },

    async listMeetingSessions(propertyId: string): Promise<MeetingSessionRecord[]> {
      const res = await sql.query<{
        property_id: string;
        meeting_room_id: string;
        session_code: string;
        backdrop_title: string;
        expires_at: string;
      }>(
        `SELECT property_id, meeting_room_id, session_code, backdrop_title, expires_at
         FROM meeting_sessions
         WHERE property_id = $1`,
        [propertyId]
      );
      return res.rows.map((r) => ({
        propertyId: r.property_id,
        meetingRoomId: r.meeting_room_id,
        sessionCode: r.session_code,
        backdropTitle: r.backdrop_title,
        expiresAt: String(r.expires_at),
      }));
    },

    async upsertRoomCatalogItem(item: RoomCatalogItemRecord): Promise<void> {
      await sql.query(
        `INSERT INTO room_service_catalog (property_id, item_id, name, price_minor, active)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (property_id, item_id)
         DO UPDATE SET name = EXCLUDED.name, price_minor = EXCLUDED.price_minor, active = EXCLUDED.active`,
        [item.propertyId, item.itemId, item.name, item.priceMinor, item.active]
      );
    },

    async getRoomCatalogItem(
      propertyId: string,
      itemId: string
    ): Promise<RoomCatalogItemRecord | null> {
      const res = await sql.query<{
        property_id: string;
        item_id: string;
        name: string;
        price_minor: number;
        active: boolean;
      }>(
        `SELECT property_id, item_id, name, price_minor, active
         FROM room_service_catalog
         WHERE property_id = $1 AND item_id = $2
         LIMIT 1`,
        [propertyId, itemId]
      );
      const r = res.rows[0];
      if (!r) return null;
      return {
        propertyId: r.property_id,
        itemId: r.item_id,
        name: r.name,
        priceMinor: Number(r.price_minor),
        active: Boolean(r.active),
      };
    },

    async upsertRoomOrder(record: RoomOrderRecord): Promise<void> {
      await sql.query(
        `INSERT INTO room_orders (id, property_id, room_number, total_minor, status)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id)
         DO UPDATE SET status = EXCLUDED.status, total_minor = EXCLUDED.total_minor
         WHERE room_orders.property_id = EXCLUDED.property_id`,
        [record.orderId, record.propertyId, record.roomNumber, record.totalMinor, record.status]
      );
    },

    async listRoomOrders(propertyId: string): Promise<RoomOrderRecord[]> {
      const res = await sql.query<{
        id: string;
        property_id: string;
        room_number: string;
        total_minor: number;
        status: RoomOrderRecord["status"];
      }>(
        `SELECT id, property_id, room_number, total_minor, status
         FROM room_orders
         WHERE property_id = $1`,
        [propertyId]
      );
      return res.rows.map((r) => ({
        orderId: r.id,
        propertyId: r.property_id,
        roomNumber: r.room_number,
        totalMinor: Number(r.total_minor),
        status: r.status,
      }));
    },

    async upsertIptvChannel(record: IptvChannelRecord): Promise<void> {
      await sql.query(
        `INSERT INTO iptv_channels (property_id, channel_id, name, stream_url, allowed_packages)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (property_id, channel_id)
         DO UPDATE SET name = EXCLUDED.name, stream_url = EXCLUDED.stream_url, allowed_packages = EXCLUDED.allowed_packages`,
        [
          record.propertyId,
          record.channelId,
          record.name,
          record.streamUrl,
          record.allowedPackages ?? ["basic"],
        ]
      );
    },

    async listIptvChannels(propertyId: string): Promise<IptvChannelRecord[]> {
      const res = await sql.query<{
        property_id: string;
        channel_id: string;
        name: string;
        stream_url: string;
        allowed_packages: string[];
      }>(
        `SELECT property_id, channel_id, name, stream_url, allowed_packages
         FROM iptv_channels
         WHERE property_id = $1`,
        [propertyId]
      );
      return res.rows.map((r) => ({
        propertyId: r.property_id,
        channelId: r.channel_id,
        name: r.name,
        streamUrl: r.stream_url,
        allowedPackages: r.allowed_packages ?? ["basic"],
      }));
    },
  };
}
