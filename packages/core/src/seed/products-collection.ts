/**
 * `defineProductsCollection` — helper that generates the products content
 * collection schema to paste into the host emdash site's `seed.json`.
 *
 * Plugins cannot declare host content collections themselves, so we provide
 * a function the user can call from anywhere to produce the exact schema
 * dashcommerce expects. If the shape is ever customized upstream, this
 * helper stays the source of truth.
 *
 * Usage (in a one-off script, or logged from the admin Settings page):
 *
 * ```ts
 * import { defineProductsCollection } from "@dashcommerce/core";
 *
 * console.log(JSON.stringify(defineProductsCollection(), null, 2));
 * ```
 *
 * Then paste the result under `collections` in `seed.json` and
 * `bun emdash seed` to apply.
 */

import type { CurrencyCode } from "../money";
import type { ProductType } from "../types";

export interface DefineProductsCollectionOptions {
	/**
	 * Collection slug. Defaults to "products". Override if you need multiple
	 * product catalogs (e.g. `products-retail` + `products-wholesale`).
	 */
	slug?: string;
	/** Singular and plural labels shown in the admin. */
	label?: string;
	labelSingular?: string;
	/**
	 * Public URL structure for individual products on the storefront. Used by
	 * emdash for the "Preview" link in the content editor, menu resolution
	 * and sitemap generation. Must contain `{slug}`.
	 *
	 * Defaults to `/shop/{slug}` to match the route shipped in the
	 * dashcommerce starter (`src/pages/shop/[slug].astro`). Override if your
	 * storefront uses a different path, e.g. `/products/{slug}` or
	 * `/store/{slug}`.
	 */
	urlPattern?: string;
	/**
	 * Currencies to surface as UI hints in the JSON price-map field. Does not
	 * restrict what the plugin will accept at runtime — that's controlled by
	 * the `enabledCurrencies` setting.
	 */
	suggestedCurrencies?: CurrencyCode[];
	/** Include a taxonomy reference to `product_category`. Defaults to true. */
	withCategories?: boolean;
	/** Include a taxonomy reference to `product_tag`. Defaults to true. */
	withTags?: boolean;
}

const ALL_PRODUCT_TYPES: ProductType[] = [
	"simple",
	"variable",
	"grouped",
	"external",
	"subscription",
];

export function defineProductsCollection(
	options: DefineProductsCollectionOptions = {},
): Record<string, unknown> {
	const slug = options.slug ?? "products";
	const label = options.label ?? "Ürünler";
	const labelSingular = options.labelSingular ?? "Ürün";
	const urlPattern = options.urlPattern ?? "/shop/{slug}";
	// suggestedCurrencies is now vestigial — the price editor widget reads
	// the live `enabledCurrencies` setting at runtime. Kept in the options
	// surface so existing callers don't break.
	void options.suggestedCurrencies;
	const withCategories = options.withCategories ?? true;
	const withTags = options.withTags ?? true;

	const fields: Record<string, unknown>[] = [
		{
			slug: "title",
			label: "Başlık",
			type: "string",
			required: true,
			searchable: true,
		},
		{
			slug: "featured_image",
			label: "Kapak görseli",
			type: "image",
			help: "Ürün sayfasında ve vitrinde kullanılan kapak görseli.",
		},
		// Emdash's repeater field type doesn't allow `image` sub-fields (only
		// primitive scalars are permitted inside a repeater). Rather than ship
		// a custom multi-image widget, we expose four extra optional image
		// slots alongside the featured image. The storefront shows every slot
		// that's set as a gallery thumbnail and falls back gracefully when
		// none are configured.
		{
			slug: "gallery_2",
			label: "Galeri görseli 2",
			type: "image",
		},
		{
			slug: "gallery_3",
			label: "Galeri görseli 3",
			type: "image",
		},
		{
			slug: "gallery_4",
			label: "Galeri görseli 4",
			type: "image",
		},
		{
			slug: "gallery_5",
			label: "Galeri görseli 5",
			type: "image",
		},
		{
			slug: "description",
			label: "Açıklama",
			type: "portableText",
			searchable: true,
		},
		{
			slug: "type",
			label: "Ürün türü",
			type: "select",
			required: true,
			options: ALL_PRODUCT_TYPES.map((t) => ({
				value: t,
				label:
					{
						simple: "Basit",
						variable: "Varyasyonlu",
						grouped: "Grup",
						external: "Dış bağlantı",
						subscription: "Abonelik",
					}[t] ?? t,
			})),
			default: "simple",
		},
		{
			slug: "sku",
			label: "SKU",
			type: "string",
			required: true,
			unique: true,
			help: "Stok kodu. Tüm ürünlerde benzersiz olmalıdır.",
		},
		{
			slug: "prices",
			label: "Fiyatlar",
			type: "json",
			required: true,
			widget: "dashcommerce:price-map",
			help: "Mağazanın kabul ettiği her para birimine fiyat girin. Fiyatı olmayan para biriminde ürün sepete eklenemez. Tutarlar kuruştur.",
		},
		{
			slug: "manage_stock",
			label: "Stok takibi",
			type: "boolean",
			default: true,
		},
		{
			slug: "stock_quantity",
			label: "Stok adedi",
			type: "integer",
		},
		{
			slug: "stock_status",
			label: "Stok durumu",
			type: "select",
			required: true,
			default: "instock",
			options: [
				{ value: "instock", label: "Stokta" },
				{ value: "outofstock", label: "Stokta yok" },
				{ value: "onbackorder", label: "Sipariş üzerine" },
			],
		},
		{
			slug: "backorders",
			label: "Ön sipariş",
			type: "select",
			default: "no",
			options: [
				{ value: "no", label: "İzin verme" },
				{ value: "notify", label: "İzin ver, müşteriyi uyar" },
				{ value: "yes", label: "İzin ver" },
			],
		},
		{
			slug: "low_stock_threshold",
			label: "Düşük stok eşiği",
			type: "integer",
			help: "Stok bu değerin altına düşünce düşük stok uyarısı çıkar.",
		},
		{
			slug: "weight_grams",
			label: "Ağırlık (g)",
			type: "integer",
			help: "Ağırlığa göre kargo hesabında kullanılır.",
		},
		{
			slug: "tax_class",
			label: "Vergi sınıfı",
			type: "string",
			default: "standard",
		},
		{
			slug: "shipping_class_slug",
			label: "Kargo sınıfı",
			type: "string",
			help: "DashCommerce → Kargo altındaki bir kargo sınıfının kısa adıyla aynı olmalıdır.",
		},
		{
			slug: "featured",
			label: "Öne çıkan",
			type: "boolean",
			default: false,
		},
		{
			slug: "is_downloadable",
			label: "İndirilebilir",
			type: "boolean",
			default: false,
		},
		{
			slug: "is_virtual",
			label: "Sanal (kargo yok)",
			type: "boolean",
			default: false,
		},
		{
			slug: "downloadable_files",
			label: "İndirilebilir dosyalar",
			type: "json",
			help: 'JSON dizi. Her kayıt: { "name": "Kilavuz.pdf", "mediaId": "01K..." } veya { "name": "...", "url": "https://..." }. Yalnızca indirilebilir ürünlerde kullanılır.',
		},
		{
			slug: "subscription_config",
			label: "Abonelik ayarı",
			type: "json",
			help: 'Abonelik ürünlerinde zorunlu. JSON: { "interval": "month", "intervalCount": 1, "trialDays": 7 }. Aralık: day, week, month veya year.',
		},
		{
			slug: "child_product_ids",
			label: "Alt ürünler (grup türü)",
			type: "json",
			help: 'Ürün kimliklerinin JSON dizisi, ör. ["01KP...", "01KP..."]. Yalnızca grup türünde kullanılır.',
		},
		{
			slug: "product_url",
			label: "Ürün adresi (dış tür)",
			type: "string",
			help: "Dış bağlantı. Yalnızca dış ürün türünde kullanılır.",
		},
		{
			slug: "button_text",
			label: "Düğme yazısı (dış tür)",
			type: "string",
			default: "Satın al",
		},
		{
			slug: "brand",
			label: "Marka",
			type: "string",
			help: "Ürünün markası. Vitrinde ve aramada görünür.",
		},
		{
			slug: "category_slug",
			label: "Kategori",
			type: "string",
			help: "Kategori kısa adı (ör. kitap, elektronik). KDV ve komisyon bu kategoriye göre düşer.",
		},
		{
			slug: "kdv_rate",
			label: "KDV oranı",
			type: "integer",
			help: "Boşsa kategori varsayılanı kullanılır. Basılı kitap 0, genel oran 20. Fiyat KDV dahildir.",
		},
		{
			slug: "desi",
			label: "Desi",
			type: "integer",
			help: "Hacimsel ağırlık. Kargo, desi ile kilogramdan büyük olanı kullanır.",
		},
		{
			slug: "vendor_id",
			label: "Satıcı",
			type: "string",
			widget: "dashcommerce:vendor-select",
			help: "Bu ürünün hakedişini alacak satıcı. Çok satıcılı pazaryeri Ayarlar’da açıkken kullanılır.",
		},
	];

	return {
		slug,
		label,
		labelSingular,
		urlPattern,
		supports: ["drafts", "revisions", "search", "seo"],
		fields,
		taxonomies: [
			...(withCategories ? ["product_category"] : []),
			...(withTags ? ["product_tag"] : []),
		],
	};
}

/**
 * Convenience taxonomy definitions that pair with the products collection.
 *
 * These are namespaced as `product_category` / `product_tag` (following the
 * WooCommerce convention — `product_cat` / `product_tag`) so they never
 * collide with a generic `category` / `tag` taxonomy the host site might
 * want to use for blog posts, landing pages, or any other content
 * collection. Paste under `taxonomies` in `seed.json`.
 */
export function defineProductTaxonomies(): Record<string, unknown>[] {
	return [
		{
			name: "product_category",
			label: "Ürün kategorileri",
			labelSingular: "Ürün kategorisi",
			hierarchical: true,
			collections: ["products"],
			terms: [],
		},
		{
			name: "product_tag",
			label: "Ürün etiketleri",
			labelSingular: "Ürün etiketi",
			hierarchical: false,
			collections: ["products"],
			terms: [],
		},
	];
}
