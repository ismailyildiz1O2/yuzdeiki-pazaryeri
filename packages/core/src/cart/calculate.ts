/**
 * Cart totals pipeline — pure functions, currency-aware.
 *
 *   line subtotals → subtotal
 *   subtotal − (coupon discounts) = taxable amount
 *   shipping from chosen method
 *   tax over (items + optionally shipping)
 *   total = subtotal − discounts + shipping + tax
 *
 * Results are written back onto the returned CartState (immutable — we
 * return a new object). Callers persist via `cart/store.save`.
 */

import { add, money, mul, percent as pct, sub, sum, zero } from "../money";
import type { AppliedCoupon, CartLineItem, CartState, Money, TaxLine } from "../types";

export interface PricingPolicy {
	taxMode: "flat" | "table" | "stripe_tax";
	flatTaxPercent?: number;
	taxAppliesToShipping?: boolean;
	/**
	 * Shelf prices already include tax. The charged total does not add tax
	 * again; `taxTotal` is the extracted amount (KDV) for the invoice.
	 */
	taxInclusive?: boolean;
	/** Present when totals are recomputed from a cart. Enables per-line KDV. */
	items?: CartLineItem[];
	discount?: Money;
	/** Called for "table" mode; returns tax lines given taxable base + context. */
	taxResolver?: (args: {
		base: Money;
		currency: string;
		shippingClassesInCart: string[];
	}) => TaxLine[];
}

export function lineSubtotal(item: CartLineItem): Money {
	return mul(item.unitPrice, item.quantity);
}

export function computeSubtotal(items: CartLineItem[], currency: string): Money {
	if (items.length === 0) return zero(currency);
	return sum(items.map(lineSubtotal), currency);
}

export function computeDiscountTotal(coupons: AppliedCoupon[], currency: string): Money {
	if (coupons.length === 0) return zero(currency);
	return sum(
		coupons.map((c) => c.discountAmount),
		currency,
	);
}

export function computeShippingTotal(cart: Pick<CartState, "shippingMethod" | "currency">): Money {
	return cart.shippingMethod?.amount ?? zero(cart.currency);
}

/**
 * Inclusive (or exclusive) KDV grouped by the rate stamped on each line.
 * Used when at least one line carries `taxRate`, including 0. Lines without
 * a rate use the flat fallback. Returns null when no line has a rate so the
 * single-rate path stays unchanged.
 */
function lineTaxFromPolicy(
	policy: PricingPolicy & { items?: CartLineItem[]; discount?: Money },
): { lines: TaxLine[]; total: Money } | null {
	const items = policy.items ?? [];
	if (!items.some((item) => typeof item.taxRate === "number")) return null;
	const currency = items[0]?.lineSubtotal.currency ?? policy.discount?.currency ?? "TRY";
	const gross = items.reduce((sum, item) => sum + item.lineSubtotal.amount, 0);
	const discount = Math.min(policy.discount?.amount ?? 0, gross);
	let discountLeft = discount;
	const byRate = new Map<number, number>();
	items.forEach((item, index) => {
		const isLast = index === items.length - 1;
		const share = gross <= 0 ? 0 : isLast
			? discountLeft
			: Math.round((discount * item.lineSubtotal.amount) / gross);
		discountLeft -= share;
		const base = Math.max(0, item.lineSubtotal.amount - share);
		const rate = typeof item.taxRate === "number" ? item.taxRate : (policy.flatTaxPercent ?? 0);
		const extracted = policy.taxInclusive
			? rate <= 0
				? 0
				: Math.round((base * rate) / (100 + rate))
			: Math.round((base * rate) / 100);
		byRate.set(rate, (byRate.get(rate) ?? 0) + extracted);
	});
	const lines: TaxLine[] = [...byRate.entries()]
		.sort((a, b) => a[0] - b[0])
		.map(([rate, amount]) => ({
			label: "KDV",
			amount: money(currency, amount),
			rate,
		}));
	if (policy.taxInclusive) return { lines, total: zero(currency) };
	const total = lines.reduce((sum, line) => sum + line.amount.amount, 0);
	return { lines, total: money(currency, total) };
}

export function computeTax(
	taxableAmount: Money,
	shipping: Money,
	policy: PricingPolicy,
): { lines: TaxLine[]; total: Money } {
	if (taxableAmount.amount < 0) {
		return { lines: [], total: zero(taxableAmount.currency) };
	}
	const base = policy.taxAppliesToShipping ? add(taxableAmount, shipping) : taxableAmount;
	const lineTax = lineTaxFromPolicy(policy);
	if (lineTax) return lineTax;

	if (policy.taxMode === "flat") {
		const rate = policy.flatTaxPercent ?? 0;
		if (policy.taxInclusive) {
			const extracted =
				rate <= 0
					? zero(base.currency)
					: money(base.currency, Math.round((base.amount * rate) / (100 + rate)));
			const line: TaxLine = { label: "KDV", amount: extracted, rate };
			return { lines: [line], total: zero(base.currency) };
		}
		if (rate === 0) return { lines: [], total: zero(base.currency) };
		const amount = pct(base, rate);
		const line: TaxLine = { label: "Tax", amount, rate };
		return { lines: [line], total: amount };
	}
	if (policy.taxMode === "table" && policy.taxResolver) {
		const lines = policy.taxResolver({
			base,
			currency: base.currency,
			shippingClassesInCart: [],
		});
		const total = lines.length
			? sum(
					lines.map((l) => l.amount),
					base.currency,
				)
			: zero(base.currency);
		return { lines, total };
	}
	// stripe_tax path resolves downstream during checkout, not here.
	return { lines: [], total: zero(base.currency) };
}

/**
 * Recompute totals for a cart. Does NOT re-fetch product prices — the caller
 * has already stamped `unitPrice` and `lineSubtotal` on each item by the
 * time we reach here. This keeps the function pure and fast.
 */
export function recalculate(cart: CartState, policy: PricingPolicy = { taxMode: "flat" }): CartState {
	const cc = cart.currency;
	const subtotal = computeSubtotal(cart.items, cc);
	const discountTotal = computeDiscountTotal(cart.coupons, cc);
	const taxable = sub(subtotal, discountTotal);
	const shippingTotal = computeShippingTotal(cart);
	const { lines, total: taxTotal } = computeTax(taxable, shippingTotal, {
		...policy,
		items: cart.items,
		discount: discountTotal,
	});
	const total = add(add(sub(subtotal, discountTotal), shippingTotal), taxTotal);
	return {
		...cart,
		subtotal,
		discountTotal,
		taxLines: lines,
		taxTotal,
		shippingTotal,
		total: money(cc, Math.max(0, total.amount)),
	};
}
