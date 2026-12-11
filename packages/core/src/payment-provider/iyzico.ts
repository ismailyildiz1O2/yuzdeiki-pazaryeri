/**
 * iyzico marketplace (pazaryeri) provider.
 *
 * Runs on Workers: `fetch` via the plugin HTTP client and HMAC-SHA256 via
 * Web Crypto. No Node SDK. Prices on the wire are major-unit decimals;
 * DashCommerce keeps integer kuruş until this boundary.
 *
 * Credentials: settings `iyzicoSecretKey` is the API key and
 * `iyzicoWebhookSecret` is the secret key. `IYZICO_API_KEY`,
 * `IYZICO_SECRET_KEY` and `IYZICO_BASE_URL` override when set on the worker.
 */

import type {
	InitCheckoutInput,
	InitCheckoutResult,
	NormalizedPaymentEvent,
	PaymentProvider,
	PaymentProviderCredentials,
	PaymentProviderRuntimeContext,
	PaymentStatusResult,
	RefundResult,
	CreateRefundInput,
	VerifyWebhookInput,
	VerifyWebhookResult,
} from "./types";

export const IYZICO_PLACEHOLDER_TCKN = "11111111111";
const DEFAULT_BASE = "https://sandbox-api.iyzipay.com";

export interface IyzicoCredentials {
	apiKey: string;
	secretKey: string;
	baseUrl: string;
}

export function iyzicoCredentialsFromEnv(
	saved?: PaymentProviderCredentials | null,
): IyzicoCredentials | null {
	const env = typeof process !== "undefined" ? process.env : undefined;
	const apiKey = (env?.IYZICO_API_KEY || saved?.secretKey || "").trim();
	const secretKey = (env?.IYZICO_SECRET_KEY || saved?.webhookSecret || "").trim();
	const baseUrl = (env?.IYZICO_BASE_URL || DEFAULT_BASE).replace(/\/$/, "");
	if (!apiKey || !secretKey) return null;
	return { apiKey, secretKey, baseUrl };
}

function bytesToHex(bytes: Uint8Array): string {
	let hex = "";
	for (const b of bytes) hex += b.toString(16).padStart(2, "0");
	return hex;
}

/** IYZWSv2: HMAC-SHA256(randomKey + uri + rawBody, secretKey), hex, then base64 of the param string. */
export async function iyzicoAuthorizationHeader(input: {
	apiKey: string;
	secretKey: string;
	uri: string;
	rawBody: string;
	randomKey: string;
}): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(input.secretKey),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const signed = await crypto.subtle.sign(
		"HMAC",
		key,
		new TextEncoder().encode(input.randomKey + input.uri + input.rawBody),
	);
	const signature = bytesToHex(new Uint8Array(signed));
	const params = `apiKey:${input.apiKey}&randomKey:${input.randomKey}&signature:${signature}`;
	return `IYZWSv2 ${btoa(params)}`;
}

/** Integer kuruş → "12.34" without floating-point drift. */
export function minorToMajor(minor: number): string {
	const sign = minor < 0 ? "-" : "";
	const abs = Math.abs(minor);
	const whole = Math.floor(abs / 100);
	const frac = String(abs % 100).padStart(2, "0");
	return `${sign}${whole}.${frac}`;
}

export interface IyzicoBasketLine {
	id: string;
	name: string;
	priceMinor: number;
	subMerchantKey?: string;
	subMerchantPriceMinor?: number;
}

export function buildCheckoutFormBody(input: {
	orderDraftId: string;
	currency: string;
	callbackUrl: string;
	buyer: {
		id: string;
		name: string;
		surname: string;
		email: string;
		gsmNumber: string;
		identityNumber: string;
		address: string;
		city: string;
		ip?: string;
	};
	lines: IyzicoBasketLine[];
}): Record<string, unknown> {
	const priceMinor = input.lines.reduce((sum, line) => sum + line.priceMinor, 0);
	return {
		locale: "tr",
		conversationId: input.orderDraftId,
		price: minorToMajor(priceMinor),
		paidPrice: minorToMajor(priceMinor),
		currency: input.currency.toUpperCase(),
		basketId: input.orderDraftId,
		paymentGroup: "PRODUCT",
		callbackUrl: input.callbackUrl,
		enabledInstallments: [1],
		buyer: {
			id: input.buyer.id,
			name: input.buyer.name,
			surname: input.buyer.surname,
			gsmNumber: input.buyer.gsmNumber,
			email: input.buyer.email,
			identityNumber: input.buyer.identityNumber || IYZICO_PLACEHOLDER_TCKN,
			registrationAddress: input.buyer.address,
			city: input.buyer.city,
			country: "Turkey",
			ip: input.buyer.ip || "85.34.78.112",
		},
		shippingAddress: {
			contactName: `${input.buyer.name} ${input.buyer.surname}`.trim(),
			city: input.buyer.city,
			country: "Turkey",
			address: input.buyer.address,
		},
		billingAddress: {
			contactName: `${input.buyer.name} ${input.buyer.surname}`.trim(),
			city: input.buyer.city,
			country: "Turkey",
			address: input.buyer.address,
		},
		basketItems: input.lines.map((line) => ({
			id: line.id,
			name: line.name,
			category1: "Kitap",
			itemType: "PHYSICAL",
			price: minorToMajor(line.priceMinor),
			...(line.subMerchantKey
				? {
						subMerchantKey: line.subMerchantKey,
						subMerchantPrice: minorToMajor(line.subMerchantPriceMinor ?? line.priceMinor),
					}
				: {}),
		})),
	};
}

export interface IyzicoSubmerchantInput {
	externalId: string;
	type: "PERSONAL" | "PRIVATE_COMPANY" | "LIMITED_OR_JOINT_STOCK_COMPANY";
	name: string;
	email: string;
	gsmNumber: string;
	address: string;
	iban: string;
	identityNumber: string;
	taxOffice?: string;
	taxNumber?: string;
	companyTitle?: string;
}

export function buildSubmerchantBody(input: IyzicoSubmerchantInput): Record<string, unknown> {
	const common = {
		locale: "tr",
		conversationId: input.externalId,
		subMerchantExternalId: input.externalId,
		subMerchantType: input.type,
		address: input.address,
		email: input.email,
		gsmNumber: input.gsmNumber,
		name: input.name,
		iban: input.iban,
		currency: "TRY",
	};
	if (input.type === "PERSONAL") {
		return { ...common, contactName: input.name, contactSurname: input.name, identityNumber: input.identityNumber };
	}
	if (input.type === "PRIVATE_COMPANY") {
		return {
			...common,
			taxOffice: input.taxOffice ?? "",
			legalCompanyTitle: input.companyTitle || input.name,
			identityNumber: input.identityNumber,
		};
	}
	return {
		...common,
		taxOffice: input.taxOffice ?? "",
		taxNumber: input.taxNumber ?? "",
		legalCompanyTitle: input.companyTitle || input.name,
	};
}

async function iyzicoPost(
	ctx: PaymentProviderRuntimeContext,
	creds: IyzicoCredentials,
	path: string,
	body: Record<string, unknown>,
): Promise<Record<string, unknown>> {
	const rawBody = JSON.stringify(body);
	const randomKey = crypto.randomUUID().replace(/-/g, "");
	const authorization = await iyzicoAuthorizationHeader({
		apiKey: creds.apiKey,
		secretKey: creds.secretKey,
		uri: path,
		rawBody,
		randomKey,
	});
	const fetchImpl = ctx.http?.fetch ?? fetch;
	const res = await fetchImpl(`${creds.baseUrl}${path}`, {
		method: "POST",
		headers: {
			Authorization: authorization,
			"Content-Type": "application/json",
			"x-iyzi-rnd": randomKey,
		},
		body: rawBody,
	});
	const text = await res.text();
	try {
		return JSON.parse(text) as Record<string, unknown>;
	} catch {
		throw new Error(`iyzico ${path} returned ${res.status}`);
	}
}

export async function createIyzicoSubmerchant(
	ctx: PaymentProviderRuntimeContext,
	creds: IyzicoCredentials,
	input: IyzicoSubmerchantInput,
): Promise<string> {
	const result = await iyzicoPost(ctx, creds, "/onboarding/submerchant", buildSubmerchantBody(input));
	if (result.status !== "success" || typeof result.subMerchantKey !== "string") {
		throw new Error(
			typeof result.errorMessage === "string" ? result.errorMessage : "Alt üye işyeri oluşturulamadı",
		);
	}
	return result.subMerchantKey;
}

export async function approveIyzicoItem(
	ctx: PaymentProviderRuntimeContext,
	creds: IyzicoCredentials,
	paymentTransactionId: string,
): Promise<void> {
	const result = await iyzicoPost(ctx, creds, "/payment/iyzipos/item/approve", {
		locale: "tr",
		conversationId: paymentTransactionId,
		paymentTransactionId,
	});
	if (result.status !== "success") {
		throw new Error(
			typeof result.errorMessage === "string" ? result.errorMessage : "Hakediş onayı başarısız",
		);
	}
}

function linesFromCheckout(input: InitCheckoutInput): IyzicoBasketLine[] {
	const byVendor = new Map<string, { key: string; remaining: number }>();
	for (const allocation of input.allocations ?? []) {
		byVendor.set(allocation.vendorId, {
			key: allocation.accountReference,
			remaining: allocation.amountMinor,
		});
	}
	return input.lineItems.map((line, index) => {
		const vendorId = line.metadata?.vendorId;
		const bucket = vendorId ? byVendor.get(vendorId) : undefined;
		const priceMinor = line.amount * line.quantity;
		let subMerchantPriceMinor: number | undefined;
		if (bucket) {
			subMerchantPriceMinor = Math.min(bucket.remaining, priceMinor);
			bucket.remaining -= subMerchantPriceMinor;
		}
		return {
			id: line.metadata?.productId || `line-${index}`,
			name: line.name,
			priceMinor,
			...(bucket
				? { subMerchantKey: bucket.key, subMerchantPriceMinor: subMerchantPriceMinor ?? 0 }
				: {}),
		};
	});
}

export function createIyzicoPaymentProvider(): PaymentProvider {
	return {
		id: "iyzico",
		label: "iyzico Pazaryeri",
		description: "Türkiye pazaryeri. Alt üye işyeri, 3D ödeme formu ve teslimattan sonra hakediş onayı.",
		brandColour: "#1e64ff",
		capabilities: { splits: true, splitRefunds: true },
		credentialFields: {
			secretKey: {
				label: "API anahtarı",
				help: "iyzico API Key. Boşsa IYZICO_API_KEY ortam değişkeni kullanılır.",
			},
			webhookSecret: {
				label: "Gizli anahtar",
				help: "iyzico Secret Key. Boşsa IYZICO_SECRET_KEY kullanılır. Taban adres IYZICO_BASE_URL (yoksa sandbox).",
			},
		},
		supportsCurrency(currency: string): boolean {
			return currency.trim().toUpperCase() === "TRY";
		},
		async initCheckout(ctx, input: InitCheckoutInput, saved): Promise<InitCheckoutResult> {
			const creds = iyzicoCredentialsFromEnv(saved);
			if (!creds) throw new Error("iyzico anahtarları yok. IYZICO_API_KEY ve IYZICO_SECRET_KEY tanımlayın.");
			const address = input.shippingAddress ?? input.billingAddress;
			const body = buildCheckoutFormBody({
				orderDraftId: input.orderDraftId,
				currency: input.currency,
				callbackUrl: input.successUrl,
				buyer: {
					id: input.orderDraftId.slice(0, 20),
					name: address?.firstName || "Musteri",
					surname: address?.lastName || "Musteri",
					email: input.customer.email,
					gsmNumber: input.customer.phone || "+905555555555",
					identityNumber: input.metadata?.identityNumber || IYZICO_PLACEHOLDER_TCKN,
					address: address?.line1 || "Adres",
					city: address?.region || address?.city || "İstanbul",
				},
				lines: linesFromCheckout(input),
			});
			const result = await iyzicoPost(
				ctx,
				creds,
				"/payment/iyzipos/checkoutform/initialize/auth/ecom",
				body,
			);
			if (result.status !== "success" || typeof result.paymentPageUrl !== "string") {
				throw new Error(
					typeof result.errorMessage === "string" ? result.errorMessage : "iyzico ödeme formu açılmadı",
				);
			}
			const token = typeof result.token === "string" ? result.token : input.orderDraftId;
			return {
				kind: "redirect",
				checkoutReference: token,
				redirectUrl: result.paymentPageUrl,
			};
		},
		async verifyWebhook(input: VerifyWebhookInput): Promise<VerifyWebhookResult> {
			const secret = input.secret;
			if (!secret) return { ok: false, reason: "iyzico secret missing" };
			const expected = await iyzicoAuthorizationHeader({
				apiKey: "webhook",
				secretKey: secret,
				uri: "/webhook",
				rawBody: input.rawBody,
				randomKey: "webhook",
			});
			if (input.signatureHeader !== expected) {
				return { ok: false, reason: "iyzico signature mismatch" };
			}
			return { ok: true };
		},
		parseWebhookEvent(rawBody: string): NormalizedPaymentEvent {
			let event: Record<string, unknown>;
			try {
				event = JSON.parse(rawBody) as Record<string, unknown>;
			} catch {
				return { type: "unhandled", providerEventType: "unparseable", raw: rawBody };
			}
			if (event.type !== "charge.succeeded" || typeof event.id !== "string") {
				return { type: "unhandled", providerEventType: String(event.type ?? "unknown"), raw: event };
			}
			const split = event.splitSettlement;
			return {
				type: "charge.succeeded",
				orderDraftId: String(event.orderDraftId ?? ""),
				providerId: "iyzico",
				providerEventId: event.id,
				...(typeof event.checkoutReference === "string"
					? { checkoutReference: event.checkoutReference }
					: {}),
				paymentReference: String(event.paymentReference ?? event.id),
				amount: typeof event.amount === "number" ? event.amount : 0,
				currency: String(event.currency ?? "TRY"),
				customer: { email: String(event.email ?? "") },
				...(split && typeof split === "object" ? { splitSettlement: split as never } : {}),
				raw: event,
			};
		},
		async refund(ctx, input: CreateRefundInput, saved): Promise<RefundResult> {
			const creds = iyzicoCredentialsFromEnv(saved);
			if (!creds) throw new Error("iyzico anahtarları yok");
			const result = await iyzicoPost(ctx, creds, "/payment/refund", {
				locale: "tr",
				conversationId: input.refundRequestId,
				paymentTransactionId: input.paymentReference,
				price: minorToMajor(input.amount ?? 0),
				currency: input.currency.toUpperCase(),
			});
			if (result.status !== "success") {
				throw new Error(typeof result.errorMessage === "string" ? result.errorMessage : "İade başarısız");
			}
			return {
				providerRefundId: String(result.paymentId ?? input.refundRequestId),
				refundRequestId: input.refundRequestId,
				status: "succeeded",
				amount: input.amount ?? 0,
				currency: input.currency,
			};
		},
		formatAmount(amount: number, currency: string): string {
			return new Intl.NumberFormat("tr-TR", { style: "currency", currency }).format(amount / 100);
		},
		async getPaymentStatus(ctx, paymentReference, saved): Promise<PaymentStatusResult> {
			const creds = iyzicoCredentialsFromEnv(saved);
			if (!creds) return { status: "pending", paymentReference };
			const result = await iyzicoPost(ctx, creds, "/payment/iyzipos/checkoutform/auth/ecom/detail", {
				locale: "tr",
				token: paymentReference,
			});
			const paid = result.paymentStatus === "SUCCESS" || result.status === "success";
			return {
				status: paid ? "succeeded" : "pending",
				paymentReference: typeof result.paymentId === "string" ? result.paymentId : paymentReference,
				currency: "TRY",
			};
		},
	};
}

export const iyzicoPaymentProvider = createIyzicoPaymentProvider();
