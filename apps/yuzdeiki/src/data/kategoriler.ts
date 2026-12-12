/** Storefront category tree. Slugs match the seeded taxonomy and the KDV map in core. */
export interface Kategori {
	slug: string;
	label: string;
	parent?: string;
	kdv: number;
}

export const KATEGORILER: Kategori[] = [
	{ slug: "kitap-kirtasiye", label: "Kitap & Kırtasiye", kdv: 20 },
	{ slug: "kitap", label: "Kitap", parent: "kitap-kirtasiye", kdv: 0 },
	{ slug: "kirtasiye", label: "Kırtasiye", parent: "kitap-kirtasiye", kdv: 20 },
	{ slug: "elektronik", label: "Elektronik", kdv: 20 },
	{ slug: "telefon", label: "Telefon", parent: "elektronik", kdv: 20 },
	{ slug: "bilgisayar", label: "Bilgisayar", parent: "elektronik", kdv: 20 },
	{ slug: "moda", label: "Moda / Giyim", kdv: 10 },
	{ slug: "giyim", label: "Giyim", parent: "moda", kdv: 10 },
	{ slug: "ayakkabi", label: "Ayakkabı", parent: "moda", kdv: 10 },
	{ slug: "ev-yasam", label: "Ev & Yaşam", kdv: 20 },
	{ slug: "kozmetik", label: "Kozmetik", kdv: 20 },
	{ slug: "anne-bebek", label: "Anne & Bebek", kdv: 10 },
	{ slug: "spor", label: "Spor", kdv: 20 },
	{ slug: "oyuncak", label: "Oyuncak", kdv: 20 },
	{ slug: "super-market", label: "Süpermarket", kdv: 20 },
	{ slug: "temel-gida", label: "Temel gıda", parent: "super-market", kdv: 1 },
];

export function childrenOf(slug: string): Kategori[] {
	return KATEGORILER.filter((item) => item.parent === slug);
}

export function kategoriLabel(slug: string): string {
	return KATEGORILER.find((item) => item.slug === slug)?.label ?? slug;
}
