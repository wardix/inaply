import { createCmsApiHandlers } from "@/lib/cms-api-routes";
import { createInMemoryCmsRepository } from "@/lib/cms-repository";

const repo = createInMemoryCmsRepository();
const handlers = createCmsApiHandlers(repo);

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const sinceSeq = Number.parseInt(url.searchParams.get("since") ?? "0", 10) || 0;
  const propertyId = request.headers.get("x-property-id") ?? "";
  const gatewayToken = request.headers.get("x-gateway-token");

  const res = await handlers.syncDelta({
    gatewayToken,
    propertyId,
    sinceSeq,
  });

  return Response.json(res.body, { status: res.status });
}
