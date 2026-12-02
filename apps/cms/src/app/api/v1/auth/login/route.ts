import {
  authenticateStaffCredentials,
  buildSessionCookieHeaders,
  ensureDefaultDevStaffUsers,
  generateCsrfToken,
  signSessionToken,
} from "@/lib/cms-auth";
import { readJsonBody } from "@/lib/route-helpers";

export const dynamic = "force-dynamic";

const DEFAULT_TTL_SECONDS = 3600;

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.CMS_SESSION_SECRET ?? "";
  if (!secret) {
    return Response.json({ error: "auth_not_configured" }, { status: 500 });
  }

  ensureDefaultDevStaffUsers();

  const body = await readJsonBody<{ email: string; password: string }>(request);
  const email = typeof body.email === "string" ? body.email.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";

  const session = authenticateStaffCredentials(email, password);
  if (!session) {
    return Response.json({ error: "invalid_credentials" }, { status: 401 });
  }

  const token = signSessionToken(session, secret, DEFAULT_TTL_SECONDS);
  const csrfToken = generateCsrfToken();
  const headers = new Headers({ "content-type": "application/json" });
  for (const cookie of buildSessionCookieHeaders(token, csrfToken, DEFAULT_TTL_SECONDS)) {
    headers.append("set-cookie", cookie);
  }

  return new Response(JSON.stringify({ token, csrfToken, session }), {
    status: 200,
    headers,
  });
}
