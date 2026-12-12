/**
 * Turkey marketplace defaults. Shelf prices include KDV. A product rate
 * wins, then its category, then a parent category, then the general rate.
 * Commission works the same way and then falls back to the vendor rate
 * and the store default.
 *
 * Admins override either map in settings (`categoryKdvRates`,
 * `categoryCommissionRates`). A saved key replaces the default; a missing
 * key keeps it.
 */

export const GENERAL_KDV_PERCENT = 20;

/** Child slug → parent slug. The walk stops at a rate or the root. */
export const CATEGORY_PARENT: Record<string, string> = {
	kitap: "kitap-kirtasiye",
	kirtasiye: "kitap-kirtasiye",
	telefon: "elektronik",
	bilgisayar: "elektronik",
	giyim: "moda",
	ayakkabi: "moda",
	"temel-gida": "super-market",
};

/** Printed books 0% (KDV Kanunu md. 13/n). Basic food 1%. Clothing 10%. Else 20%. */
export const DEFAULT_CATEGORY_KDV: Record<string, number> = {
	kitap: 0,
	"temel-gida": 1,
	moda: 10,
	giyim: 10,
	ayakkabi: 10,
	"anne-bebek": 10,
};

export const DEFAULT_CATEGORY_COMMISSION: Record<string, number> = {
	kitap: 8,
	kirtasiye: 10,
	elektronik: 12,
	telefon: 12,
	bilgisayar: 12,
	moda: 15,
	giyim: 15,
	ayakkabi: 15,
	"ev-yasam": 12,
	kozmetik: 18,
	"anne-bebek": 10,
	spor: 12,
	oyuncak: 12,
	"super-market": 8,
	"temel-gida": 6,
};

export const CATEGORY_ATTRIBUTES: Record<string, string[]> = {
	giyim: ["Beden", "Renk"],
	ayakkabi: ["Numara", "Renk"],
	telefon: ["Renk", "Hafıza"],
	kozmetik: ["Hacim"],
};

export function mergeRateMap(
	defaults: Record<string, number>,
	saved: Record<string, number> | null | undefined,
): Record<string, number> {
	return { ...defaults, ...(saved ?? {}) };
}

export function lookupCategoryRate(
	slug: string | undefined,
	map: Record<string, number>,
): number | undefined {
	let current = slug?.trim();
	const seen = new Set<string>();
	while (current && !seen.has(current)) {
		seen.add(current);
		const rate = map[current];
		if (typeof rate === "number" && Number.isFinite(rate)) return rate;
		current = CATEGORY_PARENT[current];
	}
	return undefined;
}

export function resolveKdvPercent(
	explicit: number | null | undefined,
	categorySlug: string | undefined,
	savedMap: Record<string, number> | null | undefined,
): number {
	if (typeof explicit === "number" && Number.isFinite(explicit) && explicit >= 0 && explicit <= 100) {
		return explicit;
	}
	const found = lookupCategoryRate(categorySlug, mergeRateMap(DEFAULT_CATEGORY_KDV, savedMap));
	return found ?? GENERAL_KDV_PERCENT;
}

export function resolveCommissionPercent(
	categorySlug: string | undefined,
	vendorPercent: number,
	globalPercent: number,
	savedMap: Record<string, number> | null | undefined,
): number {
	const found = lookupCategoryRate(
		categorySlug,
		mergeRateMap(DEFAULT_CATEGORY_COMMISSION, savedMap),
	);
	if (typeof found === "number") return found;
	if (vendorPercent > 0) return vendorPercent;
	return globalPercent;
}
