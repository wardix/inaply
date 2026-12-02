import {
  authenticateRequest,
  buildClearSessionCookieHeaders,
  extractSessionToken,
  revokeSessionToken,
} from "@/lib/cms-auth";
import { enforceCsrf } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const csrfErr = enforceCsrf(request);
  if (csrfErr) return csrfErr;

  const session = authenticateRequest(request);
  if (!session) {
    return Response.json({ error: "unauthenticated" }, { status: 401 });
  }

  const { token } = extractSessionToken(request);
  if (token) {
    revokeSessionToken(token);
  }

  const headers = new Headers({ "content-type": "application/json" });
  for (const cookie of buildClearSessionCookieHeaders()) {
    headers.append("set-cookie", cookie);
  }

  return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
}
