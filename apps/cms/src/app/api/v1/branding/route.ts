import { authenticateRequest } from "@/lib/cms-auth";
import { enforceCsrf, getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const propertyId = new URL(request.url).searchParams.get("propertyId") ?? "";
  const res = await getHandlers().getBranding({ session, propertyId });
  return toNextResponse(res);
}

export async function PUT(request: Request): Promise<Response> {
  const csrfErr = enforceCsrf(request);
  if (csrfErr) return csrfErr;
  const session = authenticateRequest(request);
  const body = await readJsonBody<{
    propertyId: string;
    hotelName?: string;
    themeColor?: string;
    logoUrl?: string;
    welcomeTitle?: string;
    welcomeSubtitle?: string;
  }>(request);
  const res = await getHandlers().updateBranding({
    session,
    propertyId: body.propertyId ?? "",
    hotelName: body.hotelName,
    themeColor: body.themeColor,
    logoUrl: body.logoUrl,
    welcomeTitle: body.welcomeTitle,
    welcomeSubtitle: body.welcomeSubtitle,
  });
  return toNextResponse(res);
}
