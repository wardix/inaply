import { authenticateRequest } from "@/lib/cms-auth";
import { enforceCsrf, getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const propertyId = new URL(request.url).searchParams.get("propertyId") ?? "";
  const res = await getHandlers().listSignageSchedules({ session, propertyId });
  return toNextResponse(res);
}

export async function POST(request: Request): Promise<Response> {
  const csrfErr = enforceCsrf(request);
  if (csrfErr) return csrfErr;
  const session = authenticateRequest(request);
  const body = await readJsonBody<{
    propertyId: string;
    zone: string;
    playlistId: string;
    startHour: number;
    endHour: number;
  }>(request);
  const res = await getHandlers().upsertSignageSchedule({
    session,
    propertyId: body.propertyId ?? "",
    zone: body.zone ?? "",
    playlistId: body.playlistId ?? "",
    startHour: typeof body.startHour === "number" ? body.startHour : -1,
    endHour: typeof body.endHour === "number" ? body.endHour : -1,
  });
  return toNextResponse(res);
}
