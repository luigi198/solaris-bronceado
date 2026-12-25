import { safeEqual } from "@/lib/auth/digest";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { logger } from "@/lib/logger";

/** Throws when the token is not configured, so endpoints fail closed. */
export type GetToken = () => string;

const BEARER = /^Bearer (\S+)$/i;

export function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

function isAuthorized(request: Request, token: string): boolean {
  const provided = BEARER.exec(request.headers.get("authorization") ?? "")?.[1];
  return provided !== undefined && safeEqual(provided, token);
}

function errorResponse(err: unknown, operation: string): Response {
  if (err instanceof ValidationError) {
    logger.warn("blog.api.invalid", { operation, fields: Object.keys(err.fieldErrors) });
    return jsonResponse({ error: "Datos inválidos", fieldErrors: err.fieldErrors }, 422);
  }
  if (err instanceof NotFoundError) {
    logger.warn("blog.api.not_found", { operation });
    return jsonResponse({ error: err.message }, 404);
  }
  if (err instanceof ConflictError) {
    logger.warn("blog.api.conflict", { operation, field: err.field });
    return jsonResponse({ error: err.message }, 409);
  }
  logger.error("blog.api.failed", { operation, err });
  return jsonResponse({ error: "Error interno" }, 500);
}

/** Runs `handler` only for requests carrying the API token, and maps its errors to safe responses. */
export async function withApiToken(
  request: Request,
  operation: string,
  getToken: GetToken,
  handler: () => Promise<Response>,
): Promise<Response> {
  try {
    if (!isAuthorized(request, getToken())) {
      logger.warn("blog.api.unauthorized", { operation });
      return jsonResponse({ error: "No autorizado" }, 401, { "WWW-Authenticate": "Bearer" });
    }
    return await handler();
  } catch (err) {
    return errorResponse(err, operation);
  }
}
