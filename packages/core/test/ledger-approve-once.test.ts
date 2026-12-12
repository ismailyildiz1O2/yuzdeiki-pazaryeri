import { afterEach, describe, expect, it } from "bun:test";
import type { PluginContext, RouteContext } from "emdash";
import { vendorPortalRoutes } from "../src/routes/vendor-portal";
import type { VendorLedgerEntry } from "../src/vendors/ledger";
import type { Order, Vendor } from "../src/types";

const PAYTR_ENV = ["PAYTR_MERCHANT_ID", "PAYTR_MERCHANT_KEY", "PAYTR_MERCHANT_SALT"] as const;
const IYZICO_ENV = ["IYZICO_API_KEY", "IYZICO_SECRET_KEY", "IYZICO_BASE_URL"] as const;
const saved = new Map<string, string | undefined>();

function remember(keys: readonly string[]) {
	for (const key of keys) saved.set(key, process.env[key]);
}

function restore() {
	for (const [key, value] of saved) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
	saved.clear();
}

afterEach(restore);

function vendor(): Vendor {
	return {
		id: "ven_1",
		name: "Karaköy Yayınları",
		email: "satici@example.com",
		onboardingStatus: "active",
		platformFeePercent: 10,
		detailsSubmitted: true,
		chargesEnabled: true,
		payoutsEnabled: true,
		iban: "TR330006100519786457841326",
		companyTitle: "Karaköy Yayınları",
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	};
}

function order(): Order {
	return {
		id: "ord_1",
		paymentReference: "paytrOrder1",
		total: { amount: 92880, currency: "TRY" },
	} as Order;
}

function entry(providerId: "paytr" | "iyzico"): VendorLedgerEntry {
	return {
		id: "led_1",
		vendorId: "ven_1",
		orderId: "ord_1",
		orderNumber: "1003",
		kind: "hakedis",
		amount: { amount: 26588, currency: "TRY" },
		status: "pending",
		providerId,
		...(providerId === "iyzico" ? { paymentTransactionId: "iyz_tx_1" } : {}),
		dedupKey: "ord_1:ven_1:hakedis",
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	};
}

function memoryKv() {
	const rows = new Map<string, { value: unknown; revision: string }>();
	let n = 0;
	return {
		async get<T>(key: string): Promise<T | null> {
			return (rows.get(key)?.value as T | undefined) ?? null;
		},
		async getVersioned<T>(key: string) {
			const row = rows.get(key);
			if (!row) return null;
			return { value: row.value as T, revision: row.revision };
		},
		async set(key: string, value: unknown) {
			n += 1;
			rows.set(key, { value, revision: String(n) });
		},
		async delete(key: string) {
			return rows.delete(key);
		},
		async compareAndSet(key: string, expected: string | null, value: unknown) {
			const row = rows.get(key);
			const revision = row?.revision ?? null;
			if (revision !== expected) return { applied: false as const };
			n += 1;
			const next = String(n);
			rows.set(key, { value, revision: next });
			return { applied: true as const, revision: next };
		},
		async list() {
			return [];
		},
	};
}

function harness(providerId: "paytr" | "iyzico", urlPart: string) {
	const ledger = entry(providerId);
	const calls: string[] = [];
	const kv = memoryKv();
	const ctx = {
		kv,
		http: {
			fetch: async (url: string) => {
				calls.push(url);
				return new Response(JSON.stringify({ status: "success" }), {
					headers: { "content-type": "application/json" },
				});
			},
		},
		storage: {
			vendor_ledger: {
				get: async (id: string) => (id === ledger.id ? ledger : null),
				put: async (id: string, row: VendorLedgerEntry) => {
					if (id === ledger.id) Object.assign(ledger, row);
				},
			},
			orders: { get: async () => order() },
			vendors: { get: async () => vendor() },
		},
		log: { warn() {}, error() {}, info() {}, debug() {} },
	} as unknown as PluginContext;
	const route = vendorPortalRoutes["admin/ledger/approve"];
	const approve = () =>
		route.handler(
			{
				input: { id: ledger.id },
				user: { role: 50 },
				request: new Request("http://localhost/admin/ledger/approve", { method: "POST" }),
			} as RouteContext,
			ctx,
		);
	return { approve, calls, urlPart, ledger };
}

describe("admin/ledger/approve pays a vendor once", () => {
	it("calls PayTR transfer once and returns 409 the second time", async () => {
		remember(PAYTR_ENV);
		process.env.PAYTR_MERCHANT_ID = "100001";
		process.env.PAYTR_MERCHANT_KEY = "test-key";
		process.env.PAYTR_MERCHANT_SALT = "test-salt";
		const { approve, calls, urlPart, ledger } = harness("paytr", "/odeme/platform/transfer");
		const first = await approve();
		const second = await approve();
		expect(first.status).toBe(200);
		expect(second.status).toBe(409);
		expect(calls.filter((url) => url.includes(urlPart))).toHaveLength(1);
		expect(ledger.status).toBe("approved");
	});

	it("calls iyzico approve once and returns 409 the second time", async () => {
		remember(IYZICO_ENV);
		process.env.IYZICO_API_KEY = "api-key";
		process.env.IYZICO_SECRET_KEY = "secret-key";
		process.env.IYZICO_BASE_URL = "https://sandbox-api.iyzipay.com";
		const { approve, calls, urlPart, ledger } = harness("iyzico", "/payment/iyzipos/item/approve");
		const first = await approve();
		const second = await approve();
		expect(first.status).toBe(200);
		expect(second.status).toBe(409);
		expect(calls.filter((url) => url.includes(urlPart))).toHaveLength(1);
		expect(ledger.status).toBe("approved");
	});

	it("keeps the entry pending when the provider refuses the transfer", async () => {
		remember(PAYTR_ENV);
		process.env.PAYTR_MERCHANT_ID = "100001";
		process.env.PAYTR_MERCHANT_KEY = "test-key";
		process.env.PAYTR_MERCHANT_SALT = "test-salt";
		const ledgerRow = entry("paytr");
		const kv = memoryKv();
		const plugin = {
			kv,
			http: {
				fetch: async () => new Response(JSON.stringify({ status: "failed", err_msg: "reddedildi" })),
			},
			storage: {
				vendor_ledger: {
					get: async () => ledgerRow,
					put: async (_id: string, row: VendorLedgerEntry) => Object.assign(ledgerRow, row),
				},
				orders: { get: async () => order() },
				vendors: { get: async () => vendor() },
			},
			log: { warn() {}, error() {}, info() {}, debug() {} },
		} as unknown as PluginContext;
		const response = await vendorPortalRoutes["admin/ledger/approve"].handler(
			{
				input: { id: ledgerRow.id },
				user: { role: 50 },
				request: new Request("http://localhost/admin/ledger/approve", { method: "POST" }),
			} as RouteContext,
			plugin,
		);
		expect(response.status).toBe(502);
		expect(ledgerRow.status).toBe("pending");
		expect(await kv.get(`ledgerApproveLock:${ledgerRow.id}`)).toBeNull();
	});
});
