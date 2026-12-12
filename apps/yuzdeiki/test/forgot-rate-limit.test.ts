import { beforeEach, describe, expect, it, mock } from "bun:test";

const attempts = new Map<string, unknown>();
const resets = new Map<string, { expiresAt: number; email?: string; userId?: string }>();
const credentials = new Map<string, unknown>();
const sent: string[] = [];

mock.module("emdash/api/route-utils", () => ({
	apiError: (code: string, message: string, status: number) =>
		Response.json({ success: false, error: { code, message } }, { status }),
	apiSuccess: (data: unknown) => Response.json({ success: true, data }),
	createFirstAdmin: async () => null,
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
