import { beforeEach, describe, expect, test } from "bun:test";
import {
  authenticateRequest,
  hashPassword,
  verifyPassword,
  verifyCsrfForRequest,
  resetAuthStateForTesting,
  registerStaffUser,
} from "./cms-auth";
import { createInMemoryCmsRepository } from "./cms-repository";
import { resetCmsRuntimeForTesting, setCmsRuntimeForTesting } from "./cms-runtime";
import { POST as loginRoute } from "@/app/api/v1/auth/login/route";
import { POST as logoutRoute } from "@/app/api/v1/auth/logout/route";
import { POST as refreshRoute } from "@/app/api/v1/auth/refresh/route";
import { GET as meRoute } from "@/app/api/v1/auth/me/route";
import { GET as listAdsRoute, POST as createAdRoute } from "@/app/api/v1/ads/route";
import { POST as foCheckOutRoute } from "@/app/api/v1/fo/checkout/route";
import { GET as listPropertiesRoute } from "@/app/api/v1/properties/route";

const SECRET = "test-phase6-session-secret";

function parseSetCookies(res: Response): Record<string, string> {
  const cookies: Record<string, string> = {};
  const headers = res.headers as Headers & { getSetCookie?: () => string[] };
  const rawList =
    typeof headers.getSetCookie === "function"
      ? headers.getSetCookie()
      : (res.headers.get("set-cookie") ?? "").split(/,(?=\s*[a-zA-Z0-9_-]+=)/);

  for (const raw of rawList) {
    const first = raw.split(";")[0]?.trim();
    if (!first) continue;
    const eq = first.indexOf("=");
    if (eq === -1) continue;
    cookies[first.slice(0, eq).trim()] = first.slice(eq + 1).trim();
  }
  return cookies;
}

describe("CMS Auth Lifecycle, CSRF Protection, Revocation & Multi-Tenant Isolation", () => {
  let repo: ReturnType<typeof createInMemoryCmsRepository>;

  beforeEach(async () => {
    process.env.CMS_SESSION_SECRET = SECRET;
    resetCmsRuntimeForTesting();
    resetAuthStateForTesting();

    repo = createInMemoryCmsRepository();
    await repo.seedProperty({ id: "prop-1", partnerId: "partner-a", name: "Grand Hotel" });
    await repo.seedProperty({ id: "prop-2", partnerId: "partner-b", name: "Beach Resort" });
    await repo.seedRoom("prop-1", "301", "occupied");
    await repo.seedRoom("prop-2", "401", "occupied");
    setCmsRuntimeForTesting(repo);

    registerStaffUser({
      id: "user-gm-1",
      email: "gm@grandhotel.id",
      passwordHash: hashPassword("SecretPass!123"),
      role: "hotel_gm",
      propertyId: "prop-1",
    });
    registerStaffUser({
      id: "user-partner-a",
      email: "admin@partner-a.id",
      passwordHash: hashPassword("PartnerPass!456"),
      role: "partner_admin",
      propertyId: "",
      partnerId: "partner-a",
    });
  });

  test("hashes passwords with random salt and verifies timing-safely", () => {
    const h1 = hashPassword("MyStrongPassword#1");
    const h2 = hashPassword("MyStrongPassword#1");
    expect(h1).not.toBe(h2);
    expect(verifyPassword("MyStrongPassword#1", h1)).toBe(true);
    expect(verifyPassword("WrongPassword", h1)).toBe(false);
  });

  test("valid login issues HMAC session cookie + CSRF cookie; invalid credentials return 401", async () => {
    const badRes = await loginRoute(
      new Request("http://localhost/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "gm@grandhotel.id", password: "wrong-password" }),
      })
    );
    expect(badRes.status).toBe(401);

    const okRes = await loginRoute(
      new Request("http://localhost/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "gm@grandhotel.id", password: "SecretPass!123" }),
      })
    );
    expect(okRes.status).toBe(200);
    const body = (await okRes.json()) as {
      token: string;
      csrfToken: string;
      session: { userId: string; role: string; propertyId: string };
    };
    expect(body.token).toBeTruthy();
    expect(body.csrfToken).toBeTruthy();
    expect(body.session.propertyId).toBe("prop-1");

    const cookies = parseSetCookies(okRes);
    expect(cookies["inaply_session"]).toBe(body.token);
    expect(cookies["inaply_csrf"]).toBe(body.csrfToken);
  });

  test("cookie-authenticated mutating request without valid CSRF token is rejected with 403", async () => {
    const loginRes = await loginRoute(
      new Request("http://localhost/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "gm@grandhotel.id", password: "SecretPass!123" }),
      })
    );
    const { token, csrfToken } = (await loginRes.json()) as { token: string; csrfToken: string };
    const cookieHeader = `inaply_session=${token}; inaply_csrf=${csrfToken}`;

    // Missing CSRF header -> 403
    const noCsrfReq = new Request("http://localhost/api/v1/ads", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: cookieHeader,
      },
      body: JSON.stringify({
        propertyId: "prop-1",
        title: "Spa Promo",
        mediaUrl: "https://cdn.inaply.id/spa.jpg",
        mimeType: "image/jpeg",
        targetSegments: ["all"],
        startsAt: "2026-12-01T00:00:00Z",
        endsAt: "2026-12-31T00:00:00Z",
      }),
    });
    expect(verifyCsrfForRequest(noCsrfReq)).toBe(false);
    const rejected = await createAdRoute(noCsrfReq);
    expect(rejected.status).toBe(403);

    // Valid CSRF header -> 201
    const withCsrfReq = new Request("http://localhost/api/v1/ads", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: cookieHeader,
        "x-csrf-token": csrfToken,
      },
      body: JSON.stringify({
        propertyId: "prop-1",
        title: "Spa Promo",
        mediaUrl: "https://cdn.inaply.id/spa.jpg",
        mimeType: "image/jpeg",
        targetSegments: ["all"],
        startsAt: "2026-12-01T00:00:00Z",
        endsAt: "2026-12-31T00:00:00Z",
      }),
    });
    expect(verifyCsrfForRequest(withCsrfReq)).toBe(true);
    const allowed = await createAdRoute(withCsrfReq);
    expect(allowed.status).toBe(201);
  });

  test("revoked token after logout or refresh is immediately rejected by authenticateRequest and /auth/me", async () => {
    const loginRes = await loginRoute(
      new Request("http://localhost/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "gm@grandhotel.id", password: "SecretPass!123" }),
      })
    );
    const { token, csrfToken } = (await loginRes.json()) as { token: string; csrfToken: string };

    // Refresh revokes old token and returns a new one
    const refreshRes = await refreshRoute(
      new Request("http://localhost/api/v1/auth/refresh", {
        method: "POST",
        headers: {
          cookie: `inaply_session=${token}; inaply_csrf=${csrfToken}`,
          "x-csrf-token": csrfToken,
        },
      })
    );
    expect(refreshRes.status).toBe(200);
    const refreshed = (await refreshRes.json()) as { token: string; csrfToken: string };
    expect(refreshed.token).not.toBe(token);

    // Old token is revoked
    const oldMeReq = new Request("http://localhost/api/v1/auth/me", {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(authenticateRequest(oldMeReq)).toBeNull();
    expect((await meRoute(oldMeReq)).status).toBe(401);

    // Logout revokes refreshed token
    const logoutRes = await logoutRoute(
      new Request("http://localhost/api/v1/auth/logout", {
        method: "POST",
        headers: {
          cookie: `inaply_session=${refreshed.token}; inaply_csrf=${refreshed.csrfToken}`,
          "x-csrf-token": refreshed.csrfToken,
        },
      })
    );
    expect(logoutRes.status).toBe(200);

    const revokedReq = new Request("http://localhost/api/v1/auth/me", {
      headers: { authorization: `Bearer ${refreshed.token}` },
    });
    expect(authenticateRequest(revokedReq)).toBeNull();
    expect((await meRoute(revokedReq)).status).toBe(401);
  });

  test("preserves strict multi-tenant isolation across properties and partners after login", async () => {
    const gmLogin = await loginRoute(
      new Request("http://localhost/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "gm@grandhotel.id", password: "SecretPass!123" }),
      })
    );
    const gm = (await gmLogin.json()) as { token: string; csrfToken: string };

    // Property A GM cannot list Property B ads
    const crossPropAds = await listAdsRoute(
      new Request("http://localhost/api/v1/ads?propertyId=prop-2", {
        headers: { cookie: `inaply_session=${gm.token}` },
      })
    );
    expect(crossPropAds.status).toBe(403);

    // Property A GM cannot checkout Property B room
    const crossPropCheckout = await foCheckOutRoute(
      new Request("http://localhost/api/v1/fo/checkout", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `inaply_session=${gm.token}; inaply_csrf=${gm.csrfToken}`,
          "x-csrf-token": gm.csrfToken,
        },
        body: JSON.stringify({ propertyId: "prop-2", roomNumber: "401" }),
      })
    );
    expect(crossPropCheckout.status).toBe(403);

    // Partner A admin only sees Partner A properties
    const partnerLogin = await loginRoute(
      new Request("http://localhost/api/v1/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "admin@partner-a.id", password: "PartnerPass!456" }),
      })
    );
    const partner = (await partnerLogin.json()) as { token: string };
    const propsRes = await listPropertiesRoute(
      new Request("http://localhost/api/v1/properties", {
        headers: { authorization: `Bearer ${partner.token}` },
      })
    );
    expect(propsRes.status).toBe(200);
    const props = (await propsRes.json()) as { properties: Array<{ id: string }> };
    expect(props.properties.map((p) => p.id)).toEqual(["prop-1"]);
  });
});
