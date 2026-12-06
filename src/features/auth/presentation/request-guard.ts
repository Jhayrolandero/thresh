/** The domain a request is for: the host the page talks to (no scheme). */
export function requestDomain(request: Request): string {
  return request.headers.get("host") ?? new URL(request.url).host;
}

/**
 * Only this site's own pages may call a route that writes (or makes a guest): a browser always sends Origin on a cross-site
 * POST, so a form or script on another site is refused (CSRF, login CSRF and a forged first message that would replace the
 * visitor's guest cookie). A missing Origin is refused too.
 */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host === requestDomain(request);
  } catch {
    return false;
  }
}

/** A plain HTML form can only send text/plain, form-urlencoded or multipart: a JSON body means a script of ours (or one that passed the CORS check). */
export function isJsonRequest(request: Request): boolean {
  return (request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json");
}
