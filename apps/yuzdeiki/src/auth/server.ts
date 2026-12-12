/**
 * Admin password accounts on EmDash's session.
 *
 * Credentials live in `_plugin_storage` under `auth:password`, which already
 * exists after EmDash's first-request migrations. No extra table is required.
 */

import {
	assessLockout,
	dummyPasswordHash,
	emptyLockout,
	hashPassword,
	recordAttempt,
	verifyPassword,
	type LockoutState,
} from "@dashcommerce/core";
import {
	apiError,
	apiSuccess,
	createFirstAdmin,
	finalizeSetup,
	getAuthProviderStorage,
} from "emdash/api/route-utils";
export const PASSWORD_PROVIDER_ID = "password";

const STORAGE = {
	credentials: { indexes: [] as string[] },
	attempts: { indexes: [] as string[] },
	resets: { indexes: [] as string[] },
};

const RESET_TTL_MS = 30 * 60 * 1000;
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 200;
const FORGOT_IP_LIMIT = 5;
const FORGOT_IP_WINDOW_MS = 60 * 60 * 1000;
const FORGOT_EMAIL_WINDOW_MS = 15 * 60 * 1000;

export const FORGOT_RESET_MESSAGE = "Hesap varsa sıfırlama bağlantısı gönderildi.";

export interface CredentialRecord {
	userId: string;
	email: string;
	salt: string;
	hash: string;
	iterations: number;
	failed: number;
	lockedUntil: number | null;
}

interface ResetRecord {
	userId: string;
	email: string;
	expiresAt: number;
}

interface UserQuery {
	selectFrom: (table: "users") => {
		select: (cols: ["id", "email"]) => {
			where: (col: "email", op: "=", value: string) => {
				limit: (n: number) => { executeTakeFirst: () => Promise<{ id: string; email: string } | undefined> };
			};
		};
	};
	updateTable: (table: "users") => {
		set: (values: { last_login_at: string }) => {
			where: (col: "id", op: "=", value: string) => { execute: () => Promise<unknown> };
		};
	};
}

interface EmDashLocals {
	user?: { id: string; email: string; role?: number };
	emdash?: {
		db?: UserQuery;
		email?: {
			isAvailable: () => boolean;
			send: (message: { to: string; subject: string; text: string; html?: string }, source: string) => Promise<void>;
		} | null;
		config?: { siteUrl?: string };
	};
}

type Db = UserQuery;

function storage(db: Db) {
	return getAuthProviderStorage(db as never, PASSWORD_PROVIDER_ID, STORAGE);
}

export function jsonError(message: string, status: number): Response {
	if (status === 401) return apiError("UNAUTHORIZED", message, 401);
	if (status === 403) return apiError("FORBIDDEN", message, 403);
	if (status === 409) return apiError("CONFLICT", message, 409);
	if (status === 429) return apiError("RATE_LIMITED", message, 429);
	if (status === 503) return apiError("EMAIL_NOT_CONFIGURED", message, 503);
	return apiError("BAD_REQUEST", message, status);
}

export function readBody(request: Request): Promise<Record<string, unknown>> {
	return request.json().then(
		(value) => (value && typeof value === "object" ? (value as Record<string, unknown>) : {}),
		() => ({}),
	);
}

export function normalizeEmail(value: unknown): string {
	return String(value ?? "").trim().toLowerCase();
}

export function passwordError(password: string): string | null {
	if (password.length < MIN_PASSWORD) return "Şifre en az 8 karakter olmalı";
	if (password.length > MAX_PASSWORD) return "Şifre çok uzun";
	return null;
}

export function clientAddress(request: Request): string {
	const cf = request.headers.get("cf-connecting-ip");
	if (cf) return cf;
	const forwarded = request.headers.get("x-forwarded-for");
	if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
	return "local";
}

async function sha256Hex(value: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
	return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function attemptKey(kind: "email" | "ip", value: string): string {
	return `${kind}:${value}`;
}

async function readLock(db: Db, id: string): Promise<LockoutState> {
	const row = await storage(db).attempts.get(id);
	if (!row || typeof row !== "object") return emptyLockout();
	const data = row as Partial<LockoutState>;
	return {
		failed: typeof data.failed === "number" ? data.failed : 0,
		lockedUntil: typeof data.lockedUntil === "number" ? data.lockedUntil : null,
	};
}

async function writeLock(db: Db, id: string, state: LockoutState): Promise<void> {
	await storage(db).attempts.put(id, state);
}

async function currentLock(db: Db, id: string, now: number): Promise<{ locked: boolean; state: LockoutState }> {
	const assessed = assessLockout(await readLock(db, id), now);
	if (!assessed.locked && assessed.state.failed === 0 && assessed.state.lockedUntil == null) {
		const previous = await readLock(db, id);
		if (previous.lockedUntil != null || previous.failed !== 0) {
			await writeLock(db, id, assessed.state);
		}
	}
	return assessed;
}

export async function lockedResponse(db: Db, email: string, ip: string): Promise<Response | null> {
	const now = Date.now();
	const emailLock = await currentLock(db, attemptKey("email", email), now);
	const ipLock = await currentLock(db, attemptKey("ip", ip), now);
	if (emailLock.locked || ipLock.locked) {
		return jsonError("Çok fazla deneme. 15 dakika sonra yeniden deneyin.", 429);
	}
	return null;
}

async function noteAttempt(db: Db, email: string, ip: string, success: boolean): Promise<LockoutState> {
	const now = Date.now();
	const emailNext = recordAttempt(assessLockout(await readLock(db, attemptKey("email", email)), now).state, now, success);
	const ipNext = recordAttempt(assessLockout(await readLock(db, attemptKey("ip", ip)), now).state, now, success);
	await writeLock(db, attemptKey("email", email), emailNext);
	await writeLock(db, attemptKey("ip", ip), ipNext);
	return emailNext;
}

export async function findUserByEmail(db: Db, email: string): Promise<{ id: string; email: string } | null> {
	const row = await db
		.selectFrom("users")
		.select(["id", "email"])
		.where("email", "=", email)
		.limit(1)
		.executeTakeFirst();
	return row ?? null;
}

async function startSession(
	db: Db,
	session: { regenerate: () => Promise<void>; set: (key: "user", value: { id: string }) => void },
	userId: string,
): Promise<void> {
	const now = new Date().toISOString();
	try {
		await db.updateTable("users").set({ last_login_at: now }).where("id", "=", userId).execute();
	} catch {
		// Older local databases may not have the column yet. The session still starts.
	}
	await session.regenerate();
	session.set("user", { id: userId });
}

export async function loginWithPassword(
	db: Db,
	session: { regenerate: () => Promise<void>; set: (key: "user", value: { id: string }) => void },
	email: string,
	password: string,
	ip: string,
): Promise<Response> {
	const blocked = await lockedResponse(db, email, ip);
	if (blocked) return blocked;
	const user = await findUserByEmail(db, email);
	const stored = user ? ((await storage(db).credentials.get(email)) as CredentialRecord | null) : null;
	const dummy = await dummyPasswordHash();
	const ok = await verifyPassword(password, stored?.salt ?? dummy.salt, stored?.hash ?? dummy.hash);
	const signedIn = ok && !!stored && !!user && stored.userId === user.id;
	const next = await noteAttempt(db, email, ip, signedIn);
	if (!signedIn || !user) {
		const locked = next.lockedUntil != null && Date.now() < next.lockedUntil;
		return jsonError(
			locked ? "Çok fazla deneme. 15 dakika sonra yeniden deneyin." : "E-posta veya şifre hatalı",
			locked ? 429 : 401,
		);
	}
	await startSession(db, session, user.id);
	return apiSuccess({ success: true });
}

export async function setupAlreadyFinished(db: Db): Promise<boolean> {
	try {
		const counted = await (
			db as unknown as {
				selectFrom: (table: "users") => {
					select: (cols: (eb: { fn: { countAll: () => { as: (name: string) => unknown } } }) => unknown) => {
						executeTakeFirst: () => Promise<{ count?: number | string } | undefined>;
					};
				};
			}
		)
			.selectFrom("users")
			.select((eb) => eb.fn.countAll().as("count"))
			.executeTakeFirst();
		if (Number(counted?.count ?? 0) > 0) return true;
	} catch {
		// The users table is created on the first request. Until then, nobody is an admin.
	}
	try {
		const row = await (
			db as unknown as {
				selectFrom: (table: "options") => {
					select: (cols: ["value"]) => {
						where: (col: "name", op: "=", value: string) => {
							executeTakeFirst: () => Promise<{ value: string } | undefined>;
						};
					};
				};
			}
		)
			.selectFrom("options")
			.select(["value"])
			.where("name", "=", "emdash:setup_complete")
			.executeTakeFirst();
		if (!row) return false;
		const parsed = JSON.parse(row.value);
		return parsed === true || parsed === "true";
	} catch {
		return false;
	}
}

export async function setupWithPassword(
	db: Db,
	session: { regenerate: () => Promise<void>; set: (key: "user", value: { id: string }) => void },
	email: string,
	name: string,
	password: string,
): Promise<Response> {
	const admin = await createFirstAdmin(db as never, {
		email,
		name: name || null,
		emailVerified: true,
	});
	if (!admin) return jsonError("Kurulum zaten tamamlanmış", 409);
	const hashed = await hashPassword(password);
	const record: CredentialRecord = {
		userId: admin.id,
		email,
		salt: hashed.salt,
		hash: hashed.hash,
		iterations: hashed.iterations,
		failed: 0,
		lockedUntil: null,
	};
	await storage(db).credentials.put(email, record);
	await finalizeSetup(db as never);
	await startSession(db, session, admin.id);
	return apiSuccess({ success: true });
}

export async function changePassword(
	db: Db,
	user: { id: string; email: string },
	currentPassword: string,
	nextPassword: string,
): Promise<Response> {
	const email = user.email.toLowerCase();
	const stored = (await storage(db).credentials.get(email)) as CredentialRecord | null;
	if (stored) {
		const ok = await verifyPassword(currentPassword, stored.salt, stored.hash);
		if (!ok || stored.userId !== user.id) return jsonError("Mevcut şifre hatalı", 401);
	}
	const hashed = await hashPassword(nextPassword);
	const record: CredentialRecord = {
		userId: user.id,
		email,
		salt: hashed.salt,
		hash: hashed.hash,
		iterations: hashed.iterations,
		failed: 0,
		lockedUntil: null,
	};
	await storage(db).credentials.put(email, record);
	await writeLock(db, attemptKey("email", email), emptyLockout());
	return apiSuccess({ success: true, created: !stored });
}

interface WindowCounter {
	count: number;
	resetAt: number;
}

async function allowStoredWindow(
	db: Db,
	key: string,
	limit: number,
	windowMs: number,
): Promise<boolean> {
	const now = Date.now();
	const current = (await storage(db).attempts.get(key)) as WindowCounter | null;
	if (!current || typeof current.resetAt !== "number" || current.resetAt <= now) {
		await storage(db).attempts.put(key, { count: 1, resetAt: now + windowMs });
		return true;
	}
	if (current.count >= limit) return false;
	await storage(db).attempts.put(key, { count: current.count + 1, resetAt: current.resetAt });
	return true;
}

async function purgeExpiredResets(db: Db): Promise<void> {
	const now = Date.now();
	const page = await storage(db).resets.query({ limit: 200 });
	for (const row of page.items) {
		const data = row.data as Partial<ResetRecord> | null;
		if (data && typeof data.expiresAt === "number" && data.expiresAt < now) {
			await storage(db).resets.delete(row.id);
		}
	}
}

function forgotOk(): Response {
	return apiSuccess({
		success: true,
		message: FORGOT_RESET_MESSAGE,
	});
}

export async function requestReset(
	db: Db,
	emailApi: NonNullable<EmDashLocals["emdash"]>["email"],
	email: string,
	origin: string,
	ip: string,
): Promise<Response> {
	if (!emailApi?.isAvailable()) {
		return jsonError(
			"E-posta gönderimi ayarlı değil. Şifreyi DEPLOY.md içindeki D1 komutuyla sıfırlayın.",
			503,
		);
	}
	const ipAllowed = await allowStoredWindow(db, `forgotIp:${ip}`, FORGOT_IP_LIMIT, FORGOT_IP_WINDOW_MS);
	const emailAllowed = ipAllowed
		? await allowStoredWindow(db, `forgotEmail:${email}`, 1, FORGOT_EMAIL_WINDOW_MS)
		: false;
	await purgeExpiredResets(db);
	if (!ipAllowed || !emailAllowed) return forgotOk();
	const user = await findUserByEmail(db, email);
	const stored = user ? await storage(db).credentials.get(email) : null;
	if (user && stored) {
		const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
		const token = [...tokenBytes].map((b) => b.toString(16).padStart(2, "0")).join("");
		const id = await sha256Hex(token);
		const record: ResetRecord = { userId: user.id, email, expiresAt: Date.now() + RESET_TTL_MS };
		await storage(db).resets.put(id, record);
		const link = `${origin}/sifre-sifirla?token=${token}`;
		await emailApi.send(
			{
				to: email,
				subject: "Yüzde İki yönetici şifre sıfırlama",
				text: `Şifrenizi sıfırlamak için bu bağlantıyı 30 dakika içinde açın:\n${link}\n\nBu isteği siz yapmadıysanız bu iletiyi yok sayın.`,
				html: `<p>Şifrenizi sıfırlamak için bu bağlantıyı 30 dakika içinde açın:</p><p><a href="${link}">${link}</a></p><p>Bu isteği siz yapmadıysanız bu iletiyi yok sayın.</p>`,
			},
			"system",
		);
	}
	return forgotOk();
}

export async function resetWithToken(db: Db, token: string, password: string): Promise<Response> {
	const id = await sha256Hex(token);
	const stored = (await storage(db).resets.get(id)) as ResetRecord | null;
	if (!stored || stored.expiresAt < Date.now()) {
		if (stored) await storage(db).resets.delete(id);
		return jsonError("Bağlantı geçersiz veya süresi dolmuş", 400);
	}
	await storage(db).resets.delete(id);
	const hashed = await hashPassword(password);
	const record: CredentialRecord = {
		userId: stored.userId,
		email: stored.email,
		salt: hashed.salt,
		hash: hashed.hash,
		iterations: hashed.iterations,
		failed: 0,
		lockedUntil: null,
	};
	await storage(db).credentials.put(stored.email, record);
	await writeLock(db, attemptKey("email", stored.email), emptyLockout());
	return apiSuccess({ success: true });
}

export function requireDb(locals: EmDashLocals): Db | Response {
	const db = locals.emdash?.db;
	if (!db) return jsonError("Veritabanı hazır değil", 500);
	return db;
}

export type { EmDashLocals };
