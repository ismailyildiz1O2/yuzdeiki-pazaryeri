import type { APIRoute } from "astro";
import {
	jsonError,
	normalizeEmail,
	passwordError,
	readBody,
	requireDb,
	setupWithPassword,
	type EmDashLocals,
} from "../server";

export const prerender = false;

export const POST: APIRoute = async ({ request, locals, session }) => {
	const db = requireDb(locals as EmDashLocals);
	if (db instanceof Response) return db;
	if (!session) return jsonError("Oturum başlatılamadı", 500);
	const body = await readBody(request);
	const email = normalizeEmail(body.email);
	const name = String(body.name ?? "").trim();
	const password = String(body.password ?? "");
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonError("Geçerli bir e-posta yazın", 400);
	const problem = passwordError(password);
	if (problem) return jsonError(problem, 400);
	return setupWithPassword(db, session, email, name, password);
};
