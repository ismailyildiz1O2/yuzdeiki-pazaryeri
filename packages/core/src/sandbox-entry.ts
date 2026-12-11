/**
 * DashCommerce — runtime entry point.
 *
 * Loaded by the emdash runtime on the deployed server (or local dev). This
 * module and everything it transitively imports MUST remain sandbox-safe:
 *
 *   - No Node built-ins (`fs`, `path`, `crypto`, `child_process`, …).
 *   - No `require`.
 *   - All HTTP via `ctx.http.fetch` (honors `allowedHosts`).
 *   - All crypto via `crypto.subtle` (Web Crypto).
 *
 * Emdash's astro integration calls `createPlugin(options)` at build time
 * for native-format plugins (`format: "native"` + `entrypoint` in the
 * descriptor — see src/index.ts). `options` comes from the descriptor's
 * `options` field. We build a native `ResolvedPlugin` with `definePlugin`.
 *
 * emdash 0.28 note: route handlers are the NATIVE single-arg shape
 * `(ctx: RouteContext) => Promise<unknown>`, where `RouteContext` extends
 * `PluginContext` — so `ctx` carries both the request (`ctx.request`,
 * `ctx.input`) and the plugin surface (`ctx.storage`, `ctx.kv`, `ctx.http`…).
 * DashCommerce's route handlers are authored two-arg `(routeCtx, ctx)`; we
 * adapt them to the single-arg form below (passing the one context as both).
 * We deliberately do NOT use `adaptSandboxEntry` here: it flattens
 * `routeCtx.request` to `{ url, method, headers }` with no body, which would
 * break the Stripe webhook's raw-body signature verification.
 */

import {
	type FieldWidgetConfig,
	type PluginAdminConfig,
	type PluginAdminPage,
	type PluginCapability,
	type PluginContext,
	type PluginDescriptor,
	type PluginRoute,
	type PortableTextBlockConfig,
	type RouteContext,
	definePlugin,
} from "emdash";

import { productBeforeSave } from "./hooks/content";
import { cronHandler } from "./hooks/cron";
import { onActivate, onInstall } from "./hooks/install";
import {
	type InitCheckoutInput,
	type PaymentProviderCredentials,
	createMockPaymentProvider,
	getPaymentProvider,
	registerPaymentProvider,
	iyzicoPaymentProvider,
	paytrPaymentProvider,
} from "./payment-provider";
import { adminApiRoutes } from "./routes/admin-api";
import { cartRoutes } from "./routes/cart";
import { checkoutRoutes } from "./routes/checkout";
import { configCheckRoutes } from "./routes/config-check";
import { customerPortalRoutes } from "./routes/customer-portal";
import { downloadsRoutes } from "./routes/downloads";
import { ordersPublicRoutes } from "./routes/orders-public";
import { reviewsPublicRoutes } from "./routes/reviews-public";
import { subscriptionsPublicRoutes } from "./routes/subscriptions-public";
import { paytrCallbackRoutes } from "./routes/paytr-callback";
import { webhookRoutes } from "./routes/webhook";
import { vendorPortalRoutes } from "./routes/vendor-portal";
import { DASHCOMMERCE_STORAGE } from "./storage-collections";
import { validateEmDashCompatibility } from "./version-check";

const DEFAULT_CAPABILITIES: PluginCapability[] = [
	"content:read",
	"content:write",
	"media:read",
	"users:read",
	"network:request",
	"email:send",
];
const DEFAULT_ALLOWED_HOSTS = ["api.stripe.com", "files.stripe.com", "www.paytr.com"];

/** Declared request policy (EmDash 1.1+). Omitted on routes that use legacy JSON parse. */
type CommerceRouteRequestDecl = {
	body: "none" | "json" | "text" | "bytes" | "form-data";
	maxBytes?: number;
	headers?: string[];
};

/**
 * DashCommerce's route handlers are authored in the two-arg convention
 * `(routeCtx, ctx)` — `routeCtx` for request data (`.request`, `.input`) and
 * `ctx` for the plugin surface. In emdash's native format both are the same
 * `RouteContext` (which extends `PluginContext`), so a single context serves
 * as both. This is the loose entry shape those route maps satisfy.
 */
type CommerceRouteEntry = {
	public?: boolean;
	methods?: Array<"GET" | "HEAD" | "POST" | "PUT" | "PATCH" | "DELETE">;
	request?: CommerceRouteRequestDecl;
	response?: "json" | "raw";
	input?: PluginRoute["input"];
	handler: (routeCtx: RouteContext, ctx: PluginContext) => Promise<unknown>;
};

const HOOKS = {
	"content:beforeSave": { handler: productBeforeSave },
	cron: { handler: cronHandler },
	"plugin:install": { handler: onInstall },
	"plugin:activate": { handler: onActivate },
};

export const ROUTES = {
	...cartRoutes,
	...checkoutRoutes,
	...configCheckRoutes,
	...customerPortalRoutes,
	...downloadsRoutes,
	...ordersPublicRoutes,
	...reviewsPublicRoutes,
	...subscriptionsPublicRoutes,
	...webhookRoutes,
	...paytrCallbackRoutes,
	...adminApiRoutes,
	...vendorPortalRoutes,
} as unknown as Record<string, CommerceRouteEntry>;

/**
 * Adapt the authored two-arg route handlers into emdash's native single-arg
 * `PluginRoute` form. `RouteContext` extends `PluginContext`, so the one
 * `ctx` is passed as both arguments. `public` and `input` pass through.
 *
 * Do not default `response: "raw"`. That field does not exist on EmDash 0.37
 * `PluginRoute` (typecheck fails), and on unpatched 1.x it requires
 * `pluginResponse()` and strips `Set-Cookie`. Raw `Response` passthrough is
 * the patched dispatch duck-type, not the official `response: "raw"` path.
 */
export function toNativeRoutes(
	routes: Record<string, CommerceRouteEntry>,
): Record<string, PluginRoute> {
	const out: Record<string, PluginRoute> = {};
	for (const [name, route] of Object.entries(routes)) {
		out[name] = {
			public: route.public,
			input: route.input,
			handler: (ctx) => route.handler(ctx, ctx),
			...(route.methods ? { methods: route.methods } : {}),
			...(route.request ? { request: route.request } : {}),
			...(route.response ? { response: route.response } : {}),
		} as PluginRoute;
	}
	return out;
}

/**
 * emdash's `PluginDefinition.storage` requires an `indexes` array on every
 * collection; the descriptor's `storage` declaration leaves it optional.
 * Normalize to the runtime shape.
 */
function toStorageConfig(
	decl: NonNullable<PluginDescriptor["storage"]>,
): Record<string, { indexes: string[]; uniqueIndexes?: string[] }> {
	const out: Record<string, { indexes: string[]; uniqueIndexes?: string[] }> = {};
	for (const [name, cfg] of Object.entries(decl)) {
		out[name] = { indexes: cfg.indexes ?? [], uniqueIndexes: cfg.uniqueIndexes };
	}
	return out;
}

export interface CreatePluginOptions {
	id?: string;
	version?: string;
	capabilities?: PluginCapability[];
	allowedHosts?: string[];
	/**
	 * EmDash version for runtime compatibility check.
	 * Passed from the descriptor after build-time detection.
	 */
	emdashVersion?: string;
}

/**
 * Static admin page list — must match src/index.ts adminPages. Populates
 * `admin.pages`, which the emdash plugin-manager API reads to set
 * `hasAdminPages` and show the Settings gear link on the Plugins page.
 */
const ADMIN_PAGES: PluginAdminPage[] = [
	{ path: "/orders", label: "Siparişler", icon: "shopping-bag" },
	{ path: "/customers", label: "Müşteriler", icon: "users" },
	{ path: "/coupons", label: "Kuponlar", icon: "tag" },
	{ path: "/shipping", label: "Kargo", icon: "truck" },
	{ path: "/tax", label: "KDV", icon: "percent" },
	{ path: "/subscriptions", label: "Abonelikler", icon: "repeat" },
	{ path: "/reviews", label: "Yorumlar", icon: "message-square" },
	{ path: "/vendors", label: "Satıcılar", icon: "store" },
	{ path: "/menus", label: "Menüler", icon: "list" },
	{ path: "/reports", label: "Raporlar", icon: "bar-chart" },
			{ path: "/settings", label: "Ayarlar", icon: "settings" },
			{ path: "/password", label: "Şifre", icon: "lock" },
];

const ADMIN_WIDGETS: NonNullable<PluginAdminConfig["widgets"]> = [
	{ id: "revenue-snapshot", title: "Ciro", size: "half" },
	{ id: "low-stock-alerts", title: "Düşük stok", size: "half" },
	{ id: "recent-orders", title: "Recent Orders", size: "full" },
	{ id: "pending-reviews", title: "Pending Reviews", size: "third" },
	{ id: "failed-subscriptions", title: "Failed Renewals", size: "third" },
];

// Custom content-field widgets this plugin provides. The content editor
// resolves `widget: "dashcommerce:<name>"` on a field to the React
// component exported from `admin/entry.tsx` under `fields[name]`.
const FIELD_WIDGETS: FieldWidgetConfig[] = [
	{
		name: "vendor-select",
		label: "Satıcı seçici",
		fieldTypes: ["string"],
	},
	{
		name: "price-map",
		label: "Fiyat haritası (çoklu para birimi)",
		fieldTypes: ["json"],
	},
];

const PORTABLE_TEXT_BLOCKS: PortableTextBlockConfig[] = [
	{
		type: "product-embed",
		label: "Ürün göm",
		icon: "package",
		description: "Metin içine tek bir ürün kartı yerleştirir.",
	},
	{
		type: "product-grid",
		label: "Ürün ızgarası",
		icon: "grid",
		description: "Bir kategorideki ürünlerin ızgarası.",
	},
	{
		type: "review-quote",
		label: "Yorum alıntısı",
		icon: "message-circle",
		description: "Onaylı bir yorumdan alıntı.",
	},
];

/**
 * Native-format entry called by emdash with the options serialized from the
 * descriptor (see src/index.ts). Returns a `ResolvedPlugin` ready for the
 * HookPipeline.
 */
/**
 * Credential-free checkout for trials where Stripe cannot be used (Turkey).
 * Not the default provider — the merchant selects `mock` in Settings.
 * Hosted checkout returns to the store, and the thank-you page posts the
 * test webhook. Split allocations are echoed on the return URL so the
 * settlement core already records (`order.providerSplits`) can be filled in.
 */
function registerManualTestProvider(): void {
	if (getPaymentProvider("mock")) return;
	const base = createMockPaymentProvider({
		id: "mock",
		supportedCurrencies: ["USD", "EUR", "GBP", "TRY", "KES"],
		capabilities: { splits: true, coupons: true, splitRefunds: true },
	});
	registerPaymentProvider({
		...base,
		label: "Deneme ödemesi (elle)",
		description:
			"Karttan çekim yapılmaz. Dönüş sayfası ödemeyi onaylar. Webhook sırrı test-secret olmalıdır.",
		brandColour: "#0f6b4c",
		credentialFields: {
			secretKey: {
				label: "Deneme gizli anahtarı",
				help: "Boş olmayan herhangi bir değer. Deneme mock-secret kullanır.",
			},
			webhookSecret: {
				label: "Webhook sırrı",
				prefixes: ["test-secret"],
				help: "Aynen test-secret olmalıdır. Dönüş sayfası bu denetime bakar.",
			},
		},
		async initCheckout(ctx, input: InitCheckoutInput, credentials: PaymentProviderCredentials) {
			const result = await base.initCheckout(ctx, input, credentials);
			if (result.kind !== "redirect" || !result.redirectUrl) return result;
			const url = new URL(result.redirectUrl);
			url.searchParams.set("mock_amount", String(input.amount));
			url.searchParams.set("mock_currency", input.currency.toUpperCase());
			if (input.customer.email) url.searchParams.set("mock_email", input.customer.email);
			if (input.allocations && input.allocations.length > 0) {
				const payload = JSON.stringify({
					allocations: input.allocations.map((row) => ({
						accountReference: row.accountReference,
						amountMinor: row.amountMinor,
					})),
					platformRemainderMinor: input.platformRemainderMinor ?? 0,
					currency: input.currency.toUpperCase(),
				});
				url.searchParams.set("mock_split", btoa(payload));
			}
			return { ...result, redirectUrl: url.toString() };
		},
	});
}

export function createPlugin(options: CreatePluginOptions = {}) {
	// Validate EmDash version compatibility before initializing the plugin
	// The version is detected at build time in the descriptor and passed here
	validateEmDashCompatibility(options.emdashVersion);
	if (!getPaymentProvider("paytr")) registerPaymentProvider(paytrPaymentProvider);
	if (!getPaymentProvider("iyzico")) registerPaymentProvider(iyzicoPaymentProvider);
	if (typeof process !== "undefined" && process.env.DASHCOMMERCE_TEST_PAYMENT === "1") {
		registerManualTestProvider();
	}

	return definePlugin({
		id: options.id ?? "dashcommerce",
		version: options.version ?? "0.0.0",
		capabilities: options.capabilities ?? DEFAULT_CAPABILITIES,
		allowedHosts: options.allowedHosts ?? DEFAULT_ALLOWED_HOSTS,
		storage: toStorageConfig(DASHCOMMERCE_STORAGE),
		hooks: HOOKS,
		routes: toNativeRoutes(ROUTES),
		admin: {
			pages: ADMIN_PAGES,
			widgets: ADMIN_WIDGETS,
			fieldWidgets: FIELD_WIDGETS,
			portableTextBlocks: PORTABLE_TEXT_BLOCKS,
		},
	});
}

/**
 * Default export kept for direct-import consumers + tests that read the raw
 * `{ hooks, routes }` definition without going through `createPlugin`.
 */
export default { hooks: HOOKS, routes: ROUTES };
