import { createHmac, timingSafeEqual } from "crypto";
import type { UserRole } from "./rbac";

export interface ApiSession {
  userId: string;
  role: UserRole;
  propertyId: string;
  partnerId?: string;
}

const VALID_ROLES = new Set<UserRole>([
  "super_admin",
  "partner_admin",
  "hotel_gm",
  "hotel_marketing",
  "hotel_fo",
  "noc_support",
]);

export function isValidUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && VALID_ROLES.has(value as UserRole);
}

function toBase64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(input: string): Buffer {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + "=".repeat(padLen), "base64");
}

function signPayload(payloadB64: string, secret: string): string {
  return toBase64Url(createHmac("sha256", secret).update(payloadB64).digest());
}

export function signSessionToken(
  session: ApiSession,
  secret: string,
  ttlSeconds = 3600,
  nowMs = Date.now()
): string {
  if (!secret) {
    throw new Error("CMS_SESSION_SECRET must not be empty");
  }
  const payload = {
    userId: session.userId,
    role: session.role,
    propertyId: session.propertyId,
    partnerId: session.partnerId,
    exp: Math.floor(nowMs / 1000) + ttlSeconds,
  };
  const payloadB64 = toBase64Url(JSON.stringify(payload));
  const sigB64 = signPayload(payloadB64, secret);
  return `${payloadB64}.${sigB64}`;
}

export function verifySessionToken(
  token: string,
  secret: string,
  nowMs = Date.now()
): ApiSession | null {
  if (!secret || !token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  const expectedSigB64 = signPayload(payloadB64, secret);
  const actualBuf = Buffer.from(sigB64);
  const expectedBuf = Buffer.from(expectedSigB64);
  if (actualBuf.length !== expectedBuf.length || !timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(fromBase64Url(payloadB64).toString("utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }

  const exp = parsed.exp;
  if (typeof exp !== "number" || !Number.isFinite(exp) || Math.floor(nowMs / 1000) > exp) {
    return null;
  }

  const userId = parsed.userId;
  const role = parsed.role;
  const propertyId = parsed.propertyId;
  const partnerId = parsed.partnerId;

  if (typeof userId !== "string" || userId.trim() === "") return null;
  if (!isValidUserRole(role)) return null;
  if (typeof propertyId !== "string") return null;
  if (partnerId !== undefined && typeof partnerId !== "string") return null;
  if (role === "partner_admin" && (!partnerId || partnerId.trim() === "")) {
    return null;
  }

  return {
    userId,
    role,
    propertyId,
    partnerId: partnerId || undefined,
  };
}

function extractCookieToken(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === "inaply_session") {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function authenticateRequest(
  request: Request,
  secret: string = process.env.CMS_SESSION_SECRET ?? ""
): ApiSession | null {
  if (!secret) return null;

  const authHeader = request.headers.get("authorization");
  let token: string | null = null;
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (match) {
      token = match[1].trim();
    }
  }
  if (!token) {
    token = extractCookieToken(request.headers.get("cookie"));
  }
  if (!token) return null;

  return verifySessionToken(token, secret);
}

export function verifyPmsWebhookSecret(
  request: Request,
  expectedSecret: string = process.env.CMS_PMS_WEBHOOK_SECRET ?? ""
): boolean {
  if (!expectedSecret) return false;
  const provided = request.headers.get("x-pms-secret") ?? "";
  if (!provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expectedSecret);
  return a.length === b.length && timingSafeEqual(a, b);
}
