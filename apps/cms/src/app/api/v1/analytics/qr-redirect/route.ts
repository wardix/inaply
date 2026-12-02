import { getHandlers, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const propertyId = params.get("propertyId") ?? "";
  const adId = params.get("adId") ?? "";
  const res = await getHandlers().qrRedirect({ propertyId, adId });
  return toNextResponse(res);
}
