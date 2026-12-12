/**
 * Marketplace ledger for providers other than Stripe.
 *
 * Stripe payouts still land in `vendor_payouts`. A split payment here writes
 * two rows per vendor: the vendor's share (hakediş, pending until an admin
 * approves the payout) and the platform commission.
 */

import type { PluginContext, StorageCollection } from "emdash";
import { money } from "../money";
import type { CartState, CurrencyCode, Money, Order } from "../types";
import { randomId } from "../util/ids";
import { computeProviderSplit } from "./provider-split";

export type LedgerKind = "hakedis" | "komisyon";
export type LedgerStatus = "pending" | "approved" | "cancelled";

export interface VendorLedgerEntry {
	id: string;
	vendorId: string;
	orderId: string;
	orderNumber: string;
	kind: LedgerKind;
	amount: Money;
	status: LedgerStatus;
	providerId: string;
	accountReference?: string;
	/** iyzico paymentTransactionId, when the charge has been retrieved. */
	paymentTransactionId?: string;
	dedupKey: string;
	createdAt: string;
	updatedAt: string;
}

type LedgerStore = StorageCollection<VendorLedgerEntry>;

function store(ctx: PluginContext): LedgerStore {
	return (ctx.storage as unknown as { vendor_ledger: LedgerStore }).vendor_ledger;
}

export async function recordMarketplaceLedger(
	ctx: PluginContext,
	order: Order,
	cart: CartState,
): Promise<void> {
	if (!cart.items.some((item) => item.vendorId)) return;
	const providerId = order.providerId ?? "stripe";
	if (providerId === "stripe") return;
	let plan: Awaited<ReturnType<typeof computeProviderSplit>>;
	try {
		plan = await computeProviderSplit(ctx, cart, providerId);
	} catch (err) {
		ctx.log.warn("Marketplace ledger skipped", {
			orderId: order.id,
			error: err instanceof Error ? err.message : String(err),
		});
		return;
	}
	const now = new Date().toISOString();
	const currency = order.currency as CurrencyCode;
	for (const allocation of plan.allocations) {
		const lines = cart.items.filter((item) => item.vendorId === allocation.vendorId);
		const subtotal = lines.reduce((sum, line) => sum + line.lineSubtotal.amount, 0);
		const commission = subtotal - allocation.amountMinor;
		await putRow(ctx, {
			vendorId: allocation.vendorId,
			order,
			kind: "hakedis",
			amount: money(currency, allocation.amountMinor),
			providerId,
			accountReference: allocation.accountReference,
			now,
		});
		if (commission > 0) {
			await putRow(ctx, {
				vendorId: allocation.vendorId,
				order,
				kind: "komisyon",
				amount: money(currency, commission),
				providerId,
				now,
			});
		}
	}
}

async function putRow(
	ctx: PluginContext,
	input: {
		vendorId: string;
		order: Order;
		kind: LedgerKind;
		amount: Money;
		providerId: string;
		accountReference?: string;
		now: string;
	},
): Promise<void> {
	const dedupKey = `${input.order.id}:${input.vendorId}:${input.kind}`;
	const existing = await store(ctx).query({ where: { dedupKey }, limit: 1 });
	if (existing.items.length > 0) return;
	const id = randomId();
	const row: VendorLedgerEntry = {
		id,
		vendorId: input.vendorId,
		orderId: input.order.id,
		orderNumber: input.order.orderNumber,
		kind: input.kind,
		amount: input.amount,
		status: "pending",
		providerId: input.providerId,
		...(input.accountReference ? { accountReference: input.accountReference } : {}),
		dedupKey,
		createdAt: input.now,
		updatedAt: input.now,
	};
	await store(ctx).put(id, row);
}

export async function listVendorLedger(
	ctx: PluginContext,
	vendorId: string,
): Promise<VendorLedgerEntry[]> {
	const result = await store(ctx).query({ where: { vendorId }, limit: 200 });
	return result.items.map((row) => ({ ...(row.data as VendorLedgerEntry), id: row.id }));
}

export async function approveLedgerEntry(
	ctx: PluginContext,
	id: string,
): Promise<VendorLedgerEntry | null> {
	const current = (await store(ctx).get(id)) as VendorLedgerEntry | null;
	if (!current) return null;
	if (current.status !== "pending") return null;
	if (current.kind !== "hakedis") return { ...current, id };
	const next: VendorLedgerEntry = {
		...current,
		id,
		status: "approved",
		updatedAt: new Date().toISOString(),
	};
	await store(ctx).put(id, next);
	return next;
}
