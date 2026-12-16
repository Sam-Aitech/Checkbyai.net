import type { RequestHandler } from "express";
import { getAppUrl } from "../utils/appUrl";

const PLACEHOLDER_ORIGIN = "https://local.invalid";
const SAFE_SEGMENT = /^[A-Za-z0-9._~%!$&'()*+,;=:@-]+$/;

/**
 * One trailing-slash rule for the whole site: no trailing slash (root excepted), which is what every
 * canonical tag and sitemap URL already uses. `/pricing/` therefore 301s to `/pricing` instead of
 * serving a second indexable URL.
 *
 * Only GET/HEAD page-style paths are touched: the API, anything with a file extension, and Vite's dev
 * server requests are left alone. The redirect targets the canonical origin and refuses protocol-relative paths
 * (`//host/`) and backslash variants (`/\\host/`), so it cannot be turned into an open redirect.
 */
export function createTrailingSlashRedirect(getBase: () => string = getAppUrl): RequestHandler {
  return (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    if (process.env.NODE_ENV === "development") return next();

    const queryStart = req.originalUrl.indexOf("?");
    const rawPath = queryStart === -1 ? req.originalUrl : req.originalUrl.slice(0, queryStart);
    const search = queryStart === -1 ? "" : req.originalUrl.slice(queryStart);

    if (rawPath.length <= 1 || !rawPath.endsWith("/")) return next();
    if (rawPath === "/api" || rawPath.startsWith("/api/")) return next();

    // Resolve through the WHATWG URL parser, which (like browsers) treats "\" as "/". Anything that
    // would leave the placeholder origin ("//host/", "/\\host/", "/\t/host/") is not a local path.
    let parsed: URL;
    try {
      parsed = new URL(rawPath, PLACEHOLDER_ORIGIN);
    } catch {
      return next();
    }
    if (parsed.origin !== PLACEHOLDER_ORIGIN) return next();

    // Rebuild the path from allow-listed segments only, so no raw request string reaches the redirect.
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length === 0 || !segments.every((segment) => SAFE_SEGMENT.test(segment))) return next();
    if (segments.at(-1)?.includes(".")) return next();

    // Like wwwRedirect: the destination is always built on the configured canonical origin, with only
    // the validated path and a re-serialised query carried over, so the Host header never decides where we redirect.
    const target = new URL(getBase());
    target.pathname = `/${segments.join("/")}`;
    target.search = new URLSearchParams(search).toString();
    return res.redirect(301, target.toString());
  };
}
