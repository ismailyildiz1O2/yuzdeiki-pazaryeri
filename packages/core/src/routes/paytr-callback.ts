/**
 * PayTR bildirim URL. The panel must POST here. The body is
 * application/x-www-form-urlencoded. A valid notification is answered
 * with the plain text OK, including repeats of the same merchant_oid.
 */

import type { PluginContext, RouteContext } from "emdash";
import { timingSafeEqualBytes } from "../auth/password";
import { paytrCallbackHashSource, paytrCredentialsFromEnv, paytrHmacBase64 } from "../payment-provider/paytr";
import { loadPaymentProviderCredentials } from "../payment-provider/credentials";
import {
	handleNormalizedChargeFailed,
	handleNormalizedChargeSucceeded,
} from "./webhook";

export function paytrNotificationHashMatches(actual: string, expected: string): boolean {
	return timingSafeEqualBytes(new TextEncoder().encode(actual), new TextEncoder().encode(expected));
}

function ok(): Response {
	return new Response("OK", { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
}

export const paytrCallbackRoutes = {
	"checkout/paytr-callback": {
		public: true,
		methods: ["POST"] as const,
		request: { body: "text" as const, maxBytes: 1024 * 1024 },
		handler: async (routeCtx: RouteContext, _ctx?: PluginContext) => {
			const ctx = (_ctx ?? (routeCtx as unknown as PluginContext)) as PluginContext;
			const raw = typeof routeCtx.input === "string" ? routeCtx.input : "";
			const form = new URLSearchParams(raw);
			const merchantOid = form.get("merchant_oid") ?? "";
			const status = form.get("status") ?? "";
			const totalAmount = form.get("total_amount") ?? "";
			const hash = form.get("hash") ?? "";
			const creds = paytrCredentialsFromEnv(
				await loadPaymentProviderCredentials(ctx.kv, "paytr"),
			);
			if (!creds) return new Response("PAYTR notification failed: missing salt", { status: 500 });
			const expected = await paytrHmacBase64(
				creds.merchantKey,
				paytrCallbackHashSource({
					merchantOid,
					merchantSalt: creds.merchantSalt,
					status,
					totalAmount,
				}),
			);
			if (!paytrNotificationHashMatches(hash, expected)) {
				return new Response("PAYTR notification failed: bad hash", { status: 400 });
			}
			const eventBase = {
				orderDraftId: merchantOid,
				providerId: "paytr" as const,
				providerEventId: `${merchantOid}:${status}:${totalAmount}`,
				paymentReference: merchantOid,
				checkoutReference: merchantOid,
			};
			try {
				if (status === "success") {
					await handleNormalizedChargeSucceeded(ctx, {
						type: "charge.succeeded",
						...eventBase,
						amount: Number(totalAmount) || 0,
						currency: "TRY",
						customer: { email: "" },
						raw: Object.fromEntries(form.entries()),
					});
				} else {
					await handleNormalizedChargeFailed(ctx, {
						type: "charge.failed",
						orderDraftId: merchantOid,
						providerId: "paytr",
						providerEventId: eventBase.providerEventId,
						paymentReference: merchantOid,
						checkoutReference: merchantOid,
						reason: form.get("failed_reason_msg") ?? status,
						raw: Object.fromEntries(form.entries()),
					});
				}
			} catch (err) {
				ctx.log.warn("PayTR callback failed", {
					merchantOid,
					error: err instanceof Error ? err.message : String(err),
				});
				return new Response("PAYTR notification failed", { status: 500 });
			}
			return ok();
		},
	},
};
