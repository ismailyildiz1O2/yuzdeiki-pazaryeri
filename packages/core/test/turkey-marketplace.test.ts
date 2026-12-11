import { describe, expect, it } from "bun:test";
import { recalculate } from "../src/cart/calculate";
import { calculateRates, shipmentDesi } from "../src/shipping/calculate";
import { resolveCommissionPercent, resolveKdvPercent } from "../src/turkey/rates";
import type { CartLineItem, CartState, ShippingMethod } from "../src/types";

function line(partial: Partial<CartLineItem> & Pick<CartLineItem, "lineSubtotal" | "title">): CartLineItem {
	return {
		lineId: partial.lineId ?? "l",
		productId: "p",
		quantity: 1,
		unitPrice: partial.lineSubtotal,
		isDigital: false,
		...partial,
	};
}

describe("Turkey KDV by category", () => {
	it("uses 0% for printed books and 20% when nothing matches", () => {
		expect(resolveKdvPercent(null, "kitap", null)).toBe(0);
		expect(resolveKdvPercent(null, "telefon", null)).toBe(20);
		expect(resolveKdvPercent(10, "kitap", null)).toBe(10);
		expect(resolveKdvPercent(null, "temel-gida", null)).toBe(1);
	});

	it("splits an inclusive mixed cart into a KDV line per rate", () => {
		const cart = {
			currency: "TRY",
			items: [
				line({
					lineId: "book",
					title: "Roman",
					lineSubtotal: { currency: "TRY", amount: 28900 },
					taxRate: 0,
					categorySlug: "kitap",
					vendorId: "a",
				}),
				line({
					lineId: "phone",
					title: "Kulaklık",
					lineSubtotal: { currency: "TRY", amount: 50000 },
					taxRate: 20,
					categorySlug: "elektronik",
					vendorId: "b",
				}),
			],
			coupons: [],
			shippingMethod: { methodId: "yurtici", label: "Yurtiçi", amount: { currency: "TRY", amount: 9980 } },
		} as unknown as CartState;
		const next = recalculate(cart, { taxMode: "flat", flatTaxPercent: 20, taxInclusive: true });
		expect(next.taxTotal.amount).toBe(0);
		expect(next.total.amount).toBe(28900 + 50000 + 9980);
		const zero = next.taxLines.find((row) => row.rate === 0);
		const twenty = next.taxLines.find((row) => row.rate === 20);
		expect(zero?.amount.amount).toBe(0);
		expect(twenty?.amount.amount).toBe(Math.round((50000 * 20) / 120));
	});
});

describe("category commission", () => {
	it("prefers the category rate, then the vendor, then the store default", () => {
		expect(resolveCommissionPercent("elektronik", 10, 10, null)).toBe(12);
		expect(resolveCommissionPercent("bilinmeyen", 7, 10, null)).toBe(7);
		expect(resolveCommissionPercent("bilinmeyen", 0, 10, null)).toBe(10);
		expect(resolveCommissionPercent("kitap", 10, 10, { kitap: 5 })).toBe(5);
	});
});

describe("desi shipping bands", () => {
	it("charges each vendor the band for that shipment", () => {
		const method: ShippingMethod = {
			id: "yurtici",
			zoneId: "tr",
			type: "flat_rate",
			title: "Yurtiçi Kargo",
			enabled: true,
			order: 0,
			config: {
				type: "flat_rate",
				amount: { currency: "TRY", amount: 4990 },
				freeOver: { currency: "TRY", amount: 150_000 },
				bands: [
					{ maxDesi: 3, amount: { currency: "TRY", amount: 4990 } },
					{ maxDesi: 10, amount: { currency: "TRY", amount: 8990 } },
				],
			},
		};
		const items = [
			line({
				lineId: "book",
				title: "Kitap",
				vendorId: "a",
				desi: 1,
				weightGrams: 400,
				lineSubtotal: { currency: "TRY", amount: 28900 },
			}),
			line({
				lineId: "elec",
				title: "Kulaklık",
				vendorId: "b",
				desi: 8,
				weightGrams: 200,
				lineSubtotal: { currency: "TRY", amount: 50000 },
			}),
		];
		expect(shipmentDesi(items.filter((item) => item.vendorId === "b"))).toBe(8);
		const [rate] = calculateRates({ items, currency: "TRY", methods: [method] });
		expect(rate?.amount.amount).toBe(4990 + 8990);
		expect(rate?.label).toContain("2 satıcı");
	});
});
