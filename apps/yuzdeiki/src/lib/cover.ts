/**
 * The URL of a product's cover image for storefront cards.
 *
 * EmDash's `image` field holds a MediaValue object, a bare URL string, or
 * null. Local media is served from `/_emdash/api/media/file/<storageKey>`.
 */
export function coverSrc(value: unknown): string | null {
	if (!value) return null;
	if (typeof value === "string") return value;
	if (typeof value !== "object") return null;
	const v = value as { src?: unknown; id?: unknown; meta?: { storageKey?: unknown } };
	if (typeof v.src === "string" && v.src) return v.src;
	const key = typeof v.meta?.storageKey === "string" ? v.meta.storageKey : typeof v.id === "string" ? v.id : null;
	return key ? `/_emdash/api/media/file/${key}` : null;
}
