import type {
  IptvChannelRecord,
  MeetingSessionRecord,
  RoomOrderRecord,
  SignageScheduleRecord,
} from "./cms-repository";
import type { PropertyRecord } from "./rbac";

export interface SqlExecutor {
  query<T = Record<string, unknown>>(
    text: string,
    values?: unknown[]
  ): Promise<{ rows: T[] }>;
}

export function createPgCmsRepository(sql: SqlExecutor) {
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

    async upsertSignageSchedule(record: SignageScheduleRecord): Promise<void> {
      await sql.query(
        `INSERT INTO signage_schedules (property_id, zone, playlist_id, start_hour, end_hour)
         VALUES ($1, $2, $3, $4, $5)`,
        [record.propertyId, record.zone, record.playlistId, record.startHour, record.endHour]
      );
    },

    async upsertMeetingSession(record: MeetingSessionRecord): Promise<void> {
      await sql.query(
        `INSERT INTO meeting_sessions (property_id, meeting_room_id, session_code, backdrop_title, expires_at)
         VALUES ($1, $2, $3, $4, now() + interval '4 hours')
         ON CONFLICT (property_id, meeting_room_id)
         DO UPDATE SET session_code = EXCLUDED.session_code, backdrop_title = EXCLUDED.backdrop_title`,
        [record.propertyId, record.meetingRoomId, record.sessionCode, record.backdropTitle]
      );
    },

    async upsertRoomOrder(record: RoomOrderRecord): Promise<void> {
      await sql.query(
        `INSERT INTO room_orders (id, property_id, room_number, total_minor, status)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id)
         DO UPDATE SET status = EXCLUDED.status, total_minor = EXCLUDED.total_minor`,
        [record.orderId, record.propertyId, record.roomNumber, record.totalMinor, record.status]
      );
    },

    async upsertIptvChannel(record: IptvChannelRecord): Promise<void> {
      await sql.query(
        `INSERT INTO iptv_channels (property_id, channel_id, name, stream_url)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (property_id, channel_id)
         DO UPDATE SET name = EXCLUDED.name, stream_url = EXCLUDED.stream_url`,
        [record.propertyId, record.channelId, record.name, record.streamUrl]
      );
    },
  };
}
