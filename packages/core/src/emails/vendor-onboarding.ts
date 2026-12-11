/**
 * Vendor onboarding notifications.
 *
 *   - `vendor-invite`: emailed when the merchant starts onboarding for a
 *     vendor. Contains the short-TTL Stripe AccountLink.
 *   - `vendor-onboarded`: emailed on the first `account.updated` webhook
 *     where `charges_enabled` flips true (the vendor has finished KYC
 *     and can receive payouts).
 *
 * Both are composer-only; senders are wired from `vendors/onboarding.ts`
 * and `routes/webhook.ts` respectively.
 */

import type { PluginContext } from "emdash";
import type { Vendor } from "../types";
import { escapeHtml, renderHtml } from "./layout";
import type { ComposedEmail } from "./receipt";

export interface ComposeVendorInviteInput {
	vendor: Vendor;
	onboardingUrl: string;
	siteName: string;
}

export function composeVendorInvite(
	input: ComposeVendorInviteInput,
): ComposedEmail {
	const { vendor, onboardingUrl, siteName } = input;
	const subject = `${siteName} satıcı hesabınızı tamamlayın`;

	const text = [
		`Merhaba${vendor.name ? ` ${vendor.name}` : ""},`,
		"",
		`${siteName} üzerinde satışa davet edildiniz. Hakediş alabilmek için kimlik doğrulamasını`,
		"tamamlamanız gerekir (genellikle birkaç dakika).",
		"",
		`Katılımı tamamla: ${onboardingUrl}`,
		"",
		"Bağlantı güvenlik için kısa süre geçerlidir. Süresi dolduysa yenisini isteyin.",
		"",
		`— ${siteName}`,
	].join("\n");

	const body = `
	<h1>Satıcı hesabınızı tamamlayın</h1>
	<p>Merhaba ${escapeHtml(vendor.name || "")},</p>
	<p><strong>${escapeHtml(siteName)}</strong> üzerinde satışa davet edildiniz. Hakediş alabilmek için kimlik doğrulamasını tamamlayın.</p>
	<p style="margin-top:20px;"><a class="btn" href="${escapeHtml(onboardingUrl)}">Katılımı tamamla</a></p>
	<p class="muted" style="margin-top:16px;">Bağlantı güvenlik için kısa süre geçerlidir. Süresi dolduysa mağazadan yenisini isteyin.</p>`;

	return {
		subject,
		text,
		html: renderHtml({
			siteName,
			preheader: `${siteName} satıcı katılımını tamamlayın`,
			body,
		}),
	};
}

export async function sendVendorInvite(
	ctx: PluginContext,
	vendor: Vendor,
	onboardingUrl: string,
): Promise<void> {
	if (!ctx.email) return;
	try {
		const { subject, text, html } = composeVendorInvite({
			vendor,
			onboardingUrl,
			siteName: ctx.site.name,
		});
		await ctx.email.send({ to: vendor.email, subject, text, html });
	} catch (err) {
		ctx.log.warn("Failed to send vendor invite email", {
			vendorId: vendor.id,
			error: err instanceof Error ? err.message : String(err),
		});
	}
}

export interface ComposeVendorActivatedInput {
	vendor: Vendor;
	siteName: string;
	dashboardUrl?: string;
}

export function composeVendorActivated(
	input: ComposeVendorActivatedInput,
): ComposedEmail {
	const { vendor, siteName, dashboardUrl } = input;
	const subject = `Onaylandınız — ${siteName} hoş geldiniz`;

	const text = [
		`Merhaba${vendor.name ? ` ${vendor.name}` : ""},`,
		"",
		`Satıcı hesabınız ${siteName} üzerinde doğrulandı ve aktif.`,
		"Artık sipariş ve hakediş alabilirsiniz.",
		"",
		dashboardUrl ? `Satıcı paneli: ${dashboardUrl}` : "",
		"",
		`— ${siteName}`,
	]
		.filter((l) => l !== "")
		.join("\n");

	const body = `
	<h1>Hesabınız onaylandı</h1>
	<p>Merhaba ${escapeHtml(vendor.name || "")},</p>
	<p>Satıcı hesabınız <strong>${escapeHtml(siteName)}</strong> üzerinde doğrulandı ve aktif. Artık sipariş ve hakediş alabilirsiniz.</p>
	${dashboardUrl ? `<p style="margin-top:20px;"><a class="btn" href="${escapeHtml(dashboardUrl)}">Satıcı panelini aç</a></p>` : ""}`;

	return {
		subject,
		text,
		html: renderHtml({
			siteName,
			preheader: `Satıcı hesabınız ${siteName} üzerinde aktif`,
			body,
		}),
	};
}

const ACTIVATED_KEY = (vendorId: string) =>
	`state:vendorActivatedEmailSentAt:${vendorId}`;

/**
 * Send activation email once per vendor. Intended to be called from the
 * `account.updated` webhook path when we detect `chargesEnabled` flipped
 * from false → true.
 */
export async function sendVendorActivated(
	ctx: PluginContext,
	vendor: Vendor,
	dashboardUrl?: string,
): Promise<void> {
	if (!ctx.email) return;
	if (!vendor.email) return;
	const already = await ctx.kv.get<string>(ACTIVATED_KEY(vendor.id));
	if (already) return;
	try {
		const { subject, text, html } = composeVendorActivated({
			vendor,
			siteName: ctx.site.name,
			...(dashboardUrl ? { dashboardUrl } : {}),
		});
		await ctx.email.send({ to: vendor.email, subject, text, html });
		await ctx.kv.set(ACTIVATED_KEY(vendor.id), new Date().toISOString());
	} catch (err) {
		ctx.log.warn("Failed to send vendor activated email", {
			vendorId: vendor.id,
			error: err instanceof Error ? err.message : String(err),
		});
	}
}
