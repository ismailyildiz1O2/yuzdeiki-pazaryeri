/**
 * Order receipt — fires on successful payment (PaymentIntent succeeded
 * or Checkout Session completed, both handled in `routes/webhook.ts`).
 *
 * Minimal buyer-facing content: greeting, order number, line items,
 * totals table, a link back to the order (if we can construct one).
 * The order detail URL is host-site specific; we accept it as an
 * optional prop so the caller can wire `/thank-you/{orderDraftId}`
 * or `/account/orders/{orderNumber}`.
 */

import type { PluginContext } from "emdash";
import { taxRows } from "../astro/tax-rows";
import type { Order, OrderItem } from "../types";
import { formatMoney, greet } from "./format";
import { escapeHtml, renderHtml } from "./layout";

interface ReceiptDownload {
	name: string;
	url: string;
}

export interface ComposeReceiptInput {
	order: Order;
	items: OrderItem[];
	siteName: string;
	viewOrderUrl?: string;
	downloads?: readonly ReceiptDownload[];
}

export interface ComposedEmail {
	subject: string;
	text: string;
	html: string;
}

export function composeOrderReceipt(input: ComposeReceiptInput): ComposedEmail {
	const { order, items, siteName, viewOrderUrl, downloads = [] } = input;

	const tr = order.currency === "TRY";
	const subject = tr
		? `${siteName} siparişiniz ${order.orderNumber}`
		: `Your order ${order.orderNumber} from ${siteName}`;

	const textLines = [
		greet(order.billingAddress.firstName, tr),
		"",
		tr
			? "Siparişiniz alındı. Ödeme tahsil edildi. Kargoya verildiğinde yeniden yazacağız."
			: "Thanks for your order. Payment received — we'll email again when it ships.",
		"",
		tr ? `Sipariş: ${order.orderNumber}` : `Order: ${order.orderNumber}`,
		...items.map((it) => `  ${it.quantity} × ${it.name} — ${formatMoney(it.total)}`),
		"",
		tr ? `Ara toplam: ${formatMoney(order.subtotal)}` : `Subtotal: ${formatMoney(order.subtotal)}`,
	];
	if (order.discountTotal.amount > 0) {
		textLines.push(
			tr
				? `İndirim: -${formatMoney(order.discountTotal)}`
				: `Discount: -${formatMoney(order.discountTotal)}`,
		);
	}
	if (order.shippingTotal.amount > 0) {
		textLines.push(
			tr ? `Kargo: ${formatMoney(order.shippingTotal)}` : `Shipping: ${formatMoney(order.shippingTotal)}`,
		);
	}
	for (const row of taxRows(order.taxLines, order.taxTotal)) {
		textLines.push(`${row.label}: ${formatMoney(row.amount)}`);
	}
	textLines.push(tr ? `Toplam (KDV dahil): ${formatMoney(order.total)}` : `Total: ${formatMoney(order.total)}`);
	if (viewOrderUrl) {
		textLines.push("", tr ? `Siparişiniz: ${viewOrderUrl}` : `View your order: ${viewOrderUrl}`);
	}
	if (downloads.length) {
		textLines.push("", "Downloads", ...downloads.map(({ name, url }) => `${name}: ${url}`));
	}
	textLines.push("", `— ${siteName}`);

	const itemsRows = items
		.map(
			(it) => `
				<tr>
					<td class="qty">${it.quantity}×</td>
					<td>${escapeHtml(it.name)}</td>
					<td class="amt">${escapeHtml(formatMoney(it.total))}</td>
				</tr>`,
		)
		.join("");

	const totalRows: string[] = [
		`<tr><td>${tr ? "Ara toplam" : "Subtotal"}</td><td class="amt">${escapeHtml(formatMoney(order.subtotal))}</td></tr>`,
	];
	if (order.discountTotal.amount > 0) {
		totalRows.push(
			`<tr><td>${tr ? "İndirim" : "Discount"}</td><td class="amt">−${escapeHtml(formatMoney(order.discountTotal))}</td></tr>`,
		);
	}
	if (order.shippingTotal.amount > 0) {
		totalRows.push(
			`<tr><td>${tr ? "Kargo" : "Shipping"}</td><td class="amt">${escapeHtml(formatMoney(order.shippingTotal))}</td></tr>`,
		);
	}
	for (const row of taxRows(order.taxLines, order.taxTotal)) {
		totalRows.push(
			`<tr><td>${escapeHtml(row.label)}</td><td class="amt">${escapeHtml(formatMoney(row.amount))}</td></tr>`,
		);
	}
	totalRows.push(
		`<tr class="grand"><td>${tr ? "Toplam (KDV dahil)" : "Total"}</td><td class="amt">${escapeHtml(formatMoney(order.total))}</td></tr>`,
	);

	const button = viewOrderUrl
		? `<p style="margin-top:20px;"><a class="btn" href="${escapeHtml(viewOrderUrl)}">${tr ? "Siparişi gör" : "View order"}</a></p>`
		: "";

	const downloadLinks = downloads.length
		? `<h2>Downloads</h2><ul>${downloads
				.map(
					({ name, url }) =>
						`<li><a href="${escapeHtml(url)}" rel="noreferrer">${escapeHtml(name)}</a></li>`,
				)
				.join("")}</ul>`
		: "";

	const body = tr
		? `
	<h1>Sipariş ${escapeHtml(order.orderNumber)} alındı</h1>
	<p>${escapeHtml(greet(order.billingAddress.firstName, true))}</p>
	<p>Ödemeniz <strong>${escapeHtml(formatMoney(order.total))}</strong> olarak alındı. Kargoya verildiğinde yeniden yazacağız. Fiyatlar KDV dahildir.</p>
	<h2>Ürünler</h2>
	<table class="lines" role="presentation">${itemsRows}</table>
	<h2>Özet</h2>
	<table class="totals" role="presentation">${totalRows.join("")}</table>
${button}
${downloadLinks}
	<p class="muted" style="margin-top:24px;">Sorunuz olursa bu e-postayı yanıtlayın.</p>`
		: `
	<h1>Order ${escapeHtml(order.orderNumber)} confirmed</h1>
	<p>${escapeHtml(greet(order.billingAddress.firstName))}</p>
	<p>Thanks for your order. Your payment of <strong>${escapeHtml(formatMoney(order.total))}</strong> has been received — we'll email again when it ships.</p>

	<h2>Items</h2>
	<table class="lines" role="presentation">${itemsRows}</table>

	<h2>Summary</h2>
	<table class="totals" role="presentation">${totalRows.join("")}</table>
${button}
${downloadLinks}
	<p class="muted" style="margin-top:24px;">Questions? Just reply to this email.</p>`;

	return {
		subject,
		text: textLines.join("\n"),
		html: renderHtml({
			siteName,
			preheader: `Order ${order.orderNumber} — ${formatMoney(order.total)}`,
			body,
		}),
	};
}

export async function sendOrderReceipt(
	ctx: PluginContext,
	order: Order,
	items: OrderItem[],
	viewOrderUrl?: string,
	downloads?: readonly ReceiptDownload[],
): Promise<void> {
	if (!ctx.email) {
		ctx.log.debug("No email provider — skipping order receipt", {
			orderId: order.id,
		});
		return;
	}
	try {
		const { subject, text, html } = composeOrderReceipt({
			order,
			items,
			siteName: ctx.site.name,
			...(viewOrderUrl ? { viewOrderUrl } : {}),
			downloads,
		});
		await ctx.email.send({ to: order.customerEmail, subject, text, html });
	} catch (err) {
		ctx.log.warn("Failed to send order receipt", {
			orderId: order.id,
			error: err instanceof Error ? err.message : String(err),
		});
	}
}
