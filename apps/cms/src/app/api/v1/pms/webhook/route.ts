import { verifyPmsWebhookSecret } from "@/lib/cms-auth";
import { getHandlers, readJsonBody, toNextResponse } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const authorized = verifyPmsWebhookSecret(request);
  const body = await readJsonBody<{
    propertyId: string;
    vendor: string;
    payload: Record<string, unknown>;
  }>(request);
  const res = await getHandlers().pmsWebhook({
    authorized,
    propertyId: body.propertyId ?? "",
    vendor: body.vendor ?? "",
    payload: body.payload ?? {},
  });
  return toNextResponse(res);
}
