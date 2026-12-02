import { authenticateRequest } from "@/lib/cms-auth";
import { getHandlers, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const params = new URL(request.url).searchParams;
  const propertyId = params.get("propertyId") ?? "";
  const date = params.get("date") ?? new Date().toISOString().slice(0, 10);
  const res = await getHandlers().dailyAnalytics({ session, propertyId, date });
  return toNextResponse(res);
}
