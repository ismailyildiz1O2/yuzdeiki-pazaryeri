/**
 * Refund receipt — fires on Stripe `charge.refunded` (see webhook
 * handler). One email per refund record.
 */

import type { PluginContext } from "emdash";
import type { Order, Refund } from "../types";
import { formatMoney, greet } from "./format";
import { escapeHtml, renderHtml } from "./layout";
import type { ComposedEmail } from "./receipt";

export interface ComposeRefundInput {
	order: Order;
	refund: Refund;
	siteName: string;
}

export function composeRefundReceipt(
	input: ComposeRefundInput,
): ComposedEmail {
	const { order, refund, siteName } = input;
	const subject = `${order.orderNumber} siparişi için iade`;

	const text = [
		greet(order.billingAddress.firstName),
		"",
		`${order.orderNumber} siparişi için ${formatMoney(refund.amount)} iade edildi.`,
		refund.reason ? `Gerekçe: ${refund.reason}` : "",
		"",
		"Bankanıza göre tutar genellikle 5–10 iş günü içinde hesabınıza geçer.",
		"",
		`— ${siteName}`,
	]
		.filter((l) => l !== "")
		.join("\n");

	const body = `
	<h1>İade yapıldı</h1>
	<p>${escapeHtml(greet(order.billingAddress.firstName))}</p>
	<p><strong>${escapeHtml(order.orderNumber)}</strong> siparişi için <strong>${escapeHtml(formatMoney(refund.amount))}</strong> iade edildi.</p>
	${refund.reason ? `<p class="muted">Gerekçe: ${escapeHtml(refund.reason)}</p>` : ""}
	<p>Bankanıza göre tutar genellikle <strong>5–10 iş günü</strong> içinde hesabınıza geçer.</p>
	<p class="muted" style="margin-top:24px;">İade hakkında sorunuz varsa bu e-postayı yanıtlayın.</p>`;

	return {
		subject,
		text,
		html: renderHtml({
			siteName,
			preheader: `${order.orderNumber} için ${formatMoney(refund.amount)} iade`,
			body,
		}),
	};
}

export async function sendRefundReceipt(
	ctx: PluginContext,
	order: Order,
	refund: Refund,
): Promise<void> {
	if (!ctx.email) return;
	try {
		const { subject, text, html } = composeRefundReceipt({
			order,
			refund,
			siteName: ctx.site.name,
		});
		await ctx.email.send({ to: order.customerEmail, subject, text, html });
	} catch (err) {
		ctx.log.warn("Failed to send refund receipt", {
			refundId: refund.id,
			error: err instanceof Error ? err.message : String(err),
		});
	}
}
