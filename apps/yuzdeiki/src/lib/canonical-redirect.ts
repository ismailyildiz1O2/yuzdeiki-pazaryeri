/**
 * Canonical host redirects for the live site.
 *
 * - https://www.yuzdeiki.com/...  -> 301 https://yuzdeiki.com/...
 * - http://yuzdeiki.com/...       -> 301 https://yuzdeiki.com/...
 * - http://www.yuzdeiki.com/...   -> 301 https://yuzdeiki.com/...
 *
 * Only GET and HEAD are redirected, so POST bodies (PayTR notification,
 * forms) are never bounced. localhost, 127.0.0.1 and *.workers.dev are
 * never redirected. The target is always https on the apex host, which is
 * never redirected again, so there is no loop.
 */
export const CANONICAL_HOST = "yuzdeiki.com";

export function canonicalRedirect(request: Request, url: URL): Response | null {
	const method = request.method.toUpperCase();
	if (method !== "GET" && method !== "HEAD") return null;

	const host = (request.headers.get("host") ?? url.hostname).split(":")[0].toLowerCase();
	const isApex = host === CANONICAL_HOST;
	const isWww = host === `www.${CANONICAL_HOST}`;
	if (!isApex && !isWww) return null;

	// Behind Cloudflare the visitor scheme is in the URL; X-Forwarded-Proto is
	// checked as well. Only an explicit "http" counts, so https never redirects.
	const forwarded = request.headers.get("x-forwarded-proto")?.split(",")[0].trim().toLowerCase();
	const isHttp = url.protocol === "http:" || forwarded === "http";

	if (!isWww && !isHttp) return null;

	const target = `https://${CANONICAL_HOST}${url.pathname}${url.search}`;
	return new Response(null, {
		status: 301,
		headers: { location: target, "cache-control": "no-store" },
	});
}
