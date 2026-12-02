import type { PropertyLineInput } from "@/lib/billing";
import { authenticateRequest } from "@/lib/cms-auth";
import { enforceCsrf, getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  const partnerId = new URL(request.url).searchParams.get("partnerId") ?? "";
  const res = await getHandlers().listInvoices({ session, partnerId });
  return toNextResponse(res);
}

export async function POST(request: Request): Promise<Response> {
  const csrfErr = enforceCsrf(request);
  if (csrfErr) return csrfErr;
  const session = authenticateRequest(request);
  const body = await readJsonBody<{
    partnerId: string;
    period: string;
    discountBps: number;
    properties: PropertyLineInput[];
  }>(request);
  const res = await getHandlers().generateInvoice({
    session,
    partnerId: body.partnerId ?? "",
    period: body.period ?? "",
    discountBps: typeof body.discountBps === "number" ? body.discountBps : 0,
    properties: Array.isArray(body.properties) ? body.properties : [],
  });
  return toNextResponse(res);
}
