import { getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const body = await readJsonBody<Record<string, unknown>>(request);
  const propertyId =
    request.headers.get("x-property-id") ??
    (typeof body.property_id === "string" ? body.property_id : "");
  const gatewayToken = request.headers.get("x-gateway-token");

  const res = await getHandlers().ingestTelemetry({
    gatewayToken,
    propertyId,
    raw: body,
  });
  return toNextResponse(res);
}
