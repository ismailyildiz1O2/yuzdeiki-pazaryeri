import { useEffect, useState } from "react";
import { intervalLabel } from "../../subscriptions/interval-label";

/**
 * Subscription self-service island.
 *
 * Customers arrive here via a signed token link emailed with their
 * subscription receipt (`/account/subscription?token=…`). The token
 * proves ownership; no login is required (DashCommerce uses
 * email-gated accounts).
 *
 * Cancel / Pause / Resume forward to the subscription's provider. For
 * Stripe we also expose a "Manage billing" button that redirects to the
 * Stripe-hosted Billing Portal, where customers can update their card and
 * download invoices. Provider-managed subscriptions (Flutterwave) use the
 * local actions only.
 */

interface Money {
	currency: string;
	amount: number;
}
interface Subscription {
	id: string;
	status: string;
	currency: string;
	unitAmount: Money;
	/** What each period charges, tax and shipping included. */
	renewalAmount?: Money;
	interval: string;
	intervalCount: number;
	currentPeriodEnd: string;
	cancelAtPeriodEnd: boolean;
	providerId?: string;
}

export interface SubscriptionPortalIslandProps {
	token: string;
}

function formatMoney(m: Money, locale = "en-US") {
	try {
		return new Intl.NumberFormat(locale, {
			style: "currency",
			currency: m.currency,
		}).format(m.amount / 100);
	} catch {
		return `${m.currency} ${m.amount / 100}`;
	}
}

const API = "/_emdash/api/plugins/dashcommerce";

export default function SubscriptionPortalIsland({ token }: SubscriptionPortalIslandProps) {
	const [sub, setSub] = useState<Subscription | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [pending, setPending] = useState(false);

	async function reload() {
		try {
			const res = await fetch(`${API}/subscriptions/state?token=${encodeURIComponent(token)}`, {
				credentials: "include",
			});
			const body = (await res.json()) as {
				subscription?: Subscription;
				error?: string;
			};
			if (!res.ok) {
				setError(body.error ?? "Geçersiz bağlantı");
				return;
			}
			setSub(body.subscription ?? null);
		} catch (err) {
			setError(err instanceof Error ? err.message : "Ağ hatası");
		}
	}

	useEffect(() => {
		reload();
	}, []);

	const providerManaged = Boolean(sub?.providerId && sub.providerId !== "stripe");

	async function act(action: "cancel" | "pause" | "resume") {
		setPending(true);
		setError(null);
		try {
			const res = await fetch(`${API}/subscriptions/${action}`, {
				method: "POST",
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					token,
					...(action === "cancel" ? { mode: providerManaged ? "immediate" : "at_period_end" } : {}),
				}),
			});
			const body = (await res.json()) as { error?: string };
			if (!res.ok) {
				setError(body.error ?? "İşlem başarısız");
			} else {
				await reload();
			}
		} catch (err) {
			setError(err instanceof Error ? err.message : "Ağ hatası");
		} finally {
			setPending(false);
		}
	}

	async function openPortal() {
		setPending(true);
		setError(null);
		try {
			const res = await fetch(`${API}/subscriptions/portal`, {
				method: "POST",
				credentials: "include",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ token, returnUrl: window.location.href }),
			});
			const body = (await res.json()) as { url?: string; error?: string };
			if (!res.ok || !body.url) {
				setError(body.error ?? "Fatura sayfası açılamadı");
				setPending(false);
				return;
			}
			window.location.href = body.url;
		} catch (err) {
			setError(err instanceof Error ? err.message : "Ağ hatası");
			setPending(false);
		}
	}

	if (error) return <p role="alert">{error}</p>;
	if (!sub) return <p>Abonelik yükleniyor…</p>;

	return (
		<section className="dc-sub-portal">
			<h2>Aboneliğiniz</h2>
			<p>
				<strong>Durum:</strong> {sub.status}
			</p>
			<p>
				<strong>Ücret:</strong> {formatMoney(sub.renewalAmount ?? sub.unitAmount)} /{" "}
				{intervalLabel(sub.interval, sub.intervalCount)}
			</p>
			<p>
				<strong>Sonraki tahsilat:</strong> {new Date(sub.currentPeriodEnd).toLocaleDateString("tr-TR")}
			</p>
			{sub.cancelAtPeriodEnd && (
				<p className="dc-notice">Bu abonelik dönem sonunda iptal edilecek.</p>
			)}
			<div className="dc-actions">
				{!sub.cancelAtPeriodEnd && sub.status !== "canceled" && (
					<button type="button" onClick={() => act("cancel")} disabled={pending}>
						{providerManaged ? "Aboneliği iptal et" : "Dönem sonunda iptal"}
					</button>
				)}
				{!providerManaged && sub.status !== "canceled" && sub.status !== "paused" && (
					<button type="button" onClick={() => act("pause")} disabled={pending}>
						Duraklat
					</button>
				)}
				{(sub.status === "paused" || (providerManaged && sub.status === "canceled")) && (
					<button type="button" onClick={() => act("resume")} disabled={pending}>
						Sürdür
					</button>
				)}
				{!providerManaged && (
					<button
						type="button"
						onClick={openPortal}
						disabled={pending}
						className="dc-actions-secondary"
					>
						Stripe faturalarını yönet →
					</button>
				)}
			</div>
		</section>
	);
}
