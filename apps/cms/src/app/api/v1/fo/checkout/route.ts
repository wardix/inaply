import { createCmsApiHandlers, type ApiSession } from "@/lib/cms-api-routes";
import { createInMemoryCmsRepository } from "@/lib/cms-repository";

const repo = createInMemoryCmsRepository();
const handlers = createCmsApiHandlers(repo);

export async function POST(request: Request): Promise<Response> {
  const body = (await request.json().catch(() => ({}))) as {
    propertyId?: string;
    roomNumber?: string;
  };
  const userId = request.headers.get("x-user-id");
  const role = request.headers.get("x-user-role") as ApiSession["role"] | null;
  const sessionPropId = request.headers.get("x-user-property-id");

  const session: ApiSession | null =
    userId && role && sessionPropId
      ? { userId, role, propertyId: sessionPropId }
      : null;

  const res = await handlers.foCheckOut({
    session,
    propertyId: body.propertyId ?? "",
    roomNumber: body.roomNumber ?? "",
  });

  return Response.json(res.body, { status: res.status });
}
