import { describe, expect, test } from "bun:test";
import { createInMemoryCmsRepository } from "./cms-repository";
import { createCmsApiHandlers } from "./cms-api-routes";

describe("CMS API Routes", () => {
  test("rejects unauthenticated (401), cross-property (403), invalid gateway token (401), and executes valid CRUD/sync", async () => {
    const repo = createInMemoryCmsRepository();
    repo.seedProperty({ id: "prop-1", partnerId: "partner-a", name: "Grand Hotel" });
    repo.seedGatewayToken("prop-1", "valid-gw-token");
    repo.seedRoom("prop-1", "301", "occupied");

    const handlers = createCmsApiHandlers(repo);

    // 1. Unauthenticated FO request -> 401
    const unauthRes = await handlers.foCheckOut({
      session: null,
      propertyId: "prop-1",
      roomNumber: "301",
    });
    expect(unauthRes.status).toBe(401);

    // 2. Cross-property FO request -> 403
    const crossPropRes = await handlers.foCheckOut({
      session: { userId: "u-1", role: "hotel_fo", propertyId: "prop-2" },
      propertyId: "prop-1",
      roomNumber: "301",
    });
    expect(crossPropRes.status).toBe(403);

    // 2b. Cross-partner partner_admin request -> 403
    const crossPartnerRes = await handlers.foCheckOut({
      session: { userId: "u-pa", role: "partner_admin", propertyId: "prop-2", partnerId: "partner-b" },
      propertyId: "prop-1",
      roomNumber: "301",
    });
    expect(crossPartnerRes.status).toBe(403);

    // 3. Invalid gateway token on /api/v1/sync/delta -> 401
    const badGwRes = await handlers.syncDelta({
      gatewayToken: "wrong-token",
      propertyId: "prop-1",
      sinceSeq: 0,
    });
    expect(badGwRes.status).toBe(401);

    // 4. Valid gateway token on /api/v1/sync/delta -> 200
    const okGwRes = await handlers.syncDelta({
      gatewayToken: "valid-gw-token",
      propertyId: "prop-1",
      sinceSeq: 0,
    });
    expect(okGwRes.status).toBe(200);

    // 5. Valid FO checkout -> 200
    const okFoRes = await handlers.foCheckOut({
      session: { userId: "u-1", role: "hotel_fo", propertyId: "prop-1" },
      propertyId: "prop-1",
      roomNumber: "301",
    });
    expect(okFoRes.status).toBe(200);
  });
});
