/**
 * Plugin lifecycle hooks — install + activate.
 *
 *   plugin:install — fires once when the plugin is first registered:
 *     - Seed default settings where not already set.
 *     - Create a default shipping zone so the storefront has a rate to
 *       show on first product.
 *     - Rotate signing secrets for download / subscription / cart-restore
 *       tokens (only if missing — never overwrite existing secrets).
 *     - Schedule the cron tasks from phases 6 + 11.
 *
 *   plugin:activate — fires on every server boot. We use it to re-assert
 *     the cron schedule (idempotent) so removing + re-adding the plugin
 *     works without a separate install run.
 */

import type { PluginContext } from "emdash";
import { ABANDONED_CART_SCAN, SWEEP_STOCK_LOCKS } from "./cron";

/** Event is the empty LifecycleEvent. */
export interface LifecycleEvent {}

async function setIfMissing<T>(
	ctx: PluginContext,
	key: string,
	value: T,
): Promise<void> {
	const current = await ctx.kv.get<T>(key);
	if (current === null || current === undefined) {
		await ctx.kv.set(key, value);
	}
}

async function rotateSecretIfMissing(ctx: PluginContext, key: string): Promise<void> {
	const existing = await ctx.kv.get<string>(key);
	if (existing) return;
	const bytes = new Uint8Array(32);
	crypto.getRandomValues(bytes);
	let hex = "";
	for (const b of bytes) hex += b.toString(16).padStart(2, "0");
	await ctx.kv.set(key, hex);
}

async function ensureDefaultShippingZone(ctx: PluginContext): Promise<void> {
	const zonesStore = (
		ctx.storage as unknown as {
			shipping_zones: {
				query(opts: { limit: number }): Promise<{ items: unknown[] }>;
				put(id: string, data: unknown): Promise<void>;
			};
		}
	).shipping_zones;
	const methodsStore = (
		ctx.storage as unknown as {
			shipping_methods: {
				query(opts: { limit: number }): Promise<{ items: unknown[] }>;
				put(id: string, data: unknown): Promise<void>;
			};
		}
	).shipping_methods;

	const existingZones = await zonesStore.query({ limit: 1 });
	if (existingZones.items.length > 0) return;

	const now = new Date().toISOString();

	await zonesStore.put("tr-domestic", {
		id: "tr-domestic",
		name: "Türkiye",
		locations: [{ country: "TR" }],
		order: 0,
		createdAt: now,
		updatedAt: now,
	});

	// Flat TRY rates. freeOver is per vendor shipment: a vendor whose own
	// subtotal reaches the threshold ships free; other vendors still pay.
	const carriers: Array<{ id: string; title: string; amount: number; order: number }> = [
		{ id: "yurtici", title: "Yurtiçi Kargo", amount: 4990, order: 0 },
		{ id: "aras", title: "Aras Kargo", amount: 5490, order: 1 },
		{ id: "mng", title: "MNG Kargo", amount: 5290, order: 2 },
		{ id: "ptt", title: "PTT Kargo", amount: 3990, order: 3 },
		{ id: "surat", title: "Sürat Kargo", amount: 4590, order: 4 },
	];
	for (const carrier of carriers) {
		await methodsStore.put(carrier.id, {
			id: carrier.id,
			zoneId: "tr-domestic",
			title: carrier.title,
			type: "flat_rate",
			enabled: true,
			config: {
				type: "flat_rate",
				amount: { currency: "TRY", amount: carrier.amount },
				freeOver: { currency: "TRY", amount: 150_000 },
				bands: [
					{ maxDesi: 3, amount: { currency: "TRY", amount: carrier.amount } },
					{ maxDesi: 10, amount: { currency: "TRY", amount: carrier.amount + 4000 } },
					{ maxDesi: 30, amount: { currency: "TRY", amount: carrier.amount + 10000 } },
				],
			},
			order: carrier.order,
			createdAt: now,
			updatedAt: now,
		});
	}
}

async function scheduleCronTasks(ctx: PluginContext): Promise<void> {
	if (!ctx.cron) {
		ctx.log.warn("ctx.cron unavailable — skipping schedule registration");
		return;
	}
	try {
		await ctx.cron.schedule(SWEEP_STOCK_LOCKS, { schedule: "*/5 * * * *" });
		await ctx.cron.schedule(ABANDONED_CART_SCAN, { schedule: "0 * * * *" });
	} catch (err) {
		ctx.log.warn("Cron schedule registration failed", {
			error: err instanceof Error ? err.message : String(err),
		});
	}
}

export async function onInstall(
	_event: LifecycleEvent,
	ctx: PluginContext,
): Promise<void> {
	// Store + currency defaults. This fork sells in Turkey.
	await setIfMissing(ctx, "settings:paymentProvider", "paytr");
	await setIfMissing(ctx, "settings:defaultCurrency", "TRY");
	await setIfMissing(ctx, "settings:enabledCurrencies", ["TRY"]);
	await setIfMissing(ctx, "settings:storeCountry", "TR");
	await setIfMissing(ctx, "settings:taxInclusive", true);

	// Tax.
	await setIfMissing(ctx, "settings:taxMode", "flat");
	await setIfMissing(ctx, "settings:flatTaxRatePercent", 20);
	await setIfMissing(ctx, "settings:taxAppliesToShipping", false);

	// Inventory + review policy.
	await setIfMissing(ctx, "settings:reviewsRequireApproval", true);
	await setIfMissing(ctx, "settings:reviewsRequirePurchase", false);

	// Downloads.
	await setIfMissing(ctx, "settings:downloadTokenTtlHours", 24);
	await setIfMissing(ctx, "settings:downloadMaxUses", 3);
	await setIfMissing(ctx, "settings:downloadGrantExpiryDays", 30);

	// Abandoned cart.
	await setIfMissing(ctx, "settings:abandonedCartDelayHours", 4);
	await setIfMissing(ctx, "settings:abandonedCartTokenTtlDays", 7);

	// Connect.
	await setIfMissing(ctx, "settings:connectEnabled", false);
	await setIfMissing(ctx, "settings:connectPlatformFeePercent", 10);

	// Signing secrets — 32 bytes hex, rotate only if missing.
	await rotateSecretIfMissing(ctx, "state:downloadSigningSecret");
	await rotateSecretIfMissing(ctx, "state:subscriptionSigningSecret");
	await rotateSecretIfMissing(ctx, "state:cartRestoreSigningSecret");

	// Order number counter — one-time initialization.
	await setIfMissing(ctx, "state:orderNumberCounter", 1000);

	// Seed a default shipping zone so storefront has something to return.
	try {
		await ensureDefaultShippingZone(ctx);
	} catch (err) {
		ctx.log.warn("Default shipping zone seed failed", {
			error: err instanceof Error ? err.message : String(err),
		});
	}

	await scheduleCronTasks(ctx);

	ctx.log.info("DashCommerce installed and ready.");
}

/**
 * Re-assert cron schedules on every activation. Stripe keys and other
 * operator inputs aren't touched here — only the periodic jobs, which
 * are idempotent in emdash's scheduler.
 */
export async function onActivate(
	_event: LifecycleEvent,
	ctx: PluginContext,
): Promise<void> {
	await scheduleCronTasks(ctx);
	ctx.log.debug("DashCommerce activated.");
}
