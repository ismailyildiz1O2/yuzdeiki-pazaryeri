import { describe, expect, it } from "bun:test";
import type { PluginContext, RouteContext } from "emdash";
import { vendorPortalRoutes } from "../src/routes/vendor-portal";

function memoryKv() {
	const rows = new Map<string, unknown>();
	return {
		async get<T>(key: string): Promise<T | null> {
			return (rows.get(key) as T | undefined) ?? null;
		},
		async set(key: string, value: unknown) {
			rows.set(key, value);
		},
		async delete(key: string) {
			return rows.delete(key);
		},
		async getVersioned() {
			return null;
		},
		async compareAndSet() {
			return { applied: false };
		},
		async list() {
			return [];
		},
	};
}

function applyCtx() {
	let writes = 0;
	const ctx = {
		kv: memoryKv(),
		storage: {
			vendors: {
				query: async () => ({ items: [] }),
				put: async () => {
					writes += 1;
				},
			},
		},
		log: { warn() {}, error() {}, info() {}, debug() {} },
	} as unknown as PluginContext;
	return { ctx, writes: () => writes };
}

function request(ip: string): Request {
	return new Request("http://localhost/vendor/apply", {
		method: "POST",
		headers: { "cf-connecting-ip": ip },
	});
}

const body = {
	name: "Satıcı",
	email: "yeni@example.com",
	password: "en-az-sekiz",
};

describe("public vendor forms", () => {
	it("rejects the 4th vendor application from one IP within an hour and writes no vendor", async () => {
		const { ctx, writes } = applyCtx();
		const route = vendorPortalRoutes["vendor/apply"];
		const statuses: number[] = [];
		for (let i = 0; i < 4; i++) {
			const response = await route.handler(
				{ input: { ...body, email: `yeni${i}@example.com` }, request: request("203.0.113.9") } as RouteContext,
				ctx,
			);
			statuses.push(response.status);
		}
		expect(statuses).toEqual([201, 201, 201, 429]);
		expect(writes()).toBe(3);
	});

	it("rejects an oversized application field before writing a vendor", async () => {
		const { ctx, writes } = applyCtx();
		const response = await vendorPortalRoutes["vendor/apply"].handler(
			{
				input: { ...body, name: "a".repeat(201) },
				request: request("203.0.113.10"),
			} as RouteContext,
			ctx,
		);
		expect(response.status).toBe(400);
		expect(writes()).toBe(0);
	});

	it("locks vendor login for an IP before another password check", async () => {
		let queries = 0;
		const ctx = {
			kv: memoryKv(),
			storage: {
				vendors: {
					query: async () => {
						queries += 1;
						return { items: [] };
					},
				},
			},
			log: { warn() {}, error() {}, info() {}, debug() {} },
		} as unknown as PluginContext;
		const route = vendorPortalRoutes["vendor/login"];
		const attempt = (email: string) =>
			route.handler(
				{
					input: { email, password: "yanlis-sifre" },
					request: new Request("http://localhost/vendor/login", {
						method: "POST",
						headers: { "cf-connecting-ip": "203.0.113.20" },
					}),
				} as RouteContext,
				ctx,
			);
		for (let i = 0; i < 5; i++) {
			const response = await attempt(`kisi${i}@example.com`);
			expect(response.status).toBe(i === 4 ? 429 : 401);
		}
		const blocked = await attempt("baska@example.com");
		expect(blocked.status).toBe(429);
		expect(queries).toBe(5);
	});
});
