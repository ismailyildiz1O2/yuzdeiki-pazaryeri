import { describe, expect, it } from "bun:test";
import {
	buildUserBasket,
	paytrCallbackHashSource,
	paytrHmacBase64,
	paytrIframeHashSource,
	paytrMerchantOid,
	paytrRefundHashSource,
	paytrTransferHashSource,
} from "../src/payment-provider/paytr";

async function referenceHmac(key: string, payload: string): Promise<string> {
	const cryptoKey = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(key),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const signed = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(payload));
	const bytes = new Uint8Array(signed);
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}

describe("PayTR hashes", () => {
	const merchantKey = "test-merchant-key";
	const merchantSalt = "test-merchant-salt";

	it("builds the iFrame token over merchant fields, basket and salt", async () => {
		const userBasket = buildUserBasket([
			{ name: "Roman", unitMinor: 28900, quantity: 1 },
			{ name: "Kargo", unitMinor: 4990, quantity: 1 },
		]);
		expect(JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(userBasket), (c) => c.charCodeAt(0))))).toEqual([
			["Roman", "289.00", 1],
			["Kargo", "49.90", 1],
		]);
		const source = paytrIframeHashSource({
			merchantId: "100001",
			userIp: "1.1.1.1",
			merchantOid: "abc123",
			email: "ayse@yuzdeiki.com",
			paymentAmount: "33890",
			userBasket,
			noInstallment: "0",
			maxInstallment: "0",
			currency: "TL",
			testMode: "1",
			merchantSalt,
		});
		expect(source).toBe(
			`1000011.1.1.1abc123ayse@yuzdeiki.com33890${userBasket}00TL1${merchantSalt}`,
		);
		expect(await paytrHmacBase64(merchantKey, source)).toBe(await referenceHmac(merchantKey, source));
	});

	it("builds the callback hash as merchant_oid + salt + status + total_amount", async () => {
		const source = paytrCallbackHashSource({
			merchantOid: "abc123",
			merchantSalt,
			status: "success",
			totalAmount: "33890",
		});
		expect(source).toBe(`abc123${merchantSalt}success33890`);
		expect(await paytrHmacBase64(merchantKey, source)).toBe(await referenceHmac(merchantKey, source));
	});

	it("builds the platform transfer and refund hashes in PayTR field order", async () => {
		const transfer = paytrTransferHashSource({
			merchantId: "100001",
			merchantOid: "abc123",
			transId: "trans1",
			submerchantAmount: "26588",
			totalAmount: "92880",
			transferName: "Karaköy Yayınları",
			transferIban: "TR330006100519786457841326",
			merchantSalt,
		});
		expect(transfer).toContain("100001abc123trans12658892880Karaköy YayınlarıTR330006100519786457841326");
		expect(transfer.endsWith(merchantSalt)).toBe(true);
		const refund = paytrRefundHashSource({
			merchantId: "100001",
			merchantOid: "abc123",
			returnAmount: "10.25",
			merchantSalt,
		});
		expect(refund).toBe(`100001abc12310.25${merchantSalt}`);
		expect(paytrMerchantOid("abc-def_123")).toBe("abcdef123");
	});
});
