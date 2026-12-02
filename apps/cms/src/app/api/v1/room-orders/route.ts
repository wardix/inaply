import { authenticateRequest } from "@/lib/cms-auth";
import type { OrderLineInput } from "@/lib/room-order";
import { enforceCsrf, getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const propertyId = new URL(request.url).searchParams.get("propertyId") ?? "";
  const res = await getHandlers().listRoomOrders({ session, propertyId });
  return toNextResponse(res);
}

export async function POST(request: Request): Promise<Response> {
  const csrfErr = enforceCsrf(request);
  if (csrfErr) return csrfErr;
  const session = authenticateRequest(request);
  const body = await readJsonBody<{
    propertyId: string;
    roomNumber: string;
    items: OrderLineInput[];
  }>(request);
  const res = await getHandlers().createRoomOrder({
    session,
    propertyId: body.propertyId ?? "",
    roomNumber: body.roomNumber ?? "",
    items: Array.isArray(body.items) ? body.items : [],
  });
  return toNextResponse(res);
}
