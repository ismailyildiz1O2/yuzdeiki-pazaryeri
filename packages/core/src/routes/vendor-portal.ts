/**
 * Vendor başvuru, giriş and the satıcı paneli.
 *
 * Vendors sign in with e-mail and password (PBKDF2 + HMAC cookie) scoped to
 * this plugin. Five failures lock the address for 15 minutes. A vendor can
 * log in only after an admin sets onboardingStatus to "active".
 */

import type { PluginContext, RouteContext, StorageCollection } from "emdash";
import { putVariant } from "../products/variants";
import { randomId } from "../util/ids";
import type { Vendor } from "../types";
import { approveLedgerEntry, listVendorLedger, type VendorLedgerEntry } from "../vendors/ledger";
import {
	approveIyzicoItem,
	createIyzicoSubmerchant,
	iyzicoCredentialsFromEnv,
} from "../payment-provider/iyzico";
import { paytrCredentialsFromEnv, requestPaytrTransfer } from "../payment-provider/paytr";
import type { Order } from "../types";
import { loadPaymentProviderCredentials } from "../payment-provider/credentials";
import {
	assessLockout,
	dummyPasswordHash,
	emptyLockout,
	hashPassword,
	recordAttempt,
	timingSafeEqualHex,
	verifyPassword,
	type LockoutState,
} from "../auth/password";

const COOKIE = "dc_vendor";
const AUTH_PREFIX = "vendorAuth:";
const APPLY_LIMIT = 3;
const APPLY_WINDOW_MS = 60 * 60 * 1000;
const FIELD_MAX = 200;
const ADDRESS_MAX = 500;
const APPLY_BODY_MAX = 4 * 1024;

type VendorStore = StorageCollection<Vendor>;

function vendors(ctx: PluginContext): VendorStore {
	return (ctx.storage as unknown as { vendors: VendorStore }).vendors;
}

function json(body: unknown, status = 200, extra?: Headers): Response {
	const headers = extra ?? new Headers();
	headers.set("Content-Type", "application/json");
	return new Response(JSON.stringify(body), { status, headers });
}

function isAdmin(routeCtx: RouteContext): boolean {
	const role = routeCtx.user?.role;
	return typeof role === "number" && role >= 50;
}

async function hmacHex(secret: string, message: string): Promise<string> {
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
	return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sessionSecret(ctx: PluginContext): Promise<string> {
	const existing = await ctx.kv.get<string>("state:vendorSessionSecret");
	if (existing) return existing;
	const bytes = new Uint8Array(32);
	crypto.getRandomValues(bytes);
	const secret = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
	await ctx.kv.set("state:vendorSessionSecret", secret);
	return secret;
}

async function readVendorId(ctx: PluginContext, request: Request): Promise<string | null> {
	const cookie = request.headers.get("cookie") ?? "";
	const match = cookie.match(new RegExp(`(?:^|; )${COOKIE}=([^;]+)`));
	if (!match?.[1]) return null;
	const raw = decodeURIComponent(match[1]);
	const [body, sig] = raw.split(".");
	if (!body || !sig) return null;
	const expected = await hmacHex(await sessionSecret(ctx), body);
	if (!timingSafeEqualHex(expected, sig)) return null;
	const [vendorId, exp] = body.split("|");
	if (!vendorId || !exp || Number(exp) < Date.now()) return null;
	return vendorId;
}

async function setSession(ctx: PluginContext, vendorId: string): Promise<string> {
	const exp = Date.now() + 1000 * 60 * 60 * 24 * 14;
	const body = `${vendorId}|${exp}`;
	const sig = await hmacHex(await sessionSecret(ctx), body);
	return `${COOKIE}=${encodeURIComponent(`${body}.${sig}`)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${60 * 60 * 24 * 14}`;
}

function clientIp(request: Request): string {
	const cf = request.headers.get("cf-connecting-ip");
	if (cf?.trim()) return cf.trim();
	const forwarded = request.headers.get("x-forwarded-for");
	if (forwarded) return forwarded.split(",")[0]?.trim() || "unknown";
	return "local";
}

interface WindowCounter {
	count: number;
	resetAt: number;
}

/** True when this request is still inside the limit. The counter is stored with its expiry. */
async function allowWindow(
	kv: PluginContext["kv"],
	key: string,
	limit: number,
	windowMs: number,
): Promise<boolean> {
	const now = Date.now();
	const current = await kv.get<WindowCounter>(key);
	if (!current || current.resetAt <= now) {
		await kv.set(key, { count: 1, resetAt: now + windowMs });
		return true;
	}
	if (current.count >= limit) return false;
	await kv.set(key, { count: current.count + 1, resetAt: current.resetAt });
	return true;
}

function fieldTooLong(body: Record<string, unknown>): boolean {
	for (const [key, value] of Object.entries(body)) {
		if (typeof value !== "string") continue;
		const max = key === "address" ? ADDRESS_MAX : FIELD_MAX;
		if (value.length > max) return true;
	}
	return false;
}

function publicVendor(vendor: Vendor) {
	const { ...rest } = vendor;
	return rest;
}

const LEDGER_LOCK_MS = 2 * 60 * 1000;

function ledgerLockKey(id: string): string {
	return `ledgerApproveLock:${id}`;
}

/** True when this request owns the lock. A fresh lock, or a lost race, returns false. */
async function claimLedgerLock(ctx: PluginContext, id: string): Promise<boolean> {
	const key = ledgerLockKey(id);
	const now = Date.now();
	const current = await ctx.kv.getVersioned<{ at: number }>(key);
	if (current && typeof current.value?.at === "number" && now - current.value.at < LEDGER_LOCK_MS) {
		return false;
	}
	const claimed = await ctx.kv.compareAndSet(key, current?.revision ?? null, { at: now });
	return claimed.applied;
}

async function releaseLedgerLock(ctx: PluginContext, id: string): Promise<void> {
	await ctx.kv.delete(ledgerLockKey(id));
}

export const vendorPortalRoutes = {
	"vendor/apply": {
		public: true,
		methods: ["POST"] as const,
		request: { body: "json" as const, maxBytes: APPLY_BODY_MAX },
		handler: async (routeCtx: RouteContext, ctx: PluginContext) => {
			const body = (routeCtx.input ?? {}) as Record<string, unknown>;
			if (fieldTooLong(body)) return json({ error: "Alan çok uzun" }, 400);
			const name = String(body.name ?? "").trim();
			const email = String(body.email ?? "").trim().toLowerCase();
			const password = String(body.password ?? "");
			if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
				return json({ error: "Ad ve geçerli e-posta gerekli" }, 400);
			}
			if (password.length < 8) return json({ error: "Şifre en az 8 karakter olmalı" }, 400);
			const allowed = await allowWindow(ctx.kv, `vendorApplyRate:${clientIp(routeCtx.request)}`, APPLY_LIMIT, APPLY_WINDOW_MS);
			if (!allowed) return json({ error: "Çok fazla başvuru. Bir saat sonra yeniden deneyin." }, 429);
			const existing = await vendors(ctx).query({ where: { email }, limit: 1 });
			if (existing.items.length > 0) return json({ error: "Bu e-posta ile başvuru var" }, 409);
			const id = randomId();
			const now = new Date().toISOString();
			const legalType = String(body.legalType ?? "PERSONAL");
			const vendor: Vendor = {
				id,
				name,
				email,
				onboardingStatus: "pending",
				platformFeePercent: 10,
				detailsSubmitted: true,
				chargesEnabled: false,
				payoutsEnabled: false,
				phone: String(body.phone ?? ""),
				legalType:
					legalType === "PRIVATE_COMPANY" || legalType === "LIMITED_OR_JOINT_STOCK_COMPANY"
						? legalType
						: "PERSONAL",
				iban: String(body.iban ?? "").replace(/\s/g, ""),
				identityNumber: String(body.identityNumber ?? ""),
				taxOffice: String(body.taxOffice ?? ""),
				taxNumber: String(body.taxNumber ?? ""),
				companyTitle: String(body.companyTitle ?? ""),
				city: String(body.city ?? ""),
				address: String(body.address ?? ""),
				createdAt: now,
				updatedAt: now,
			};
			await vendors(ctx).put(id, vendor);
			const saltBytes = new Uint8Array(16);
			crypto.getRandomValues(saltBytes);
			const salt = [...saltBytes].map((b) => b.toString(16).padStart(2, "0")).join("");
			const hashed = await hashPassword(password, salt);
			await ctx.kv.set(`${AUTH_PREFIX}${id}`, { salt: hashed.salt, hash: hashed.hash });
			return json({ vendor: publicVendor(vendor) }, 201);
		},
	},
	"vendor/login": {
		public: true,
		methods: ["POST"] as const,
		handler: async (routeCtx: RouteContext, ctx: PluginContext) => {
			const body = (routeCtx.input ?? {}) as { email?: string; password?: string };
			const email = String(body.email ?? "").trim().toLowerCase();
			const password = String(body.password ?? "");
			const now = Date.now();
			const failKey = `vendorAuthFail:${email}`;
			const ipKey = `vendorAuthFailIp:${clientIp(routeCtx.request)}`;
			const emailGate = assessLockout((await ctx.kv.get<LockoutState>(failKey)) ?? emptyLockout(), now);
			const ipGate = assessLockout((await ctx.kv.get<LockoutState>(ipKey)) ?? emptyLockout(), now);
			if (emailGate.locked || ipGate.locked) {
				return json({ error: "Çok fazla deneme. 15 dakika sonra yeniden deneyin." }, 429);
			}
			const found = await vendors(ctx).query({ where: { email }, limit: 1 });
			const row = found.items[0];
			const vendor = row ? { ...(row.data as Vendor), id: row.id } : null;
			if (vendor && vendor.onboardingStatus !== "active") {
				return json({ error: "Başvurunuz henüz onaylanmadı" }, 403);
			}
			const auth = vendor
				? await ctx.kv.get<{ salt: string; hash: string }>(`${AUTH_PREFIX}${vendor.id}`)
				: null;
			const dummy = await dummyPasswordHash();
			const ok = await verifyPassword(password, auth?.salt ?? dummy.salt, auth?.hash ?? dummy.hash);
			const signedIn = ok && !!auth && !!vendor;
			const next = recordAttempt(emailGate.state, now, signedIn);
			const nextIp = recordAttempt(ipGate.state, now, signedIn);
			await ctx.kv.set(failKey, next);
			await ctx.kv.set(ipKey, nextIp);
			if (!signedIn || !vendor) {
				const locked =
					(next.lockedUntil != null && now < next.lockedUntil) ||
					(nextIp.lockedUntil != null && now < nextIp.lockedUntil);
				return json(
					{ error: locked ? "Çok fazla deneme. 15 dakika sonra yeniden deneyin." : "E-posta veya şifre hatalı" },
					locked ? 429 : 401,
				);
			}
			const headers = new Headers();
			headers.append("Set-Cookie", await setSession(ctx, vendor.id));
			return json({ vendor: publicVendor(vendor) }, 200, headers);
		},
	},
	"vendor/me": {
		public: true,
		handler: async (routeCtx: RouteContext, ctx: PluginContext) => {
			const id = await readVendorId(ctx, routeCtx.request);
			if (!id) return json({ error: "Giriş gerekli" }, 401);
			const vendor = (await vendors(ctx).get(id)) as Vendor | null;
			if (!vendor) return json({ error: "Satıcı yok" }, 404);
			const ledger = await listVendorLedger(ctx, id);
			return json({ vendor: { ...publicVendor(vendor), id }, ledger });
		},
	},
	"vendor/products": {
		public: true,
		methods: ["POST"] as const,
		handler: async (routeCtx: RouteContext, ctx: PluginContext) => {
			const id = await readVendorId(ctx, routeCtx.request);
			if (!id) return json({ error: "Giriş gerekli" }, 401);
			const vendor = (await vendors(ctx).get(id)) as Vendor | null;
			if (!vendor || vendor.onboardingStatus !== "active") {
				return json({ error: "Satıcı hesabı aktif değil" }, 403);
			}
			const body = (routeCtx.input ?? {}) as {
				title?: string;
				sku?: string;
				priceMinor?: number;
				stock?: number;
				categorySlug?: string;
				brand?: string;
				kdvRate?: number | null;
				weightGrams?: number;
				desi?: number;
				variants?: Array<{
					sku?: string;
					barcode?: string;
					priceMinor?: number;
					stock?: number;
					attributes?: Record<string, string>;
				}>;
			};
			const title = String(body.title ?? "").trim();
			const sku = String(body.sku ?? "").trim();
			const priceMinor = Number(body.priceMinor);
			const categorySlug = String(body.categorySlug ?? "").trim();
			if (!title || !sku || !categorySlug || !Number.isInteger(priceMinor) || priceMinor <= 0) {
				return json({ error: "Başlık, SKU, kategori ve kuruş cinsinden fiyat gerekli" }, 400);
			}
			const variants = Array.isArray(body.variants) ? body.variants : [];
			const kdvRate =
				body.kdvRate === undefined || body.kdvRate === null || body.kdvRate === ("" as unknown)
					? null
					: Number(body.kdvRate);
			if (!ctx.content || typeof ctx.content.create !== "function") {
				return json({ error: "İçerik yazma bu ortamda yok" }, 500);
			}
			try {
				const created = await ctx.content.create(
					"products",
					{
						title,
						type: variants.length > 0 ? "variable" : "simple",
						sku,
						prices: { TRY: { amount: priceMinor } },
						manage_stock: true,
						stock_quantity: Number.isInteger(body.stock) ? body.stock : 20,
						stock_status: "instock",
						backorders: "no",
						weight_grams: Number.isInteger(body.weightGrams) ? body.weightGrams : 500,
						desi: Number.isInteger(body.desi) ? body.desi : 1,
						tax_class: "standard",
						kdv_rate: Number.isFinite(kdvRate as number) ? kdvRate : null,
						brand: String(body.brand ?? "").trim(),
						category_slug: categorySlug,
						featured: false,
						is_downloadable: false,
						is_virtual: false,
						vendor_id: id,
					},
					{ locale: "tr" },
				);
				const now = new Date().toISOString();
				for (const variant of variants) {
					const variantSku = String(variant.sku ?? "").trim();
					const variantPrice = Number(variant.priceMinor);
					if (!variantSku || !Number.isInteger(variantPrice) || variantPrice <= 0) continue;
					const attributes = { ...(variant.attributes ?? {}) };
					if (variant.barcode) attributes.Barkod = String(variant.barcode);
					await putVariant(ctx, {
						id: randomId(),
						productId: created.id,
						sku: variantSku,
						...(variant.barcode ? { barcode: String(variant.barcode) } : {}),
						prices: { TRY: { amount: variantPrice } },
						stockQuantity: Number.isInteger(variant.stock) ? Number(variant.stock) : 10,
						weightGrams: null,
						attributes,
						isActive: true,
						createdAt: now,
						updatedAt: now,
					});
				}
				const publish = (ctx.content as { publish?: (c: string, id: string) => Promise<unknown> }).publish;
				if (typeof publish === "function") {
					try {
						await publish("products", created.id);
					} catch (err) {
						ctx.log.warn("Vendor product stayed draft", {
							error: err instanceof Error ? err.message : String(err),
						});
					}
				}
				return json({ product: created, published: typeof publish === "function" }, 201);
			} catch (err) {
				return json({ error: err instanceof Error ? err.message : "Ürün kaydedilemedi" }, 500);
			}
		},
	},
	"admin/vendors/approve": {
		methods: ["POST"] as const,
		handler: async (routeCtx: RouteContext, ctx: PluginContext) => {
			if (!isAdmin(routeCtx)) return json({ error: "Yalnızca yönetici" }, 403);
			const body = (routeCtx.input ?? {}) as { vendorId?: string };
			const vendorId = String(body.vendorId ?? "");
			const current = (await vendors(ctx).get(vendorId)) as Vendor | null;
			if (!current) return json({ error: "Satıcı yok" }, 404);
			let accountReference = current.paymentAccounts?.iyzico?.accountReference;
			const creds = iyzicoCredentialsFromEnv(
				await loadPaymentProviderCredentials(ctx.kv, "iyzico"),
			);
			if (creds && current.iban && current.identityNumber) {
				accountReference = await createIyzicoSubmerchant(ctx, creds, {
					externalId: vendorId,
					type: current.legalType ?? "PERSONAL",
					name: current.name,
					email: current.email,
					gsmNumber: current.phone || "+905555555555",
					address: current.address || current.city || "Türkiye",
					iban: current.iban,
					identityNumber: current.identityNumber,
					taxOffice: current.taxOffice,
					taxNumber: current.taxNumber,
					companyTitle: current.companyTitle,
				});
			}
			const testPayment =
				typeof process !== "undefined" && process.env.DASHCOMMERCE_TEST_PAYMENT === "1";
			const paymentAccounts = { ...(current.paymentAccounts ?? {}) };
			if (accountReference) {
				paymentAccounts.iyzico = {
					accountReference,
					status: "active",
					currency: "TRY",
					country: "TR",
					updatedAt: new Date().toISOString(),
				};
			}
			if (current.iban) {
				paymentAccounts.paytr = {
					accountReference: current.iban.replace(/\s/g, ""),
					status: "active",
					currency: "TRY",
					country: "TR",
					updatedAt: new Date().toISOString(),
				};
			}
			if (testPayment) {
				paymentAccounts.mock = {
					accountReference: `LOCAL_${vendorId.slice(0, 12)}`,
					status: "active",
					currency: "TRY",
					country: "TR",
					updatedAt: new Date().toISOString(),
				};
			}
			const next: Vendor = {
				...current,
				onboardingStatus: "active",
				...(Object.keys(paymentAccounts).length > 0 ? { paymentAccounts } : {}),
				updatedAt: new Date().toISOString(),
			};
			await vendors(ctx).put(vendorId, next);
			return json({ vendor: { ...next, id: vendorId } });
		},
	},
	"admin/ledger/approve": {
		methods: ["POST"] as const,
		handler: async (routeCtx: RouteContext, ctx: PluginContext) => {
			if (!isAdmin(routeCtx)) return json({ error: "Yalnızca yönetici" }, 403);
			const body = (routeCtx.input ?? {}) as { id?: string };
			const id = String(body.id ?? "");
			const ledger = ctx.storage as unknown as {
				vendor_ledger: {
					get: (rowId: string) => Promise<VendorLedgerEntry | null>;
					put: (rowId: string, row: VendorLedgerEntry) => Promise<void>;
				};
				orders: { get: (orderId: string) => Promise<Order | null> };
			};
			const pending = await ledger.vendor_ledger.get(id);
			if (!pending) return json({ error: "Kayıt yok" }, 404);
			if (pending.kind !== "hakedis") return json({ error: "Yalnızca hakediş onaylanır" }, 409);
			if (pending.status !== "pending") return json({ error: "Bu kayıt zaten işlendi" }, 409);

			const paytr = pending.providerId === "paytr";
			const iyzicoCreds = pending.providerId === "iyzico" && pending.paymentTransactionId
				? iyzicoCredentialsFromEnv(await loadPaymentProviderCredentials(ctx.kv, "iyzico"))
				: null;
			const callsProvider = paytr || Boolean(iyzicoCreds);
			if (callsProvider && !(await claimLedgerLock(ctx, id))) {
				return json({ error: "Onay zaten işleniyor" }, 409);
			}
			if (paytr) {
				const creds = paytrCredentialsFromEnv(await loadPaymentProviderCredentials(ctx.kv, "paytr"));
				const order = await ledger.orders.get(String(pending.orderId ?? ""));
				const vendor = pending.vendorId ? ((await vendors(ctx).get(pending.vendorId)) as Vendor | null) : null;
				if (!creds || !order || !vendor?.iban) {
					await releaseLedgerLock(ctx, id);
					return json({ error: "PayTR transferi için anahtar, sipariş ve IBAN gerekli" }, 409);
				}
				let transfer: { ok: true; transId: string } | { ok: false; error: string };
				try {
					transfer = await requestPaytrTransfer(ctx, creds, {
						merchantOid: order.paymentReference || order.id,
						transId: id,
						submerchantAmountMinor: pending.amount?.amount ?? 0,
						totalAmountMinor: order.total.amount,
						transferName: vendor.companyTitle || vendor.name,
						transferIban: vendor.iban,
					});
				} catch (err) {
					await releaseLedgerLock(ctx, id);
					return json({ error: err instanceof Error ? err.message : "PayTR transferi başarısız" }, 502);
				}
				if (!transfer.ok) {
					await releaseLedgerLock(ctx, id);
					return json({ error: transfer.error }, 502);
				}
			}
			if (pending.providerId === "iyzico" && pending.paymentTransactionId && iyzicoCreds) {
				try {
					await approveIyzicoItem(ctx, iyzicoCreds, pending.paymentTransactionId);
				} catch (err) {
					await releaseLedgerLock(ctx, id);
					return json({ error: err instanceof Error ? err.message : "Hakediş onayı başarısız" }, 502);
				}
			}
			const entry = await approveLedgerEntry(ctx, id);
			if (!entry) return json({ error: "Bu kayıt zaten işlendi" }, 409);
			if (entry.providerId === "paytr") {
				const withTransfer = { ...entry, paymentTransactionId: id || entry.id };
				await ledger.vendor_ledger.put(entry.id, withTransfer);
			}
			return json({ entry });
		},
	},
};
