import { defineMiddleware } from "astro:middleware";
import { clientAddress, FORGOT_RESET_MESSAGE } from "./auth/server";

const APPLY = "/_emdash/api/plugins/dashcommerce/vendor/apply";
const LOGIN = "/_emdash/api/plugins/dashcommerce/vendor/login";
const FORGOT = "/_emdash/api/auth/password/forgot";

interface BurstLimiter {
	limit: (options: { key: string }) => Promise<{ success: boolean }>;
}

function burstLimiter(locals: unknown): BurstLimiter | null {
	const env = (locals as { runtime?: { env?: { YUZDEIKI_FORM_LIMIT?: BurstLimiter } } }).runtime?.env;
	const limiter = env?.YUZDEIKI_FORM_LIMIT;
	if (!limiter || typeof limiter.limit !== "function") return null;
	return limiter;
}

/** Short burst gate. The hourly and 15-minute counters live in the route handlers. */
export const onRequest = defineMiddleware(async (context, next) => {
	if (context.request.method !== "POST") return next();
	const path = context.url.pathname;
	if (path !== APPLY && path !== LOGIN && path !== FORGOT) return next();
	const limiter = burstLimiter(context.locals);
	if (!limiter) return next();
	const result = await limiter.limit({ key: `${path}:${clientAddress(context.request)}` });
	if (result.success !== false) return next();
	if (path === FORGOT) {
		return Response.json({
			success: true,
			data: { success: true, message: FORGOT_RESET_MESSAGE },
		});
	}
	return Response.json({ error: "Çok fazla istek. Biraz sonra yeniden deneyin." }, { status: 429 });
});
