import { authenticateRequest } from "@/lib/cms-auth";
import { getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const body = await readJsonBody<{
    propertyId: string;
    fromRoomNumber: string;
    toRoomNumber: string;
  }>(request);
  const res = await getHandlers().foRoomMove({
    session,
    propertyId: body.propertyId ?? "",
    fromRoomNumber: body.fromRoomNumber ?? "",
    toRoomNumber: body.toRoomNumber ?? "",
  });
  return toNextResponse(res);
}
