import { authenticateRequest } from "@/lib/cms-auth";
import { enforceCsrf, getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const res = await getHandlers().listProperties({ session });
  return toNextResponse(res);
}

export async function POST(request: Request): Promise<Response> {
  const csrfErr = enforceCsrf(request);
  if (csrfErr) return csrfErr;
  const session = authenticateRequest(request);
  const body = await readJsonBody<{ id: string; partnerId: string; name: string }>(request);
  const res = await getHandlers().createProperty({
    session,
    id: body.id ?? "",
    partnerId: body.partnerId ?? "",
    name: body.name ?? "",
  });
  return toNextResponse(res);
}
