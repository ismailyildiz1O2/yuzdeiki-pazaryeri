/**
 * Dunning — subscription payment failed.
 *
 * Called from `subscriptions/dunning.ts::handleInvoicePaymentFailed`
 * after cooldown checks. Stripe handles the retry cadence; this message
 * is a courtesy heads-up so the customer updates their card.
 */

import type { Customer, Subscription, SubscriptionInvoice } from "../types";
import { formatMoney, greet } from "./format";
import { escapeHtml, renderHtml } from "./layout";
import type { ComposedEmail } from "./receipt";

export interface ComposeDunningInput {
	customer: Customer;
	subscription: Subscription;
	invoice: SubscriptionInvoice;
	siteName: string;
	portalUrl?: string;
}

export function composeDunning(input: ComposeDunningInput): ComposedEmail {
	const { customer, invoice, siteName, portalUrl } = input;

	const subject = "İşlem gerekli: abonelik ödemesi alınamadı";

	const text = [
		greet(customer.firstName),
		"",
		`Son abonelik ödemeniz olan ${formatMoney(invoice.amount)} tahsil edilemedi.`,
		"Sağlayıcı yeniden deneyecek. Ödeme yönteminizi istediğiniz zaman güncelleyebilirsiniz.",
		"",
		`Deneme: ${invoice.attemptCount}`,
		portalUrl ? `Ödeme yöntemini güncelle: ${portalUrl}` : "",
		"",
		`— ${siteName}`,
	]
		.filter((l) => l !== "")
		.join("\n");

	const body = `
	<h1>Ödeme alınamadı</h1>
	<p>${escapeHtml(greet(customer.firstName))}</p>
	<p>Son abonelik ödemeniz olan <strong>${escapeHtml(formatMoney(invoice.amount))}</strong> tahsil edilemedi. Sağlayıcı yeniden deneyecek; en hızlı çözüm kartı güncellemektir.</p>
	${portalUrl ? `<p style="margin-top:20px;"><a class="btn" href="${escapeHtml(portalUrl)}">Ödeme yöntemini güncelle</a></p>` : ""}
	<p class="muted" style="margin-top:16px;">Deneme ${invoice.attemptCount}. Kartı güncellediyseniz bu iletiyi yok sayın.</p>`;

	return {
		subject,
		text,
		html: renderHtml({
			siteName,
			preheader: `Ödeme alınamadı — ${formatMoney(invoice.amount)}`,
			body,
		}),
	};
}
