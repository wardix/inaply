import { createCmsApiHandlers, type ApiResponse } from "./cms-api-routes";
import { verifyCsrfForRequest } from "./cms-auth";
import { getCmsRepository } from "./cms-runtime";

export function getHandlers() {
  return createCmsApiHandlers(getCmsRepository());
}

export function enforceCsrf(request: Request): Response | null {
  if (!verifyCsrfForRequest(request)) {
    return Response.json({ error: "csrf_token_invalid" }, { status: 403 });
  }
  return null;
}

export async function readJsonBody<T extends Record<string, unknown>>(
  request: Request
): Promise<Partial<T>> {
  try {
    const parsed = await request.json();
    return parsed && typeof parsed === "object" ? (parsed as Partial<T>) : {};
  } catch {
    return {};
  }
}

export function toNextResponse(res: ApiResponse): Response {
  if (res.status === 302 && res.headers?.location) {
    return new Response(null, { status: 302, headers: res.headers });
  }
  return Response.json(res.body, { status: res.status, headers: res.headers });
}
