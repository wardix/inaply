import { authenticateRequest } from "@/lib/cms-auth";
import { getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const body = await readJsonBody<{ propertyId: string; name: string }>(request);
  const res = await getHandlers().createGateway({
    session,
    propertyId: body.propertyId ?? "",
    name: body.name ?? "",
  });
  return toNextResponse(res);
}
