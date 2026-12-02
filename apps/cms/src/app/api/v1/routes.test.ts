import { beforeEach, describe, expect, test } from "bun:test";
import { signSessionToken } from "@/lib/cms-auth";
import { createInMemoryCmsRepository } from "@/lib/cms-repository";
import { resetCmsRuntimeForTesting, setCmsRuntimeForTesting } from "@/lib/cms-runtime";
import { GET as listProperties, POST as createPropertyRoute } from "./properties/route";
import { POST as createGatewayRoute } from "./onboarding/gateways/route";
import { POST as createRoomRoute } from "./onboarding/rooms/route";
import { POST as createReceiverRoute } from "./onboarding/receivers/route";
import { POST as foCheckInRoute } from "./fo/checkin/route";
import { POST as foCheckOutRoute } from "./fo/checkout/route";
import { POST as foRoomMoveRoute } from "./fo/room-move/route";
import { POST as foExtendStayRoute } from "./fo/extend-stay/route";
import { POST as pmsWebhookRoute } from "./pms/webhook/route";
import { GET as listAdsRoute, POST as createAdRoute } from "./ads/route";
import { GET as listMessagesRoute, POST as createMessageRoute } from "./messages/route";
import { GET as getBrandingRoute, PUT as putBrandingRoute } from "./branding/route";
import { GET as syncDeltaRoute } from "./sync/delta/route";
import { POST as ingestTelemetryRoute } from "./analytics/telemetry/route";
import { GET as dailyAnalyticsRoute } from "./analytics/daily/route";
import { GET as qrRedirectRoute } from "./analytics/qr-redirect/route";
import { GET as listInvoicesRoute, POST as generateInvoiceRoute } from "./billing/invoices/route";
import { GET as listSignageRoute, POST as upsertSignageRoute } from "./signage/schedules/route";
import {
  GET as listMeetingSessionsRoute,
  POST as upsertMeetingSessionRoute,
} from "./meeting-rooms/sessions/route";
import { GET as listRoomOrdersRoute, POST as createRoomOrderRoute } from "./room-orders/route";
import { GET as listIptvChannelsRoute } from "./iptv/channels/route";

const SECRET = "test-cms-session-secret";
const PMS_SECRET = "test-pms-webhook-secret";

describe("Next.js App Router /api/v1/* Route Handlers", () => {
  let repo: ReturnType<typeof createInMemoryCmsRepository>;

  beforeEach(async () => {
    process.env.CMS_SESSION_SECRET = SECRET;
    process.env.CMS_PMS_WEBHOOK_SECRET = PMS_SECRET;
    resetCmsRuntimeForTesting();
    repo = createInMemoryCmsRepository();
    await repo.seedProperty({ id: "prop-1", partnerId: "partner-a", name: "Grand Hotel" });
    await repo.seedProperty({ id: "prop-2", partnerId: "partner-b", name: "Beach Resort" });
    await repo.seedGatewayToken("prop-1", "gw-token-1");
    await repo.seedRoom("prop-1", "301", "occupied");
    await repo.seedRoom("prop-1", "302", "vacant");
    await repo.upsertRoomCatalogItem({
      propertyId: "prop-1",
      itemId: "nasi-goreng",
      name: "Nasi Goreng",
      priceMinor: 85_000,
      active: true,
    });
    await repo.upsertIptvChannel({
      propertyId: "prop-1",
      channelId: "ch-1",
      name: "News HD",
      streamUrl: "udp://239.1.1.1:5000",
      allowedPackages: ["basic", "vip"],
    });
    await repo.upsertIptvChannel({
      propertyId: "prop-2",
      channelId: "ch-2",
      name: "Other Prop TV",
      streamUrl: "udp://239.2.2.1:5000",
      allowedPackages: ["basic", "vip"],
    });
    setCmsRuntimeForTesting(repo);
  });

  test("rejects spoofed x-user-* headers without signed session token (401)", async () => {
    const req = new Request("http://localhost/api/v1/fo/checkout", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-user-id": "attacker",
        "x-user-role": "super_admin",
        "x-user-property-id": "prop-1",
      },
      body: JSON.stringify({ propertyId: "prop-1", roomNumber: "301" }),
    });
    const res = await foCheckOutRoute(req);
    expect(res.status).toBe(401);
  });

  test("rejects invalid role and cross-partner partner_admin (401/403)", async () => {
    const forgedRoleToken = signSessionToken(
      {
        userId: "u-bad",
        role: "not_a_real_role" as never,
        propertyId: "prop-1",
      },
      SECRET
    );
    const badRoleRes = await foCheckOutRoute(
      new Request("http://localhost/api/v1/fo/checkout", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${forgedRoleToken}`,
        },
        body: JSON.stringify({ propertyId: "prop-1", roomNumber: "301" }),
      })
    );
    expect(badRoleRes.status).toBe(401);

    const partnerBToken = signSessionToken(
      {
        userId: "u-pb",
        role: "partner_admin",
        propertyId: "prop-2",
        partnerId: "partner-b",
      },
      SECRET
    );
    const crossPartnerRes = await foCheckOutRoute(
      new Request("http://localhost/api/v1/fo/checkout", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${partnerBToken}`,
        },
        body: JSON.stringify({ propertyId: "prop-1", roomNumber: "301" }),
      })
    );
    expect(crossPartnerRes.status).toBe(403);
  });

  test("shares repository between /api/v1/fo/checkout and /api/v1/sync/delta", async () => {
    const foToken = signSessionToken(
      { userId: "fo-1", role: "hotel_fo", propertyId: "prop-1" },
      SECRET
    );

    const coRes = await foCheckOutRoute(
      new Request("http://localhost/api/v1/fo/checkout", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${foToken}`,
        },
        body: JSON.stringify({ propertyId: "prop-1", roomNumber: "301" }),
      })
    );
    expect(coRes.status).toBe(200);

    const deltaRes = await syncDeltaRoute(
      new Request("http://localhost/api/v1/sync/delta?since=0", {
        method: "GET",
        headers: {
          "x-property-id": "prop-1",
          "x-gateway-token": "gw-token-1",
        },
      })
    );
    expect(deltaRes.status).toBe(200);
    const delta = (await deltaRes.json()) as { seq: number; force_checkout_rooms: string[] };
    expect(delta.seq).toBeGreaterThan(0);
    expect(delta.force_checkout_rooms).toContain("301");
  });

  test("covers RBAC, onboarding, FO lifecycle, PMS webhook, ads/messages/branding, analytics, billing, signage, meeting rooms, room orders & IPTV", async () => {
    const superToken = signSessionToken(
      { userId: "sa-1", role: "super_admin", propertyId: "prop-1" },
      SECRET
    );
    const partnerAToken = signSessionToken(
      { userId: "pa-1", role: "partner_admin", propertyId: "prop-1", partnerId: "partner-a" },
      SECRET
    );
    const foToken = signSessionToken(
      { userId: "fo-1", role: "hotel_fo", propertyId: "prop-1" },
      SECRET
    );
    const mktToken = signSessionToken(
      { userId: "mkt-1", role: "hotel_marketing", propertyId: "prop-1" },
      SECRET
    );

    // Properties RBAC
    const propListRes = await listProperties(
      new Request("http://localhost/api/v1/properties", {
        headers: { authorization: `Bearer ${partnerAToken}` },
      })
    );
    expect(propListRes.status).toBe(200);
    const visibleProps = (await propListRes.json()) as { properties: Array<{ id: string }> };
    expect(visibleProps.properties.map((p) => p.id)).toEqual(["prop-1"]);

    const newPropRes = await createPropertyRoute(
      new Request("http://localhost/api/v1/properties", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${superToken}` },
        body: JSON.stringify({ id: "prop-3", partnerId: "partner-a", name: "City Suites" }),
      })
    );
    expect(newPropRes.status).toBe(201);

    // Onboarding: gateway -> room -> receiver
    const gwRes = await createGatewayRoute(
      new Request("http://localhost/api/v1/onboarding/gateways", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${partnerAToken}` },
        body: JSON.stringify({ propertyId: "prop-1", name: "GW-Main" }),
      })
    );
    expect(gwRes.status).toBe(201);
    const gwBody = (await gwRes.json()) as { gateway: { id: string } };

    const rmRes = await createRoomRoute(
      new Request("http://localhost/api/v1/onboarding/rooms", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${partnerAToken}` },
        body: JSON.stringify({ propertyId: "prop-1", roomNumber: "305" }),
      })
    );
    expect(rmRes.status).toBe(201);
    const rmBody = (await rmRes.json()) as { room: { id: string } };

    const rcvRes = await createReceiverRoute(
      new Request("http://localhost/api/v1/onboarding/receivers", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${partnerAToken}` },
        body: JSON.stringify({
          gatewayId: gwBody.gateway.id,
          roomId: rmBody.room.id,
          deviceId: "tv-305-main",
        }),
      })
    );
    expect(rcvRes.status).toBe(201);

    // FO check-in, extend-stay, room-move
    expect(
      (
        await foCheckInRoute(
          new Request("http://localhost/api/v1/fo/checkin", {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${foToken}` },
            body: JSON.stringify({ propertyId: "prop-1", roomNumber: "302", guestName: "Siti" }),
          })
        )
      ).status
    ).toBe(200);

    expect(
      (
        await foExtendStayRoute(
          new Request("http://localhost/api/v1/fo/extend-stay", {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${foToken}` },
            body: JSON.stringify({
              propertyId: "prop-1",
              roomNumber: "302",
              checkoutAt: "2026-12-05T12:00:00Z",
            }),
          })
        )
      ).status
    ).toBe(200);

    expect(
      (
        await foRoomMoveRoute(
          new Request("http://localhost/api/v1/fo/room-move", {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${foToken}` },
            body: JSON.stringify({
              propertyId: "prop-1",
              fromRoomNumber: "302",
              toRoomNumber: "305",
            }),
          })
        )
      ).status
    ).toBe(200);

    // PMS webhook
    const pmsUnauth = await pmsWebhookRoute(
      new Request("http://localhost/api/v1/pms/webhook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ propertyId: "prop-1", vendor: "vhp", payload: {} }),
      })
    );
    expect(pmsUnauth.status).toBe(401);

    const pmsOk = await pmsWebhookRoute(
      new Request("http://localhost/api/v1/pms/webhook", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-pms-secret": PMS_SECRET,
        },
        body: JSON.stringify({
          propertyId: "prop-1",
          vendor: "vhp",
          payload: {
            event: "CHECK_IN",
            resv_no: "RES-99",
            room_no: "302",
            guest_name: "Budi",
            vip_code: "vip",
            dep_date: "2026-12-04T12:00:00Z",
          },
        }),
      })
    );
    expect(pmsOk.status).toBe(200);

    // Ads, Messages, Branding
    const adCreate = await createAdRoute(
      new Request("http://localhost/api/v1/ads", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${mktToken}` },
        body: JSON.stringify({
          id: "ad-spa-1",
          propertyId: "prop-1",
          title: "Spa Promo",
          mediaUrl: "https://cdn.example.com/spa.jpg",
          mimeType: "image/jpeg",
          ctaUrl: "https://hotel.example.com/spa",
          targetSegments: ["vip"],
          startsAt: "2026-12-01T00:00:00Z",
          endsAt: "2026-12-31T00:00:00Z",
        }),
      })
    );
    expect(adCreate.status).toBe(201);
    expect(
      (
        await listAdsRoute(
          new Request("http://localhost/api/v1/ads?propertyId=prop-1", {
            headers: { authorization: `Bearer ${mktToken}` },
          })
        )
      ).status
    ).toBe(200);

    const msgCreate = await createMessageRoute(
      new Request("http://localhost/api/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${foToken}` },
        body: JSON.stringify({
          propertyId: "prop-1",
          roomNumber: null,
          title: "Breakfast",
          body: "Served 6-10 AM",
          priority: "normal",
          showAsOverlay: false,
        }),
      })
    );
    expect(msgCreate.status).toBe(201);
    expect(
      (
        await listMessagesRoute(
          new Request("http://localhost/api/v1/messages?propertyId=prop-1", {
            headers: { authorization: `Bearer ${foToken}` },
          })
        )
      ).status
    ).toBe(200);

    const brandPut = await putBrandingRoute(
      new Request("http://localhost/api/v1/branding", {
        method: "PUT",
        headers: { "content-type": "application/json", authorization: `Bearer ${mktToken}` },
        body: JSON.stringify({
          propertyId: "prop-1",
          hotelName: "Grand Hotel",
          themeColor: "#0f172a",
          logoUrl: "https://cdn.example.com/logo.png",
        }),
      })
    );
    expect(brandPut.status).toBe(200);
    expect(
      (
        await getBrandingRoute(
          new Request("http://localhost/api/v1/branding?propertyId=prop-1", {
            headers: { authorization: `Bearer ${mktToken}` },
          })
        )
      ).status
    ).toBe(200);

    // Analytics telemetry, daily report, QR redirect
    expect(
      (
        await ingestTelemetryRoute(
          new Request("http://localhost/api/v1/analytics/telemetry", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-property-id": "prop-1",
              "x-gateway-token": "gw-token-1",
            },
            body: JSON.stringify({
              property_id: "prop-1",
              protocol: "google_cast",
              session_duration: 180,
              ad_id: "ad-spa-1",
              timestamp: "2026-12-02T10:00:00Z",
              guest_name: "SHOULD_BE_STRIPPED",
            }),
          })
        )
      ).status
    ).toBe(202);

    const dailyRes = await dailyAnalyticsRoute(
      new Request("http://localhost/api/v1/analytics/daily?propertyId=prop-1&date=2026-12-02", {
        headers: { authorization: `Bearer ${mktToken}` },
      })
    );
    expect(dailyRes.status).toBe(200);

    const qrRes = await qrRedirectRoute(
      new Request(
        "http://localhost/api/v1/analytics/qr-redirect?propertyId=prop-1&adId=ad-spa-1&redirect_to=https://evil.com"
      )
    );
    expect(qrRes.status).toBe(302);
    expect(qrRes.headers.get("location")).toBe("https://hotel.example.com/spa");

    // Billing
    const invRes = await generateInvoiceRoute(
      new Request("http://localhost/api/v1/billing/invoices", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${partnerAToken}` },
        body: JSON.stringify({
          partnerId: "partner-a",
          period: "2026-12",
          discountBps: 2000,
          properties: [
            {
              propertyId: "prop-1",
              activeRooms: 100,
              unitPriceMinor: 50000,
              cycle: "monthly",
              activeDays: 30,
              totalDaysInCycle: 30,
            },
          ],
        }),
      })
    );
    expect(invRes.status).toBe(201);
    expect(
      (
        await listInvoicesRoute(
          new Request("http://localhost/api/v1/billing/invoices?partnerId=partner-a", {
            headers: { authorization: `Bearer ${partnerAToken}` },
          })
        )
      ).status
    ).toBe(200);

    // Signage
    expect(
      (
        await upsertSignageRoute(
          new Request("http://localhost/api/v1/signage/schedules", {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${mktToken}` },
            body: JSON.stringify({
              propertyId: "prop-1",
              zone: "lobby",
              playlistId: "pl-morning",
              startHour: 6,
              endHour: 12,
            }),
          })
        )
      ).status
    ).toBe(200);
    expect(
      (
        await listSignageRoute(
          new Request("http://localhost/api/v1/signage/schedules?propertyId=prop-1", {
            headers: { authorization: `Bearer ${mktToken}` },
          })
        )
      ).status
    ).toBe(200);

    // Meeting Rooms
    expect(
      (
        await upsertMeetingSessionRoute(
          new Request("http://localhost/api/v1/meeting-rooms/sessions", {
            method: "POST",
            headers: { "content-type": "application/json", authorization: `Bearer ${foToken}` },
            body: JSON.stringify({
              propertyId: "prop-1",
              meetingRoomId: "ballroom-a",
              sessionCode: "CONF-2026",
              backdropTitle: "Annual Summit",
              expiresAt: "2026-12-02T18:00:00Z",
            }),
          })
        )
      ).status
    ).toBe(200);
    expect(
      (
        await listMeetingSessionsRoute(
          new Request("http://localhost/api/v1/meeting-rooms/sessions?propertyId=prop-1", {
            headers: { authorization: `Bearer ${foToken}` },
          })
        )
      ).status
    ).toBe(200);

    // Room Orders (server-side catalog pricing ignores client price)
    const orderRes = await createRoomOrderRoute(
      new Request("http://localhost/api/v1/room-orders", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${foToken}` },
        body: JSON.stringify({
          propertyId: "prop-1",
          roomNumber: "301",
          items: [{ itemId: "nasi-goreng", quantity: 2, clientPriceMinor: 1 }],
        }),
      })
    );
    expect(orderRes.status).toBe(201);
    const orderBody = (await orderRes.json()) as { order: { totalMinor: number } };
    expect(orderBody.order.totalMinor).toBe(170_000);
    expect(
      (
        await listRoomOrdersRoute(
          new Request("http://localhost/api/v1/room-orders?propertyId=prop-1", {
            headers: { authorization: `Bearer ${foToken}` },
          })
        )
      ).status
    ).toBe(200);

    // IPTV Channels
    const iptvRes = await listIptvChannelsRoute(
      new Request("http://localhost/api/v1/iptv/channels?propertyId=prop-1&package=basic", {
        headers: { authorization: `Bearer ${foToken}` },
      })
    );
    expect(iptvRes.status).toBe(200);
    const iptvBody = (await iptvRes.json()) as { channels: Array<{ channelId: string }> };
    expect(iptvBody.channels.map((c) => c.channelId)).toEqual(["ch-1"]);
  });
});
