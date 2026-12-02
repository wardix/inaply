import { authenticateRequest } from "@/lib/cms-auth";
import { getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const body = await readJsonBody<{ gatewayId: string; roomId: string; deviceId: string }>(
    request
  );
  const res = await getHandlers().createReceiver({
    session,
    gatewayId: body.gatewayId ?? "",
    roomId: body.roomId ?? "",
    deviceId: body.deviceId ?? "",
  });
  return toNextResponse(res);
}
