/**
 * Vendor payout notification — fires on Stripe `payout.paid` for a
 * connected account. Sent only for the first persisted record per
 * `stripePayoutId` (the webhook can fire multiple times on status
 * updates; we pin the send to the KV marker to avoid duplicate emails).
 */

import type { PluginContext } from "emdash";
import type { Vendor, VendorPayout } from "../types";
import { formatMoney } from "./format";
import { escapeHtml, renderHtml } from "./layout";
import type { ComposedEmail } from "./receipt";

export interface ComposeVendorPayoutInput {
	vendor: Vendor;
	payout: VendorPayout;
	siteName: string;
	dashboardUrl?: string;
}

export function composeVendorPayout(
	input: ComposeVendorPayoutInput,
): ComposedEmail {
	const { vendor, payout, siteName, dashboardUrl } = input;
	const subject = `Hakediş gönderildi — ${formatMoney(payout.amount)}`;

	const arrival = payout.arrivalDate
		? new Date(payout.arrivalDate).toLocaleDateString("tr-TR", {
				year: "numeric",
				month: "long",
				day: "numeric",
			})
		: null;

	const text = [
		`Merhaba${vendor.name ? ` ${vendor.name}` : ""},`,
		"",
		`${formatMoney(payout.amount)} tutarındaki hakediş bağlı banka hesabınıza gönderildi.`,
		arrival ? `Beklenen varış: ${arrival}` : "",
		dashboardUrl ? `Geçmiş: ${dashboardUrl}` : "",
		"",
		`— ${siteName}`,
	]
		.filter((l) => l !== "")
		.join("\n");

	const body = `
	<h1>Hakediş gönderildi</h1>
	<p>Merhaba ${escapeHtml(vendor.name || "")},</p>
	<p><strong>${escapeHtml(formatMoney(payout.amount))}</strong> tutarındaki hakediş bağlı banka hesabınıza gönderildi.</p>
	${arrival ? `<p class="muted">Beklenen varış: <strong>${escapeHtml(arrival)}</strong></p>` : ""}
	${dashboardUrl ? `<p style="margin-top:20px;"><a class="btn" href="${escapeHtml(dashboardUrl)}">Satıcı panelini aç</a></p>` : ""}`;

	return {
		subject,
		text,
		html: renderHtml({
			siteName,
			preheader: `Hakediş ${formatMoney(payout.amount)}`,
			body,
		}),
	};
}

const SENT_KEY = (stripePayoutId: string) =>
	`state:vendorPayoutEmailSentAt:${stripePayoutId}`;

export async function sendVendorPayout(
	ctx: PluginContext,
	vendor: Vendor,
	payout: VendorPayout,
	dashboardUrl?: string,
): Promise<void> {
	if (!ctx.email) return;
	if (!vendor.email) return;
	if (payout.status !== "paid") return;
	const already = await ctx.kv.get<string>(SENT_KEY(payout.stripePayoutId));
	if (already) return;
	try {
		const { subject, text, html } = composeVendorPayout({
			vendor,
			payout,
			siteName: ctx.site.name,
			...(dashboardUrl ? { dashboardUrl } : {}),
		});
		await ctx.email.send({ to: vendor.email, subject, text, html });
		await ctx.kv.set(SENT_KEY(payout.stripePayoutId), new Date().toISOString());
	} catch (err) {
		ctx.log.warn("Failed to send vendor payout email", {
			vendorId: vendor.id,
			payoutId: payout.id,
			error: err instanceof Error ? err.message : String(err),
		});
	}
}
