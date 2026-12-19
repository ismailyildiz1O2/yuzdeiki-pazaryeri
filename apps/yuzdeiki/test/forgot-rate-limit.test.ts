import { beforeEach, describe, expect, it, mock } from "bun:test";
import { decideSetupGate, isEmDashSetupPath } from "../src/auth/setup-guard";

const attempts = new Map<string, unknown>();
const resets = new Map<string, { expiresAt: number; email?: string; userId?: string }>();
const credentials = new Map<string, unknown>();
const sent: string[] = [];
let createFirstAdminImpl: () => Promise<{ id: string } | null> = async () => null;
let adminCreates = 0;

// bun test cannot resolve the Workers runtime module; routes read bindings from it.
mock.module("cloudflare:workers", () => ({ env: process.env }));

mock.module("emdash/api/route-utils", () => ({
	apiError: (code: string, message: string, status: number) =>
		Response.json({ success: false, error: { code, message } }, { status }),
	apiSuccess: (data: unknown) => Response.json({ success: true, data }),
	createFirstAdmin: async () => {
		adminCreates += 1;
		return createFirstAdminImpl();
	},
	finalizeSetup: async () => {},
	getAuthProviderStorage: () => ({
		credentials: {
			get: async (id: string) => credentials.get(id) ?? null,
			put: async (id: string, value: unknown) => {
				credentials.set(id, value);
			},
		},
		attempts: {
			get: async (id: string) => attempts.get(id) ?? null,
			put: async (id: string, value: unknown) => {
				attempts.set(id, value);
			},
		},
		resets: {
			get: async (id: string) => resets.get(id) ?? null,
			put: async (id: string, value: { expiresAt: number }) => {
				resets.set(id, value);
			},
			delete: async (id: string) => resets.delete(id),
			query: async () => ({
				items: [...resets.entries()].map(([id, data]) => ({ id, data })),
			}),
		},
	}),
}));

const { requestReset } = await import("../src/auth/server.ts");
const { POST: setupPost } = await import("../src/auth/routes/setup.ts");

const email = "yonetici@example.com";
const db = {
	selectFrom: () => ({
		select: () => ({
			where: () => ({
				limit: () => ({
					executeTakeFirst: async () => ({ id: "user-1", email }),
				}),
			}),
		}),
	}),
};

function mailer() {
	return {
		isAvailable: () => true,
		send: async (message: { to: string }) => {
			sent.push(message.to);
		},
	};
}

describe("password reset requests", () => {
	beforeEach(() => {
		attempts.clear();
		resets.clear();
		credentials.clear();
		sent.length = 0;
		credentials.set(email, { userId: "user-1" });
		resets.set("expired-token", { userId: "user-1", email, expiresAt: Date.now() - 1000 });
	});

	it("sends no second email for the same address within 15 minutes", async () => {
		const first = await requestReset(db as never, mailer(), email, "https://yuzdeiki.com", "203.0.113.8");
		const second = await requestReset(db as never, mailer(), email, "https://yuzdeiki.com", "203.0.113.8");
		expect(first.status).toBe(200);
		expect(second.status).toBe(200);
		expect(sent).toEqual([email]);
		expect(resets.has("expired-token")).toBe(false);
		const body = (await second.json()) as { data?: { message?: string } };
		expect(body.data?.message).toBe("Hesap varsa sıfırlama bağlantısı gönderildi.");
	});
});

describe("first admin setup token", () => {
	let users = 0;
	const previous = process.env.ADMIN_SETUP_TOKEN;

	beforeEach(() => {
		adminCreates = 0;
		users = 0;
		createFirstAdminImpl = async () => {
			if (users > 0) return null;
			users += 1;
			return { id: "admin-1" };
		};
		process.env.ADMIN_SETUP_TOKEN = "kurulum-kodu";
	});

	it("refuses a missing or wrong token, creates the admin once, then returns 409", async () => {
		const db = {
			selectFrom: (table: string) => ({
				select: (cols?: unknown) => {
					if (typeof cols === "function") {
						cols({ fn: { countAll: () => ({ as: () => "count" }) } });
					}
					return {
						executeTakeFirst: async () => (table === "users" ? { count: users } : undefined),
						where: () => ({
							executeTakeFirst: async () => undefined,
							limit: () => ({ executeTakeFirst: async () => undefined }),
						}),
					};
				},
			}),
			updateTable: () => ({
				set: () => ({ where: () => ({ execute: async () => {} }) }),
			}),
		};
		const call = (setupToken?: string) =>
			setupPost({
				request: new Request("http://localhost/_emdash/api/auth/password/setup", {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify({
						email: "yonetici@example.com",
						name: "Yönetici",
						password: "en-az-sekiz",
						...(setupToken === undefined ? {} : { setupToken }),
					}),
				}),
				locals: { emdash: { db } },
				session: { regenerate: async () => {}, set: () => {} },
			} as never);

		delete process.env.ADMIN_SETUP_TOKEN;
		expect((await call("kurulum-kodu")).status).toBe(403);
		process.env.ADMIN_SETUP_TOKEN = "kurulum-kodu";
		expect((await call()).status).toBe(403);
		expect((await call("yanlis")).status).toBe(403);
		expect(adminCreates).toBe(0);
		expect((await call("kurulum-kodu")).status).toBe(200);
		expect(adminCreates).toBe(1);
		expect((await call("kurulum-kodu")).status).toBe(409);
		expect((await call()).status).toBe(409);
		expect(adminCreates).toBe(1);
		if (previous === undefined) delete process.env.ADMIN_SETUP_TOKEN;
		else process.env.ADMIN_SETUP_TOKEN = previous;
	});

	it("gates EmDash setup pages and returns 409 once setup is complete", () => {
		expect(isEmDashSetupPath("/_emdash/admin/setup")).toBe(true);
		expect(isEmDashSetupPath("/_emdash/api/setup")).toBe(true);
		expect(isEmDashSetupPath("/_emdash/api/setup/admin")).toBe(true);
		expect(isEmDashSetupPath("/_emdash/api/setup/admin/verify")).toBe(true);
		expect(isEmDashSetupPath("/_emdash/api/setup/dev-bypass")).toBe(true);
		expect(isEmDashSetupPath("/_emdash/api/auth/passkey/options")).toBe(false);
		expect(decideSetupGate({ provided: "", expected: "kod", setupComplete: true })).toBe(409);
		expect(decideSetupGate({ provided: "kod", expected: "", setupComplete: false })).toBe(403);
		expect(decideSetupGate({ provided: "kod", expected: "kod", setupComplete: false })).toBe(200);
	});
});
