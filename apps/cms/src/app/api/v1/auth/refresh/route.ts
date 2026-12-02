import {
  authenticateRequest,
  buildSessionCookieHeaders,
  extractSessionToken,
  generateCsrfToken,
  revokeSessionToken,
  signSessionToken,
} from "@/lib/cms-auth";
import { enforceCsrf } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

const DEFAULT_TTL_SECONDS = 3600;

export async function POST(request: Request): Promise<Response> {
  const csrfErr = enforceCsrf(request);
  if (csrfErr) return csrfErr;

  const secret = process.env.CMS_SESSION_SECRET ?? "";
  if (!secret) {
    return Response.json({ error: "auth_not_configured" }, { status: 500 });
  }

  const session = authenticateRequest(request, secret);
  if (!session) {
    return Response.json({ error: "unauthenticated" }, { status: 401 });
  }

  const { token: oldToken } = extractSessionToken(request);
  if (oldToken) {
    revokeSessionToken(oldToken, secret);
  }

  const refreshedSession = {
    userId: session.userId,
    role: session.role,
    propertyId: session.propertyId,
    partnerId: session.partnerId,
  };
  const token = signSessionToken(refreshedSession, secret, DEFAULT_TTL_SECONDS);
  const csrfToken = generateCsrfToken();

  const headers = new Headers({ "content-type": "application/json" });
  for (const cookie of buildSessionCookieHeaders(token, csrfToken, DEFAULT_TTL_SECONDS)) {
    headers.append("set-cookie", cookie);
  }

  return new Response(JSON.stringify({ token, csrfToken, session: refreshedSession }), {
    status: 200,
    headers,
  });
}
