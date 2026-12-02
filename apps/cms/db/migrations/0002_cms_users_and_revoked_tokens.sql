-- Phase 6: CMS staff user credentials & revoked session token tracking

CREATE TABLE IF NOT EXISTS cms_users (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    email           TEXT NOT NULL UNIQUE,
    password_hash   TEXT NOT NULL,
    role            TEXT NOT NULL CHECK (role IN ('super_admin', 'partner_admin', 'hotel_gm', 'hotel_marketing', 'hotel_fo', 'noc_support')),
    property_id     UUID REFERENCES properties(id) ON DELETE CASCADE,
    partner_id      UUID REFERENCES partners(id) ON DELETE CASCADE,
    active          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_cms_users_property ON cms_users(property_id);
CREATE INDEX IF NOT EXISTS idx_cms_users_partner ON cms_users(partner_id);

CREATE TABLE IF NOT EXISTS revoked_tokens (
    jti             TEXT PRIMARY KEY,
    expires_at      TIMESTAMPTZ NOT NULL,
    revoked_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires ON revoked_tokens(expires_at);
