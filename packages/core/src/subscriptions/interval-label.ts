/**
 * A subscription's billing period in words: "month", "3 months".
 * Used after "/" or "every" in the admin and the customer portal.
 */
const INTERVALS: Record<string, [string, string]> = {
	day: ["gün", "gün"],
	week: ["hafta", "hafta"],
	month: ["ay", "ay"],
	year: ["yıl", "yıl"],
};

export function intervalLabel(interval: string, count = 1): string {
	const pair = INTERVALS[interval];
	if (!pair) return count > 1 ? `${count} ${interval}` : interval;
	return count > 1 ? `${count} ${pair[1]}` : pair[0];
}
