import { authenticateRequest } from "@/lib/cms-auth";
import { enforceCsrf, getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const propertyId = new URL(request.url).searchParams.get("propertyId") ?? "";
  const res = await getHandlers().listMeetingSessions({ session, propertyId });
  return toNextResponse(res);
}

export async function POST(request: Request): Promise<Response> {
  const csrfErr = enforceCsrf(request);
  if (csrfErr) return csrfErr;
  const session = authenticateRequest(request);
  const body = await readJsonBody<{
    propertyId: string;
    meetingRoomId: string;
    sessionCode: string;
    backdropTitle: string;
    expiresAt: string;
  }>(request);
  const res = await getHandlers().upsertMeetingSession({
    session,
    propertyId: body.propertyId ?? "",
    meetingRoomId: body.meetingRoomId ?? "",
    sessionCode: body.sessionCode ?? "",
    backdropTitle: body.backdropTitle ?? "",
    expiresAt: body.expiresAt ?? "",
  });
  return toNextResponse(res);
}
