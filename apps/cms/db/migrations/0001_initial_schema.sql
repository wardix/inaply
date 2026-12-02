-- Inaply Multi-Tenant Cloud CMS Schema (PostgreSQL 15+)
-- Hierarchy: Partners (ISP/SI) -> Properties (Hotels) -> Gateways -> Rooms -> Receivers

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE partners (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL,
    slug            TEXT NOT NULL UNIQUE,
    support_email   TEXT NOT NULL,
    support_phone   TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE properties (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    partner_id          UUID REFERENCES partners(id) ON DELETE SET NULL,
    name                TEXT NOT NULL,
    code                TEXT NOT NULL UNIQUE,
    timezone            TEXT NOT NULL DEFAULT 'Asia/Jakarta',
    wifi_ssid           TEXT NOT NULL,
    default_checkout_hr SMALLINT NOT NULL DEFAULT 12,
    pms_provider        TEXT NOT NULL DEFAULT 'none', -- none | vhp | cloudbeds | opera_ohip | custom_webhook
    pms_config_enc      JSONB NOT NULL DEFAULT '{}'::jsonb,
    branding_config     JSONB NOT NULL DEFAULT '{}'::jsonb, -- logo_url, primary_color, welcome_title
    status              TEXT NOT NULL DEFAULT 'active',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE gateways (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id         UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    serial_number       TEXT NOT NULL UNIQUE,
    agent_version       TEXT NOT NULL,
    lan_ip              INET,
    pairing_mode        TEXT NOT NULL DEFAULT 'hybrid', -- hybrid | portal_only | qr_pin_only
    last_heartbeat_at   TIMESTAMPTZ,
    edge_status         TEXT NOT NULL DEFAULT 'offline',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE rooms (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id     UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    room_number     TEXT NOT NULL,
    floor           TEXT,
    segment         TEXT NOT NULL DEFAULT 'leisure', -- leisure | corporate | vip
    status          TEXT NOT NULL DEFAULT 'vacant' CHECK (status IN ('vacant', 'occupied')),
    guest_name      TEXT,
    checkout_at     TIMESTAMPTZ,
    pms_resv_id     TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (property_id, room_number)
);

CREATE TABLE gateway_tokens (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id     UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    token_hash      TEXT NOT NULL UNIQUE,
    expires_at      TIMESTAMPTZ,
    revoked_at      TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_gateway_tokens_property ON gateway_tokens(property_id);

CREATE TABLE cloud_sync_events (
    seq             BIGSERIAL PRIMARY KEY,
    property_id     UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    event_type      TEXT NOT NULL, -- force_checkout | ad_campaign | guest_message
    payload         JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_cloud_sync_events_property_seq ON cloud_sync_events(property_id, seq);

CREATE TABLE receivers (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id         UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    room_id             UUID REFERENCES rooms(id) ON DELETE CASCADE,
    mode                TEXT NOT NULL DEFAULT 'room_tv',
    zone                TEXT,
    orientation         TEXT NOT NULL DEFAULT 'landscape',
    device_id           TEXT NOT NULL UNIQUE,
    label               TEXT NOT NULL DEFAULT 'Main TV',
    lan_ip              INET NOT NULL,
    mac_address         MACADDR,
    hardware_model      TEXT NOT NULL DEFAULT 'certified-google-tv',
    app_version         TEXT,
    device_owner_active BOOLEAN NOT NULL DEFAULT false,
    hdmi_cec_enabled    BOOLEAN NOT NULL DEFAULT true,
    last_seen_at        TIMESTAMPTZ,
    status              TEXT NOT NULL DEFAULT 'offline',
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE guest_stays (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id     UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    room_id         UUID NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    guest_name      TEXT NOT NULL,
    segment         TEXT NOT NULL DEFAULT 'leisure',
    pms_resv_id     TEXT,
    checked_in_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    expected_out_at TIMESTAMPTZ NOT NULL,
    checked_out_at  TIMESTAMPTZ,
    status          TEXT NOT NULL DEFAULT 'checked_in' -- checked_in | checked_out
);

CREATE TABLE ad_campaigns (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id     UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    title           TEXT NOT NULL,
    media_type      TEXT NOT NULL DEFAULT 'image', -- image | video
    media_url       TEXT NOT NULL,
    media_sha256    TEXT,
    cta_url         TEXT,
    target_segments TEXT[] NOT NULL DEFAULT ARRAY['leisure', 'corporate', 'vip'],
    duration_sec    SMALLINT NOT NULL DEFAULT 15,
    is_active       BOOLEAN NOT NULL DEFAULT true,
    starts_at       TIMESTAMPTZ,
    ends_at         TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE guest_messages (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id     UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    room_id         UUID REFERENCES rooms(id) ON DELETE CASCADE, -- NULL means broadcast to property
    title           TEXT NOT NULL,
    body            TEXT NOT NULL,
    priority        TEXT NOT NULL DEFAULT 'normal', -- normal | urgent | emergency
    show_as_overlay BOOLEAN NOT NULL DEFAULT true,
    expires_at      TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE billing_subscriptions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id     UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    plan_code       TEXT NOT NULL DEFAULT 'managed_opex_room',
    active_rooms    INT NOT NULL,
    price_per_room  NUMERIC(12,2) NOT NULL,
    currency        TEXT NOT NULL DEFAULT 'IDR',
    billing_cycle   TEXT NOT NULL DEFAULT 'monthly', -- monthly | annual
    next_invoice_at DATE NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_rooms_property ON rooms(property_id);
CREATE INDEX idx_receivers_room ON receivers(room_id);
CREATE INDEX idx_stays_active ON guest_stays(property_id, room_id) WHERE status = 'checked_in';
CREATE INDEX idx_ads_property_active ON ad_campaigns(property_id) WHERE is_active = true;

-- ============================================================
-- Phase 4: Ecosystem (Signage, Meeting Rooms, F&B, IPTV)
-- ============================================================

CREATE TABLE signage_schedules (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    zone        TEXT NOT NULL,
    playlist_id TEXT NOT NULL,
    start_hour  INT NOT NULL CHECK (start_hour >= 0 AND start_hour < 24),
    end_hour    INT NOT NULL CHECK (end_hour > 0 AND end_hour <= 24),
    CHECK (end_hour > start_hour),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (property_id, zone, start_hour, end_hour)
);
CREATE INDEX idx_signage_schedules_property ON signage_schedules(property_id, zone);

CREATE TABLE meeting_sessions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id     UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    meeting_room_id TEXT NOT NULL,
    session_code    TEXT NOT NULL,
    backdrop_title  TEXT NOT NULL DEFAULT '',
    expires_at      TIMESTAMPTZ NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(property_id, meeting_room_id)
);
CREATE INDEX idx_meeting_sessions_property ON meeting_sessions(property_id);

CREATE TABLE room_service_catalog (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    item_id     TEXT NOT NULL,
    name        TEXT NOT NULL,
    price_minor BIGINT NOT NULL CHECK (price_minor >= 0),
    active      BOOLEAN NOT NULL DEFAULT true,
    UNIQUE(property_id, item_id)
);
CREATE INDEX idx_room_service_catalog_property ON room_service_catalog(property_id);

CREATE TABLE room_orders (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    room_number TEXT NOT NULL,
    total_minor BIGINT NOT NULL CHECK (total_minor >= 0),
    status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'preparing', 'delivered', 'cancelled')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_room_orders_property_room ON room_orders(property_id, room_number);

CREATE TABLE iptv_channels (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id      UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    channel_id       TEXT NOT NULL,
    name             TEXT NOT NULL,
    stream_url       TEXT NOT NULL,
    allowed_packages TEXT[] NOT NULL DEFAULT ARRAY['basic'],
    UNIQUE(property_id, channel_id)
);
CREATE INDEX idx_iptv_channels_property ON iptv_channels(property_id);

-- ============================================================
-- Phase 5: Audit Logs, Analytics Telemetry, QR Clicks & Invoices
-- ============================================================

CREATE TABLE fo_audit_logs (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    actor_id    TEXT NOT NULL,
    room_id     TEXT NOT NULL,
    action      TEXT NOT NULL CHECK (action IN ('check_in', 'room_move', 'extend_stay', 'check_out')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_fo_audit_logs_property ON fo_audit_logs(property_id, created_at DESC);

CREATE TABLE analytics_events (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id      UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    protocol         TEXT NOT NULL,
    session_duration INT NOT NULL CHECK (session_duration >= 0),
    ad_id            TEXT,
    occurred_at      TIMESTAMPTZ NOT NULL
);
CREATE INDEX idx_analytics_events_property_date ON analytics_events(property_id, occurred_at);

CREATE TABLE qr_clicks (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    property_id UUID NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
    ad_id       TEXT NOT NULL,
    clicked_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_qr_clicks_property_ad ON qr_clicks(property_id, ad_id);

CREATE TABLE partner_invoices (
    invoice_id           TEXT PRIMARY KEY,
    partner_id           UUID NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
    period               TEXT NOT NULL,
    gross_total_minor    BIGINT NOT NULL CHECK (gross_total_minor >= 0),
    discount_total_minor BIGINT NOT NULL CHECK (discount_total_minor >= 0),
    net_total_minor      BIGINT NOT NULL CHECK (net_total_minor >= 0),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (partner_id, period)
);
CREATE INDEX idx_partner_invoices_partner ON partner_invoices(partner_id);
