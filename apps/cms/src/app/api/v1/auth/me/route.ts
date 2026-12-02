import { authenticateRequest } from "@/lib/cms-auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const session = authenticateRequest(request);
  if (!session) {
    return Response.json({ error: "unauthenticated" }, { status: 401 });
  }
  return Response.json({ session }, { status: 200 });
}
