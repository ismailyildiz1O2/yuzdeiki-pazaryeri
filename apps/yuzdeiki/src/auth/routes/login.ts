import type { APIRoute } from "astro";
import {
	clientAddress,
	jsonError,
	loginWithPassword,
	normalizeEmail,
	passwordError,
	readBody,
	requireDb,
	type EmDashLocals,
} from "../server";

export const prerender = false;

export const POST: APIRoute = async ({ request, locals, session }) => {
	const db = requireDb(locals as EmDashLocals);
	if (db instanceof Response) return db;
	if (!session) return jsonError("Oturum başlatılamadı", 500);
	const body = await readBody(request);
	const email = normalizeEmail(body.email);
	const password = String(body.password ?? "");
	if (!email.includes("@") || passwordError(password)) {
		return jsonError("E-posta veya şifre hatalı", 401);
	}
	return loginWithPassword(db, session, email, password, clientAddress(request));
};
