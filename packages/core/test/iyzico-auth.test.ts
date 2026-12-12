import { describe, expect, it } from "bun:test";
import {
	buildCheckoutFormBody,
	buildSubmerchantBody,
	iyzicoAuthorizationHeader,
	minorToMajor,
} from "../src/payment-provider/iyzico";

describe("iyzico signing", () => {
	it("builds IYZWSv2 from HMAC-SHA256(randomKey + uri + body)", async () => {
		const header = await iyzicoAuthorizationHeader({
			apiKey: "sandbox-key",
			secretKey: "sandbox-secret",
			uri: "/payment/bin/check",
			rawBody: "{}",
			randomKey: "123456789",
		});
		expect(header.startsWith("IYZWSv2 ")).toBe(true);
		const decoded = atob(header.slice("IYZWSv2 ".length));
		expect(decoded.startsWith("apiKey:sandbox-key&randomKey:123456789&signature:")).toBe(true);
		const signature = decoded.split("signature:")[1] ?? "";
		expect(signature).toMatch(/^[0-9a-f]{64}$/);
		const again = await iyzicoAuthorizationHeader({
			apiKey: "sandbox-key",
			secretKey: "sandbox-secret",
			uri: "/payment/bin/check",
			rawBody: "{}",
			randomKey: "123456789",
		});
		expect(again).toBe(header);
	});

	it("converts kuruş without float drift", () => {
		expect(minorToMajor(34900)).toBe("349.00");
		expect(minorToMajor(4990)).toBe("49.90");
		expect(minorToMajor(5)).toBe("0.05");
	});

	it("puts subMerchantKey and subMerchantPrice on marketplace lines", () => {
		const body = buildCheckoutFormBody({
			orderDraftId: "draft",
			currency: "TRY",
			callbackUrl: "https://yuzdeiki.com/odeme/iyzico",
			buyer: {
				id: "b1",
				name: "Ayşe",
				surname: "Yılmaz",
				email: "ayse@example.com",
				gsmNumber: "+905551112233",
				identityNumber: "",
				address: "İstiklal 1",
				city: "İstanbul",
			},
			lines: [
				{
					id: "kitap",
					name: "LGS Matematik",
					priceMinor: 34900,
					subMerchantKey: "sub_key",
					subMerchantPriceMinor: 31410,
				},
			],
		});
		const items = body.basketItems as Array<Record<string, string>>;
		expect(items[0]?.subMerchantKey).toBe("sub_key");
		expect(items[0]?.subMerchantPrice).toBe("314.10");
		expect(items[0]?.price).toBe("349.00");
		const buyer = body.buyer as { identityNumber: string };
		expect(buyer.identityNumber).toBe("11111111111");
	});

	it("builds the three submerchant shapes", () => {
		expect(buildSubmerchantBody({
			externalId: "v1",
			type: "PERSONAL",
			name: "Ali",
			email: "a@b.co",
			gsmNumber: "+90555",
			address: "Adres",
			iban: "TR000",
			identityNumber: "10000000146",
		}).subMerchantType).toBe("PERSONAL");
		expect(buildSubmerchantBody({
			externalId: "v2",
			type: "LIMITED_OR_JOINT_STOCK_COMPANY",
			name: "Yüzde İki",
			email: "a@b.co",
			gsmNumber: "+90555",
			address: "Adres",
			iban: "TR000",
			identityNumber: "10000000146",
			taxNumber: "123",
			companyTitle: "Yüzde İki Yayınları A.Ş.",
		}).legalCompanyTitle).toBe("Yüzde İki Yayınları A.Ş.");
	});
});
