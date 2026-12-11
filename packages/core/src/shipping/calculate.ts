/**
 * Shipping rate calculator.
 *
 * Given a cart + an ordered list of zones, pick the first zone whose
 * locations match the cart's shipping address, then return the list of
 * applicable method rates.
 */

import { add, money, zero, type Money } from "../money";
import type {
	Address,
	CartLineItem,
	ShippingMethod,
	ShippingRateOption,
	ShippingZone,
} from "../types";

export function matchesZone(address: Address, zone: ShippingZone): boolean {
	for (const loc of zone.locations) {
		if (loc.country !== address.country) continue;
		if (!loc.regions || loc.regions.length === 0) return true;
		if (loc.regions.includes(address.region)) return true;
	}
	return false;
}

export function pickZone(
	address: Address,
	zones: ShippingZone[],
): ShippingZone | null {
	const sorted = [...zones].sort((a, b) => a.order - b.order);
	for (const zone of sorted) {
		if (matchesZone(address, zone)) return zone;
	}
	return null;
}

/** Physical lines grouped by vendor. Platform-owned lines share one group. */
function shipmentGroups(items: CartLineItem[]): CartLineItem[][] {
	const physical = items.filter((item) => !item.isDigital);
	const source = physical.length > 0 ? physical : items;
	const map = new Map<string, CartLineItem[]>();
	for (const item of source) {
		const key = item.vendorId ?? "platform";
		const list = map.get(key) ?? [];
		list.push(item);
		map.set(key, list);
	}
	return map.size > 0 ? [...map.values()] : [[]];
}

function cartSubtotal(items: CartLineItem[], currency: string): Money {
	let total = 0;
	for (const item of items) total += item.lineSubtotal.amount;
	return money(currency, total);
}

function cartWeightGrams(items: CartLineItem[]): number {
	let total = 0;
	for (const item of items) {
		const grams = item.weightGrams ?? 0;
		total += grams * item.quantity;
	}
	return total;
}

/** Chargeable desi: the higher of stated desi and kilograms, times quantity. */
export function shipmentDesi(items: CartLineItem[]): number {
	let total = 0;
	for (const item of items) {
		const fromWeight = (item.weightGrams ?? 0) / 1000;
		const desi = Math.max(item.desi ?? 0, fromWeight);
		total += desi * item.quantity;
	}
	return total;
}

function bandAmount(
	bands: Array<{ maxDesi: number; amount: Money }>,
	desi: number,
	currency: string,
): number | null {
	const usable = bands
		.filter((band) => band.amount.currency === currency && Number.isFinite(band.maxDesi))
		.sort((a, b) => a.maxDesi - b.maxDesi);
	if (usable.length === 0) return null;
	const match = usable.find((band) => desi <= band.maxDesi) ?? usable[usable.length - 1];
	return match?.amount.amount ?? null;
}

export interface CalculateRatesInput {
	items: CartLineItem[];
	currency: string;
	methods: ShippingMethod[];
	couponsGiveFreeShipping?: boolean;
}

export function calculateRates(input: CalculateRatesInput): ShippingRateOption[] {
	const subtotal = cartSubtotal(input.items, input.currency);
	const weightGrams = cartWeightGrams(input.items);
	const options: ShippingRateOption[] = [];

	// A method priced in another currency can't be offered: its amount would
	// be added to a cart in a different currency and fail the totals.
	const inCartCurrency = (m: Money | undefined) => !m || m.currency === input.currency;

	for (const method of input.methods) {
		if (!method.enabled) continue;
		const cfg = method.config;

		if (input.couponsGiveFreeShipping) {
			options.push({
				methodId: method.id,
				label: method.title,
				amount: zero(input.currency),
			});
			continue;
		}

		if (cfg.type === "flat_rate") {
			if (!inCartCurrency(cfg.amount)) continue;
			const groups = shipmentGroups(input.items);
			let totalMinor = 0;
			for (const group of groups) {
				const groupMinor = cartSubtotal(group, input.currency).amount;
				const freeOver = cfg.freeOver;
				if (
					freeOver &&
					freeOver.currency === input.currency &&
					groupMinor >= freeOver.amount
				) {
					continue;
				}
				const fromBand = cfg.bands ? bandAmount(cfg.bands, shipmentDesi(group), input.currency) : null;
				totalMinor += fromBand ?? cfg.amount.amount;
			}
			const label =
				groups.length > 1 ? `${method.title} (${groups.length} satıcı)` : method.title;
			options.push({
				methodId: method.id,
				label,
				amount: money(input.currency, totalMinor),
			});
		} else if (cfg.type === "free_shipping") {
			const min = cfg.minimumAmount;
			if (!inCartCurrency(min)) continue;
			const qualifies = !min || subtotal.amount >= min.amount;
			if (qualifies) {
				options.push({
					methodId: method.id,
					label: method.title,
					amount: zero(input.currency),
				});
			}
		} else if (cfg.type === "local_pickup") {
			if (!inCartCurrency(cfg.amount)) continue;
			options.push({
				methodId: method.id,
				label: method.title,
				amount: cfg.amount ?? zero(input.currency),
			});
		} else if (cfg.type === "weight_based") {
			if (cfg.currency !== input.currency || !inCartCurrency(cfg.base)) continue;
			const variable = money(cfg.currency, Math.round(cfg.perGram * weightGrams));
			options.push({
				methodId: method.id,
				label: method.title,
				amount: add(cfg.base, variable),
			});
		}
	}

	return options;
}
