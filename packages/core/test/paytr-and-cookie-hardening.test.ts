import { afterEach, describe, expect, it } from "bun:test";
import type { PluginContext, RouteContext } from "emdash";
import { timingSafeEqualBytes } from "../src/auth/password";
import { hashPassword } from "../src/auth/password";
import { paytrCallbackHashSource, paytrHmacBase64 } from "../src/payment-provider/paytr";
import { paytrCallbackRoutes, paytrNotificationHashMatches } from "../src/routes/paytr-callback";
import { vendorPortalRoutes } from "../src/routes/vendor-portal";
import type { Vendor } from "../src/types";

const PAYTR_ENV = ["PAYTR_MERCHANT_ID", "PAYTR_MERCHANT_KEY", "PAYTR_MERCHANT_SALT"] as const;
const saved = new Map<string, string | undefined>();

afterEach(() => {
	for (const key of PAYTR_ENV) {
		const value = saved.get(key);
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	saved.clear();
});

describe("PayTR callback hash", () => {
	it("compares the notification hash in constant time", () => {
		const pairs = [
			["abc", "abc"],
			["abc", "abd"],
			["abc", "ab"],
			["", ""],
		] as const;
		for (const [left, right] of pairs) {
			expect(paytrNotificationHashMatches(left, right)).toBe(
				timingSafeEqualBytes(new TextEncoder().encode(left), new TextEncoder().encode(right)),
			);
		}
	});

	it("rejects a callback whose hash does not match", async () => {
		for (const key of PAYTR_ENV) saved.set(key, process.env[key]);
		process.env.PAYTR_MERCHANT_ID = "100001";
		process.env.PAYTR_MERCHANT_KEY = "test-key";
		process.env.PAYTR_MERCHANT_SALT = "test-salt";
		const fields = {
			merchant_oid: "order1",
			status: "success",
			total_amount: "100",
		};
		const expected = await paytrHmacBase64(
			"test-key",
			paytrCallbackHashSource({
				merchantOid: fields.merchant_oid,
				merchantSalt: "test-salt",
				status: fields.status,
				totalAmount: fields.total_amount,
			}),
		);
		const ctx = {
			kv: { get: async () => null },
			log: { warn() {}, error() {}, info() {}, debug() {} },
		} as unknown as PluginContext;
		const post = (hash: string) =>
			paytrCallbackRoutes["checkout/paytr-callback"].handler(
				{
					input: new URLSearchParams({ ...fields, hash }).toString(),
					request: new Request("http://localhost/paytr", { method: "POST" }),
				} as RouteContext,
				ctx,
			);
		expect((await post(`${expected}x`)).status).toBe(400);
		expect((await post(expected.slice(0, -1))).status).toBe(400);
		expect((await post(expected)).status).not.toBe(400);
	});
});

describe("vendor session cookie", () => {
	it("sets the Secure flag", async () => {
		const password = "dogru-sifre-1";
		const hashed = await hashPassword(password);
		const vendor: Vendor = {
			id: "ven_1",
			name: "Satıcı",
			email: "satici@example.com",
			onboardingStatus: "active",
			platformFeePercent: 10,
			detailsSubmitted: true,
			chargesEnabled: true,
			payoutsEnabled: true,
			createdAt: "2026-01-01T00:00:00.000Z",
			updatedAt: "2026-01-01T00:00:00.000Z",
		};
		const kv = new Map<string, unknown>([[`vendorAuth:${vendor.id}`, { salt: hashed.salt, hash: hashed.hash }]]);
		const ctx = {
			kv: {
				get: async (key: string) => kv.get(key) ?? null,
				set: async (key: string, value: unknown) => {
					kv.set(key, value);
				},
			},
			storage: {
				vendors: {
					query: async () => ({ items: [{ id: vendor.id, data: vendor }] }),
				},
			},
			log: { warn() {}, error() {}, info() {}, debug() {} },
		} as unknown as PluginContext;
		const response = await vendorPortalRoutes["vendor/login"].handler(
			{
				input: { email: vendor.email, password },
				request: new Request("http://localhost/vendor/login", {
					method: "POST",
					headers: { "cf-connecting-ip": "203.0.113.4" },
				}),
			} as RouteContext,
			ctx,
		);
		expect(response.status).toBe(200);
		expect(response.headers.get("set-cookie") ?? "").toContain("Secure");
	});
});
