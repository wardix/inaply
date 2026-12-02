import { authenticateRequest } from "@/lib/cms-auth";
import { getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const body = await readJsonBody<{
    propertyId: string;
    roomNumber: string;
    guestName: string;
    segment?: string;
    checkoutAt?: string;
  }>(request);
  const res = await getHandlers().foCheckIn({
    session,
    propertyId: body.propertyId ?? "",
    roomNumber: body.roomNumber ?? "",
    guestName: body.guestName ?? "",
    segment: body.segment,
    checkoutAt: body.checkoutAt,
  });
  return toNextResponse(res);
}
