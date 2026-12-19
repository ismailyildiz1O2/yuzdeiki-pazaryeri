import { defineMiddleware } from "astro:middleware";
import { env as cfEnv } from "cloudflare:workers";
import { clientAddress, FORGOT_RESET_MESSAGE, requireDb, setupAlreadyFinished, type EmDashLocals } from "./auth/server";
import { SETUP_COOKIE, decideSetupGate, expectedSetupToken, isEmDashSetupPath } from "./auth/setup-guard";
import { canonicalRedirect } from "./lib/canonical-redirect";

const APPLY = "/_emdash/api/plugins/dashcommerce/vendor/apply";
const LOGIN = "/_emdash/api/plugins/dashcommerce/vendor/login";
const FORGOT = "/_emdash/api/auth/password/forgot";

interface BurstLimiter {
	limit: (options: { key: string }) => Promise<{ success: boolean }>;
}

function burstLimiter(locals: unknown): BurstLimiter | null {
	const env = cfEnv as unknown as { YUZDEIKI_FORM_LIMIT?: BurstLimiter };
	const limiter = env?.YUZDEIKI_FORM_LIMIT;
	if (!limiter || typeof limiter.limit !== "function") return null;
	return limiter;
}

function tokenFrom(context: {
	request: Request;
	url: URL;
	cookies: { get: (name: string) => { value?: string } | undefined };
}): string {
	const header = context.request.headers.get("x-admin-setup-token")?.trim();
	if (header) return header;
	const query = context.url.searchParams.get("kurulum")?.trim();
	if (query) return query;
	return context.cookies.get(SETUP_COOKIE)?.value?.trim() ?? "";
}

async function gateSetup(context: Parameters<NonNullable<typeof onRequest>>[0]): Promise<Response | null> {
	const path = context.url.pathname;
	if (!isEmDashSetupPath(path)) return null;
	const locals = context.locals as EmDashLocals;
	const db = requireDb(locals);
	const setupComplete = db instanceof Response ? false : await setupAlreadyFinished(db);
	const decision = decideSetupGate({
		provided: tokenFrom(context),
		expected: expectedSetupToken((cfEnv as unknown as { ADMIN_SETUP_TOKEN?: string }).ADMIN_SETUP_TOKEN),
		setupComplete,
	});
	const query = context.url.searchParams.get("kurulum")?.trim() ?? "";
	if (decision === 200 && query && context.request.method === "GET") {
		const clean = new URL(context.url);
		clean.searchParams.delete("kurulum");
		const headers = new Headers({ location: `${clean.pathname}${clean.search}` });
		headers.append(
			"set-cookie",
			`${SETUP_COOKIE}=${encodeURIComponent(query)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=3600`,
		);
		return new Response(null, { status: 302, headers });
	}
	if (decision === 200) return null;
	const message = decision === 409 ? "Kurulum zaten tamamlanmış" : "Kurulum kodu geçersiz";
	if (path.startsWith("/_emdash/api/")) {
		return Response.json(
			{ success: false, error: { code: decision === 409 ? "CONFLICT" : "FORBIDDEN", message } },
			{ status: decision },
		);
	}
	return new Response(message, { status: decision, headers: { "content-type": "text/plain; charset=utf-8" } });
}

/** Short burst gate. The hourly and 15-minute counters live in the route handlers. */
export const onRequest = defineMiddleware(async (context, next) => {
	const redirect = canonicalRedirect(context.request, context.url);
	if (redirect) return redirect;
	const blocked = await gateSetup(context);
	if (blocked) return blocked;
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
