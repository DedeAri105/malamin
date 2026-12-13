import type { FastifyReply, FastifyRequest } from "fastify";

export const SESSION_COOKIE_NAME = "malamin_session";

/**
 * Browser session transport.
 *
 * The opaque Bearer token stays the API contract (Mobile/CLI/tests use it), but the
 * Web client also receives it as an HttpOnly cookie so a page reload keeps the session
 * instead of forcing the user to re-enter the PIN. The token is never exposed to
 * JavaScript through storage APIs; `SameSite=Strict` keeps it off cross-site requests.
 *
 * `Secure` is opt-in for HTTPS deployments. Plain HTTP stays available for LAN
 * development, but public deployment must terminate TLS and enable it.
 */
export function setSessionCookie(
  reply: FastifyReply,
  token: string,
  expiresAt: string,
  secure = false
): void {
  const maxAgeSeconds = Math.max(
    0,
    Math.floor((Date.parse(expiresAt) - Date.now()) / 1000)
  );
  const secureFlag = secure ? "; Secure" : "";
  reply.header(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Strict${secureFlag}; Max-Age=${maxAgeSeconds}`
  );
}

export function clearSessionCookie(reply: FastifyReply, secure = false): void {
  const secureFlag = secure ? "; Secure" : "";
  reply.header(
    "Set-Cookie",
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Strict${secureFlag}; Max-Age=0`
  );
}

export function readSessionCookie(request: FastifyRequest): string | null {
  const header = request.headers.cookie;
  if (typeof header !== "string") return null;

  for (const part of header.split(";")) {
    const trimmed = part.trim();
    const separator = trimmed.indexOf("=");
    if (separator <= 0) continue;
    if (trimmed.slice(0, separator) === SESSION_COOKIE_NAME) {
      const value = trimmed.slice(separator + 1);
      return value.length > 0 ? value : null;
    }
  }
  return null;
}

/**
 * Cookie-authenticated mutations must come from this origin. `SameSite=Strict` already
 * blocks cross-site sends; this rejects the residual cases a browser still forwards.
 * Browsers send `Sec-Fetch-Site`; older ones only send `Origin`, so both are checked.
 */
export function isCrossSiteRequest(request: FastifyRequest): boolean {
  const fetchSite = request.headers["sec-fetch-site"];
  if (typeof fetchSite === "string") return fetchSite === "cross-site";

  const origin = request.headers.origin;
  if (origin === undefined) return false;
  if (origin === "null") return true;
  try {
    return new URL(origin).host !== request.headers.host;
  } catch {
    return true;
  }
}
