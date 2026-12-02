import { authenticateRequest } from "@/lib/cms-auth";
import type { MessagePriority } from "@/lib/guest-messages";
import { enforceCsrf, getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const propertyId = new URL(request.url).searchParams.get("propertyId") ?? "";
  const res = await getHandlers().listMessages({ session, propertyId });
  return toNextResponse(res);
}

export async function POST(request: Request): Promise<Response> {
  const csrfErr = enforceCsrf(request);
  if (csrfErr) return csrfErr;
  const session = authenticateRequest(request);
  const body = await readJsonBody<{
    id?: string;
    propertyId: string;
    roomNumber: string | null;
    title: string;
    body: string;
    priority: MessagePriority;
    showAsOverlay: boolean;
  }>(request);
  const res = await getHandlers().createMessage({
    session,
    id: body.id,
    propertyId: body.propertyId ?? "",
    roomNumber: body.roomNumber === undefined ? null : body.roomNumber,
    title: body.title ?? "",
    body: body.body ?? "",
    priority: body.priority ?? "normal",
    showAsOverlay: Boolean(body.showAsOverlay),
  });
  return toNextResponse(res);
}
