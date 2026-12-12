import type { APIRoute } from "astro";
import { jsonError, passwordError, readBody, requireDb, resetWithToken, type EmDashLocals } from "../server";

export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
	const db = requireDb(locals as EmDashLocals);
	if (db instanceof Response) return db;
	const body = await readBody(request);
	const token = String(body.token ?? "").trim();
	const password = String(body.password ?? "");
	if (!/^[0-9a-f]{64}$/.test(token)) return jsonError("Bağlantı geçersiz veya süresi dolmuş", 400);
	const problem = passwordError(password);
	if (problem) return jsonError(problem, 400);
	return resetWithToken(db, token, password);
};
