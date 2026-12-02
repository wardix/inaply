import { getHandlers, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const sinceSeq = Number.parseInt(url.searchParams.get("since") ?? "0", 10) || 0;
  const propertyId = request.headers.get("x-property-id") ?? "";
  const gatewayToken = request.headers.get("x-gateway-token");

  const res = await getHandlers().syncDelta({
    gatewayToken,
    propertyId,
    sinceSeq,
  });

  return toNextResponse(res);
}
