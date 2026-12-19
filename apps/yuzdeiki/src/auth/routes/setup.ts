import type { APIRoute } from "astro";
import { env as cfEnv } from "cloudflare:workers";
import {
	jsonError,
	normalizeEmail,
	passwordError,
	readBody,
	requireDb,
	setupAlreadyFinished,
	setupWithPassword,
	type EmDashLocals,
} from "../server";
import { decideSetupGate, expectedSetupToken } from "../setup-guard";

export const prerender = false;

export const POST: APIRoute = async ({ request, locals, session }) => {
	const db = requireDb(locals as EmDashLocals);
	if (db instanceof Response) return db;
	if (!session) return jsonError("Oturum başlatılamadı", 500);
	if (await setupAlreadyFinished(db)) return jsonError("Kurulum zaten tamamlanmış", 409);
	const body = await readBody(request);
	const runtimeToken = (cfEnv as unknown as { ADMIN_SETUP_TOKEN?: string }).ADMIN_SETUP_TOKEN;
	const decision = decideSetupGate({
		provided: String(body.setupToken ?? ""),
		expected: expectedSetupToken(runtimeToken),
		setupComplete: false,
	});
	if (decision === 403) return jsonError("Kurulum kodu geçersiz", 403);
	const email = normalizeEmail(body.email);
	const name = String(body.name ?? "").trim();
	const password = String(body.password ?? "");
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonError("Geçerli bir e-posta yazın", 400);
	const problem = passwordError(password);
	if (problem) return jsonError(problem, 400);
	return setupWithPassword(db, session, email, name, password);
};
