/**
 * Subscription renewal receipt — fires on Stripe `invoice.payment_succeeded`
 * for non-initial invoices (Stripe sets `billing_reason: "subscription_cycle"`
 * or `"subscription_update"`). The first invoice of a new subscription is
 * covered by the regular order receipt (checkout flow), so we intentionally
 * skip it here to avoid a duplicate on the very first paid period.
 */

import type { PluginContext } from "emdash";
import type { Customer, Subscription, SubscriptionInvoice } from "../types";
import { formatMoney, greet } from "./format";
import { escapeHtml, renderHtml } from "./layout";
import type { ComposedEmail } from "./receipt";

export interface ComposeRenewalInput {
	customer: Customer;
	subscription: Subscription;
	invoice: SubscriptionInvoice;
	siteName: string;
	portalUrl?: string;
}

export function composeSubscriptionRenewed(
	input: ComposeRenewalInput,
): ComposedEmail {
	const { customer, subscription, invoice, siteName, portalUrl } = input;

	const nextBillDate = subscription.currentPeriodEnd
		? new Date(subscription.currentPeriodEnd).toLocaleDateString("tr-TR", {
				year: "numeric",
				month: "long",
				day: "numeric",
			})
		: null;

	const subject = `Abonelik yenilendi — ${formatMoney(invoice.amount)}`;

	const text = [
		greet(customer.firstName),
		"",
		`Aboneliğiniz ${formatMoney(invoice.amount)} olarak yenilendi.`,
		nextBillDate ? `Sonraki tahsilat: ${nextBillDate}` : "",
		portalUrl ? `Aboneliği yönet: ${portalUrl}` : "",
		"",
		`— ${siteName}`,
	]
		.filter((l) => l !== "")
		.join("\n");

	const body = `
	<h1>Abonelik yenilendi</h1>
	<p>${escapeHtml(greet(customer.firstName))}</p>
	<p>Aboneliğiniz <strong>${escapeHtml(formatMoney(invoice.amount))}</strong> olarak yenilendi.</p>
	${nextBillDate ? `<p class="muted">Sonraki tahsilat: ${escapeHtml(nextBillDate)}</p>` : ""}
	${portalUrl ? `<p style="margin-top:20px;"><a class="btn" href="${escapeHtml(portalUrl)}">Aboneliği yönet</a></p>` : ""}`;

	return {
		subject,
		text,
		html: renderHtml({
			siteName,
			preheader: `Yenilendi — ${formatMoney(invoice.amount)}`,
			body,
		}),
	};
}

/**
 * Low-level send wrapper. The caller is expected to have looked up
 * customer + subscription + invoice already.
 */
export async function sendSubscriptionRenewed(
	ctx: PluginContext,
	input: ComposeRenewalInput,
): Promise<void> {
	if (!ctx.email) return;
	try {
		const { subject, text, html } = composeSubscriptionRenewed(input);
		await ctx.email.send({ to: input.customer.email, subject, text, html });
	} catch (err) {
		ctx.log.warn("Failed to send subscription renewal email", {
			subscriptionId: input.subscription.id,
			error: err instanceof Error ? err.message : String(err),
		});
	}
}
