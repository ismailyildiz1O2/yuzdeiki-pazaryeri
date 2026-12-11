import type { APIRoute } from "astro";
import { jsonError, passwordError, readBody, requireDb, changePassword, type EmDashLocals } from "../server";

export const prerender = false;

export const POST: APIRoute = async ({ request, locals }) => {
	const store = locals as EmDashLocals;
	const db = requireDb(store);
	if (db instanceof Response) return db;
	if (!store.user?.id || !store.user.email) return jsonError("Giriş gerekli", 401);
	const body = await readBody(request);
	const currentPassword = String(body.currentPassword ?? "");
	const nextPassword = String(body.nextPassword ?? "");
	const problem = passwordError(nextPassword);
	if (problem) return jsonError(problem, 400);
	return changePassword(db, { id: store.user.id, email: store.user.email }, currentPassword, nextPassword);
};
