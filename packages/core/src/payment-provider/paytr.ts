/**
 * PayTR iFrame + Pazaryeri (platform transfer) provider.
 *
 * Workers-only: `fetch` and HMAC-SHA256 via Web Crypto. No Node SDK.
 * Official field order is from dev.paytr.com (iFrame API, bildirim URL,
 * platform transfer, iade API).
 *
 * Secrets: PAYTR_MERCHANT_ID, PAYTR_MERCHANT_KEY, PAYTR_MERCHANT_SALT.
 * PAYTR_TEST_MODE=1 sends test_mode=1. Saved settings override only when
 * the matching env var is empty: public key is the merchant id, secret
 * key is merchant_key, webhook secret is merchant_salt.
 */

import type {
	CreateRefundInput,
	InitCheckoutInput,
	InitCheckoutResult,
	NormalizedPaymentEvent,
	PaymentProvider,
	PaymentProviderCredentials,
	PaymentProviderRuntimeContext,
	RefundResult,
} from "./types";

export const PAYTR_TOKEN_URL = "https://www.paytr.com/odeme/api/get-token";
export const PAYTR_IFRAME_URL = "https://www.paytr.com/odeme/guvenli";
export const PAYTR_TRANSFER_URL = "https://www.paytr.com/odeme/platform/transfer";
export const PAYTR_REFUND_URL = "https://www.paytr.com/odeme/iade";

export interface PaytrCredentials {
	merchantId: string;
	merchantKey: string;
	merchantSalt: string;
	testMode: "0" | "1";
}

export function paytrCredentialsFromEnv(
	saved?: PaymentProviderCredentials | null,
): PaytrCredentials | null {
	const env = typeof process !== "undefined" ? process.env : undefined;
	const merchantId = (env?.PAYTR_MERCHANT_ID || saved?.publicKey || "").trim();
	const merchantKey = (env?.PAYTR_MERCHANT_KEY || saved?.secretKey || "").trim();
	const merchantSalt = (env?.PAYTR_MERCHANT_SALT || saved?.webhookSecret || "").trim();
	if (!merchantId || !merchantKey || !merchantSalt) return null;
	const testMode = env?.PAYTR_TEST_MODE === "1" || env?.PAYTR_TEST_MODE === "true" ? "1" : "0";
	return { merchantId, merchantKey, merchantSalt, testMode };
}

/** PayTR merchant_oid is alphanumeric and at most 64 characters. */
export function paytrMerchantOid(orderDraftId: string): string {
	const cleaned = orderDraftId.replace(/[^A-Za-z0-9]/g, "");
	return (cleaned || "order").slice(0, 64);
}

/** TRY is sent as TL, which is the value PayTR's hash examples use. */
export function paytrCurrency(currency: string): string {
	const code = currency.trim().toUpperCase();
	if (code === "TRY" || code === "TL") return "TL";
	return code;
}

export function minorToMajor(minor: number): string {
	const sign = minor < 0 ? "-" : "";
	const abs = Math.abs(Math.trunc(minor));
	return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

export function utf8ToBase64(value: string): string {
	const bytes = new TextEncoder().encode(value);
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}

export async function paytrHmacBase64(merchantKey: string, payload: string): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(merchantKey),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const signed = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
	const bytes = new Uint8Array(signed);
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary);
}

export interface PaytrBasketLine {
	name: string;
	unitMinor: number;
	quantity: number;
}

/** Base64 JSON `[[name, "18.00", qty], ...]` included as-is in the iFrame hash. */
export function buildUserBasket(lines: PaytrBasketLine[]): string {
	const rows = lines.map((line) => [line.name, minorToMajor(line.unitMinor), line.quantity]);
	return utf8ToBase64(JSON.stringify(rows));
}

export function paytrIframeHashSource(input: {
	merchantId: string;
	userIp: string;
	merchantOid: string;
	email: string;
	paymentAmount: string;
	userBasket: string;
	noInstallment: string;
	maxInstallment: string;
	currency: string;
	testMode: string;
	merchantSalt: string;
}): string {
	return (
		input.merchantId +
		input.userIp +
		input.merchantOid +
		input.email +
		input.paymentAmount +
		input.userBasket +
		input.noInstallment +
		input.maxInstallment +
		input.currency +
		input.testMode +
		input.merchantSalt
	);
}

export function paytrCallbackHashSource(input: {
	merchantOid: string;
	merchantSalt: string;
	status: string;
	totalAmount: string;
}): string {
	return input.merchantOid + input.merchantSalt + input.status + input.totalAmount;
}

export function paytrTransferHashSource(input: {
	merchantId: string;
	merchantOid: string;
	transId: string;
	submerchantAmount: string;
	totalAmount: string;
	transferName: string;
	transferIban: string;
	merchantSalt: string;
}): string {
	return (
		input.merchantId +
		input.merchantOid +
		input.transId +
		input.submerchantAmount +
		input.totalAmount +
		input.transferName +
		input.transferIban +
		input.merchantSalt
	);
}

export function paytrRefundHashSource(input: {
	merchantId: string;
	merchantOid: string;
	returnAmount: string;
	merchantSalt: string;
}): string {
	return input.merchantId + input.merchantOid + input.returnAmount + input.merchantSalt;
}

async function paytrForm(
	ctx: PaymentProviderRuntimeContext,
	url: string,
	fields: Record<string, string>,
): Promise<Record<string, unknown>> {
	const body = new URLSearchParams(fields);
	const fetchImpl = ctx.http?.fetch ?? fetch;
	const response = await fetchImpl(url, {
		method: "POST",
		headers: { "content-type": "application/x-www-form-urlencoded" },
		body: body.toString(),
	});
	const text = await response.text();
	try {
		return JSON.parse(text) as Record<string, unknown>;
	} catch {
		return { status: "failed", err_msg: text.slice(0, 300) };
	}
}

function basketFromCheckout(input: InitCheckoutInput): PaytrBasketLine[] {
	const lines: PaytrBasketLine[] = input.lineItems.map((line) => ({
		name: line.name.slice(0, 80),
		unitMinor: line.amount,
		quantity: line.quantity,
	}));
	const goods = lines.reduce((sum, line) => sum + line.unitMinor * line.quantity, 0);
	const shipping = input.amount - goods;
	if (shipping > 0) lines.push({ name: "Kargo", unitMinor: shipping, quantity: 1 });
	return lines;
}

export function createPaytrPaymentProvider(): PaymentProvider {
	return {
		id: "paytr",
		label: "PayTR Pazaryeri",
		description: "Türkiye iFrame ödemesi. Bildirim URL hash doğrular. Teslimattan sonra platform transferi.",
		brandColour: "#00a0b0",
		capabilities: { splits: true, splitRefunds: true },
		credentialFields: {
			publicKey: {
				label: "Mağaza no",
				help: "PayTR merchant_id. Boşsa PAYTR_MERCHANT_ID.",
			},
			secretKey: {
				label: "Mağaza parolası (merchant_key)",
				help: "HMAC anahtarı. Boşsa PAYTR_MERCHANT_KEY.",
			},
			webhookSecret: {
				label: "Mağaza gizli anahtarı (merchant_salt)",
				help: "Hash sonuna eklenir. Boşsa PAYTR_MERCHANT_SALT. Test için PAYTR_TEST_MODE=1.",
			},
		},
		supportsCurrency(currency: string): boolean {
			const code = currency.trim().toUpperCase();
			return code === "TRY" || code === "TL" || code === "USD" || code === "EUR" || code === "GBP";
		},
		async initCheckout(ctx, input, saved): Promise<InitCheckoutResult> {
			const creds = paytrCredentialsFromEnv(saved);
			if (!creds) {
				throw new Error("PayTR anahtarları yok. PAYTR_MERCHANT_ID, PAYTR_MERCHANT_KEY ve PAYTR_MERCHANT_SALT tanımlayın.");
			}
			const merchantOid = paytrMerchantOid(input.orderDraftId);
			const userIp = input.metadata?.userIp || "1.1.1.1";
			const email = input.customer.email;
			const paymentAmount = String(input.amount);
			const userBasket = buildUserBasket(basketFromCheckout(input));
			const currency = paytrCurrency(input.currency);
			const noInstallment = "0";
			const maxInstallment = "0";
			const token = await paytrHmacBase64(
				creds.merchantKey,
				paytrIframeHashSource({
					merchantId: creds.merchantId,
					userIp,
					merchantOid,
					email,
					paymentAmount,
					userBasket,
					noInstallment,
					maxInstallment,
					currency,
					testMode: creds.testMode,
					merchantSalt: creds.merchantSalt,
				}),
			);
			const address = input.shippingAddress ?? input.billingAddress;
			const result = await paytrForm(ctx, PAYTR_TOKEN_URL, {
				merchant_id: creds.merchantId,
				user_ip: userIp,
				merchant_oid: merchantOid,
				email,
				payment_amount: paymentAmount,
				paytr_token: token,
				user_basket: userBasket,
				debug_on: creds.testMode,
				no_installment: noInstallment,
				max_installment: maxInstallment,
				user_name: `${address?.firstName ?? ""} ${address?.lastName ?? ""}`.trim() || "Musteri",
				user_address: address?.line1 || "Adres",
				user_phone: input.customer.phone || "05555555555",
				merchant_ok_url: input.successUrl,
				merchant_fail_url: input.cancelUrl,
				timeout_limit: "30",
				currency,
				test_mode: creds.testMode,
				lang: "tr",
				iframe_v2: "1",
			});
			if (result.status !== "success" || typeof result.token !== "string") {
				throw new Error(
					typeof result.reason === "string"
						? result.reason
						: typeof result.err_msg === "string"
							? result.err_msg
							: "PayTR ödeme formu açılmadı",
				);
			}
			return {
				kind: "redirect",
				checkoutReference: merchantOid,
				redirectUrl: `${PAYTR_IFRAME_URL}/${result.token}`,
			};
		},
		async verifyWebhook(): Promise<{ ok: boolean; reason?: string }> {
			return { ok: false, reason: "PayTR bildirimi checkout/paytr-callback adresine gelir" };
		},
		parseWebhookEvent(rawBody: string): NormalizedPaymentEvent {
			let event: Record<string, unknown>;
			try {
				event = JSON.parse(rawBody) as Record<string, unknown>;
			} catch {
				return { type: "unhandled", providerEventType: "unparseable", raw: rawBody };
			}
			return {
				type: "unhandled",
				providerEventType: String(event.status ?? "paytr"),
				raw: event,
			};
		},
		async refund(ctx, input: CreateRefundInput, saved): Promise<RefundResult> {
			const creds = paytrCredentialsFromEnv(saved);
			if (!creds) throw new Error("PayTR anahtarları yok");
			const merchantOid = paytrMerchantOid(input.paymentReference);
			const returnAmount = minorToMajor(input.amount ?? 0);
			const token = await paytrHmacBase64(
				creds.merchantKey,
				paytrRefundHashSource({
					merchantId: creds.merchantId,
					merchantOid,
					returnAmount,
					merchantSalt: creds.merchantSalt,
				}),
			);
			const result = await paytrForm(ctx, PAYTR_REFUND_URL, {
				merchant_id: creds.merchantId,
				merchant_oid: merchantOid,
				return_amount: returnAmount,
				paytr_token: token,
				...(input.refundRequestId ? { reference_no: paytrMerchantOid(input.refundRequestId) } : {}),
			});
			if (result.status !== "success") {
				throw new Error(typeof result.err_msg === "string" ? result.err_msg : "PayTR iadesi başarısız");
			}
			return {
				providerRefundId: String(result.reference_no ?? input.refundRequestId),
				refundRequestId: input.refundRequestId,
				status: "succeeded",
				amount: input.amount ?? 0,
				currency: input.currency,
			};
		},
		formatAmount(amount: number, currency: string): string {
			const code = currency.toUpperCase() === "TL" ? "TRY" : currency;
			return new Intl.NumberFormat("tr-TR", { style: "currency", currency: code }).format(amount / 100);
		},
	};
}

export interface PaytrTransferInput {
	merchantOid: string;
	transId: string;
	submerchantAmountMinor: number;
	totalAmountMinor: number;
	transferName: string;
	transferIban: string;
}

/** Platform transfer after the merchant approves delivery. Amounts are kuruş. */
export async function requestPaytrTransfer(
	ctx: PaymentProviderRuntimeContext,
	creds: PaytrCredentials,
	input: PaytrTransferInput,
): Promise<{ ok: true; transId: string } | { ok: false; error: string }> {
	const merchantOid = paytrMerchantOid(input.merchantOid);
	const transId = paytrMerchantOid(input.transId).slice(0, 60);
	const submerchantAmount = String(input.submerchantAmountMinor);
	const totalAmount = String(input.totalAmountMinor);
	const transferIban = input.transferIban.replace(/\s/g, "");
	const token = await paytrHmacBase64(
		creds.merchantKey,
		paytrTransferHashSource({
			merchantId: creds.merchantId,
			merchantOid,
			transId,
			submerchantAmount,
			totalAmount,
			transferName: input.transferName,
			transferIban,
			merchantSalt: creds.merchantSalt,
		}),
	);
	const result = await paytrForm(ctx, PAYTR_TRANSFER_URL, {
		merchant_id: creds.merchantId,
		merchant_oid: merchantOid,
		trans_id: transId,
		submerchant_amount: submerchantAmount,
		total_amount: totalAmount,
		transfer_name: input.transferName,
		transfer_iban: transferIban,
		paytr_token: token,
	});
	if (result.status !== "success") {
		return {
			ok: false,
			error: typeof result.err_msg === "string" ? result.err_msg : "PayTR transferi başarısız",
		};
	}
	return { ok: true, transId };
}

export const paytrPaymentProvider = createPaytrPaymentProvider();
