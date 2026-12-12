import type { APIRoute } from "astro";
import { getPublicOrigin } from "emdash/api/route-utils";
import {
	clientAddress,
	jsonError,
	normalizeEmail,
	readBody,
	requestReset,
	requireDb,
	type EmDashLocals,
} from "../server";

export const prerender = false;

export const POST: APIRoute = async ({ request, locals, url }) => {
	const store = locals as EmDashLocals;
	const db = requireDb(store);
	if (db instanceof Response) return db;
	const body = await readBody(request);
	const email = normalizeEmail(body.email);
	if (!email.includes("@")) return jsonError("Geçerli bir e-posta yazın", 400);
	const origin = getPublicOrigin(url, store.emdash?.config);
	return requestReset(db, store.emdash?.email, email, origin, clientAddress(request));
};
