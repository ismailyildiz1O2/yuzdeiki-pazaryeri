/**
 * Abandoned-cart nudge — fires from the hourly cron job in
 * `abandoned-cart/recover.ts`. Composes only; sending and state-flip
 * still live with the cron for single-responsibility.
 */

import type { CartState } from "../types";
import { formatMoney } from "./format";
import { escapeHtml, renderHtml } from "./layout";
import type { ComposedEmail } from "./receipt";

export interface ComposeAbandonedCartInput {
	cart: CartState;
	restoreUrl: string;
	siteName: string;
}

export function composeAbandonedCart(
	input: ComposeAbandonedCartInput,
): ComposedEmail {
	const { cart, restoreUrl, siteName } = input;
	const itemCount = cart.items.reduce((s, it) => s + it.quantity, 0);

	const subject = `${siteName} sepetinizde ${itemCount} ürün kaldı`;

	const textLines = [
		"Merhaba,",
		"",
		`${siteName} sepetinizde ${itemCount} ürün duruyor:`,
		...cart.items.map((it) => `  • ${it.quantity} × ${it.title}`),
		"",
		`Sepet toplamı: ${formatMoney(cart.total)}`,
		"",
		`Sepete dön: ${restoreUrl}`,
		"",
		"Bağlantı sepetinizi tek tıkla geri getirir. Giriş gerekmez.",
		"",
		`— ${siteName}`,
	];

	const itemRows = cart.items
		.map(
			(it) => `
				<tr>
					<td class="qty">${it.quantity}×</td>
					<td>${escapeHtml(it.title)}</td>
					<td class="amt">${escapeHtml(formatMoney(it.lineSubtotal))}</td>
				</tr>`,
		)
		.join("");

	const body = `
	<h1>Sepetiniz sizi bekliyor</h1>
	<p><strong>${escapeHtml(siteName)}</strong> sepetinizde ${itemCount} ürün duruyor.</p>

	<table class="lines" role="presentation">${itemRows}</table>

	<table class="totals" role="presentation">
		<tr class="grand"><td>Toplam</td><td class="amt">${escapeHtml(formatMoney(cart.total))}</td></tr>
	</table>

	<p style="margin-top:20px;">
		<a class="btn" href="${escapeHtml(restoreUrl)}">Ödemeye dön</a>
	</p>
	<p class="muted" style="margin-top:12px;">Tek tık sepeti geri getirir. Giriş gerekmez.</p>`;

	return {
		subject,
		text: textLines.join("\n"),
		html: renderHtml({
			siteName,
			preheader: `Sepet toplamı: ${formatMoney(cart.total)}`,
			body,
		}),
	};
}
