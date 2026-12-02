import { authenticateRequest } from "@/lib/cms-auth";
import { getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const body = await readJsonBody<{ propertyId: string; roomNumber: string }>(request);
  const res = await getHandlers().createRoom({
    session,
    propertyId: body.propertyId ?? "",
    roomNumber: body.roomNumber ?? "",
  });
  return toNextResponse(res);
}
