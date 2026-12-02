import { authenticateRequest } from "@/lib/cms-auth";
import { getHandlers, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const params = new URL(request.url).searchParams;
  const propertyId = params.get("propertyId") ?? "";
  const roomPackage = params.get("package") ?? "basic";
  const res = await getHandlers().listIptvChannels({ session, propertyId, roomPackage });
  return toNextResponse(res);
}
