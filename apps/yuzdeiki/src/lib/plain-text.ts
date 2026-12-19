/**
 * Paragraph strings from a product description, which EmDash stores as
 * Portable Text (an array of blocks) or, in older rows, a plain string.
 */
export function descriptionParagraphs(value: unknown): string[] {
	if (typeof value === "string") return value.trim() ? [value.trim()] : [];
	if (!Array.isArray(value)) return [];
	return value
		.map((block) => {
			const children = (block as { children?: unknown })?.children;
			if (!Array.isArray(children)) return "";
			return children
				.map((c) => (typeof (c as { text?: unknown })?.text === "string" ? (c as { text: string }).text : ""))
				.join("")
				.trim();
		})
		.filter(Boolean);
}
