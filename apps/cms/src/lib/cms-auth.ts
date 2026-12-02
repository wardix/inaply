import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "crypto";
import type { UserRole } from "./rbac";

export interface ApiSession {
  userId: string;
  role: UserRole;
  propertyId: string;
  partnerId?: string;
  jti?: string;
}

export interface StaffUser {
  id: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  propertyId: string;
  partnerId?: string;
  active?: boolean;
}

interface AuthStoreState {
  usersByEmail: Map<string, StaffUser>;
  revokedJtis: Map<string, number>;
  seededDemo: boolean;
}

const AUTH_STATE_KEY = Symbol.for("inaply.cms.auth.state");

function getAuthState(): AuthStoreState {
  const g = globalThis as Record<symbol, AuthStoreState | undefined>;
  let state = g[AUTH_STATE_KEY];
  if (!state) {
    state = {
      usersByEmail: new Map(),
      revokedJtis: new Map(),
      seededDemo: false,
    };
    g[AUTH_STATE_KEY] = state;
  }
  return state;
}

export function resetAuthStateForTesting(): void {
  const state = getAuthState();
  state.usersByEmail.clear();
  state.revokedJtis.clear();
  state.seededDemo = false;
}

const VALID_ROLES = new Set<UserRole>([
  "super_admin",
  "partner_admin",
  "hotel_gm",
  "hotel_marketing",
  "hotel_fo",
  "noc_support",
]);

const SAFE_HTTP_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function isValidUserRole(value: unknown): value is UserRole {
  return typeof value === "string" && VALID_ROLES.has(value as UserRole);
}

export function hashPassword(plainPassword: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(plainPassword, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(plainPassword: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const actualBuf = scryptSync(plainPassword, salt, 64);
    const expectedBuf = Buffer.from(expectedHex, "hex");
    return actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function registerStaffUser(user: StaffUser): void {
  const state = getAuthState();
  state.usersByEmail.set(user.email.trim().toLowerCase(), {
    ...user,
    email: user.email.trim().toLowerCase(),
    active: user.active ?? true,
  });
}

export function ensureDefaultDevStaffUsers(): void {
  if (process.env.NODE_ENV === "production") return;
  const state = getAuthState();
  if (state.seededDemo || state.usersByEmail.size > 0) return;
  state.seededDemo = true;
  registerStaffUser({
    id: "demo-gm-1",
    email: "gm@grandhotel.id",
    passwordHash: hashPassword("inaply-demo-2026"),
    role: "hotel_gm",
    propertyId: "prop-1",
    partnerId: "partner-a",
  });
  registerStaffUser({
    id: "demo-fo-1",
    email: "fo@grandhotel.id",
    passwordHash: hashPassword("inaply-demo-2026"),
    role: "hotel_fo",
    propertyId: "prop-1",
    partnerId: "partner-a",
  });
}

export function authenticateStaffCredentials(email: string, password: string): ApiSession | null {
  if (!email || !password) return null;
  const user = getAuthState().usersByEmail.get(email.trim().toLowerCase());
  if (!user || user.active === false) return null;
  if (!verifyPassword(password, user.passwordHash)) return null;
  return {
    userId: user.id,
    role: user.role,
    propertyId: user.propertyId,
    partnerId: user.partnerId,
  };
}

export function generateCsrfToken(): string {
  return randomBytes(24).toString("hex");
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

export function revokeTokenJti(jti: string, expUnixSeconds?: number): void {
  if (!jti) return;
  const state = getAuthState();
  const exp = expUnixSeconds ?? Math.floor(Date.now() / 1000) + 86400;
  state.revokedJtis.set(jti, exp);
}

export function isTokenJtiRevoked(jti: string): boolean {
  if (!jti) return false;
  return getAuthState().revokedJtis.has(jti);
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
  const jti = session.jti ?? randomBytes(16).toString("hex");
  const payload = {
    userId: session.userId,
    role: session.role,
    propertyId: session.propertyId,
    partnerId: session.partnerId,
    jti,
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

  const jti = typeof parsed.jti === "string" ? parsed.jti : undefined;
  if (jti && isTokenJtiRevoked(jti)) {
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
    jti,
  };
}

export function revokeSessionToken(
  token: string,
  secret: string = process.env.CMS_SESSION_SECRET ?? ""
): boolean {
  const session = verifySessionToken(token, secret);
  if (!session?.jti) return false;
  revokeTokenJti(session.jti);
  return true;
}

function extractCookieValue(cookieHeader: string | null, targetName: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const name = part.slice(0, idx).trim();
    if (name === targetName) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function extractBearerToken(request: Request): string | null {
  const authHeader = request.headers.get("authorization");
  if (!authHeader) return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export function extractSessionToken(request: Request): { token: string | null; viaCookie: boolean } {
  const bearer = extractBearerToken(request);
  if (bearer) {
    return { token: bearer, viaCookie: false };
  }
  const cookieToken = extractCookieValue(request.headers.get("cookie"), "inaply_session");
  return { token: cookieToken, viaCookie: Boolean(cookieToken) };
}

export function verifyCsrfForRequest(request: Request): boolean {
  const method = request.method.toUpperCase();
  if (SAFE_HTTP_METHODS.has(method)) {
    return true;
  }

  const { viaCookie } = extractSessionToken(request);
  if (!viaCookie) {
    return true;
  }

  const csrfCookie = extractCookieValue(request.headers.get("cookie"), "inaply_csrf");
  const csrfHeader = (request.headers.get("x-csrf-token") ?? "").trim();
  if (!csrfCookie || !csrfHeader) {
    return false;
  }

  const a = Buffer.from(csrfCookie);
  const b = Buffer.from(csrfHeader);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function authenticateRequest(
  request: Request,
  secret: string = process.env.CMS_SESSION_SECRET ?? ""
): ApiSession | null {
  if (!secret) return null;
  const { token } = extractSessionToken(request);
  if (!token) return null;
  return verifySessionToken(token, secret);
}

export function buildSessionCookieHeaders(
  token: string,
  csrfToken: string,
  ttlSeconds = 3600
): string[] {
  const secureFlag = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return [
    `inaply_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${ttlSeconds}${secureFlag}`,
    `inaply_csrf=${encodeURIComponent(csrfToken)}; SameSite=Lax; Path=/; Max-Age=${ttlSeconds}${secureFlag}`,
  ];
}

export function buildClearSessionCookieHeaders(): string[] {
  const secureFlag = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return [
    `inaply_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secureFlag}`,
    `inaply_csrf=; SameSite=Lax; Path=/; Max-Age=0${secureFlag}`,
  ];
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
