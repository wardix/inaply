import type { GuestSegment } from "@/lib/ads-campaign";
import { authenticateRequest } from "@/lib/cms-auth";
import { enforceCsrf, getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const propertyId = new URL(request.url).searchParams.get("propertyId") ?? "";
  const res = await getHandlers().listAds({ session, propertyId });
  return toNextResponse(res);
}

export async function POST(request: Request): Promise<Response> {
  const csrfErr = enforceCsrf(request);
  if (csrfErr) return csrfErr;
  const session = authenticateRequest(request);
  const body = await readJsonBody<{
    id?: string;
    propertyId: string;
    title: string;
    mediaUrl: string;
    mimeType: string;
    ctaUrl?: string;
    targetSegments: GuestSegment[];
    startsAt: string;
    endsAt: string;
  }>(request);
  const res = await getHandlers().createAd({
    session,
    id: body.id,
    propertyId: body.propertyId ?? "",
    title: body.title ?? "",
    mediaUrl: body.mediaUrl ?? "",
    mimeType: body.mimeType ?? "",
    ctaUrl: body.ctaUrl,
    targetSegments: Array.isArray(body.targetSegments) ? body.targetSegments : [],
    startsAt: body.startsAt ?? "",
    endsAt: body.endsAt ?? "",
  });
  return toNextResponse(res);
}
