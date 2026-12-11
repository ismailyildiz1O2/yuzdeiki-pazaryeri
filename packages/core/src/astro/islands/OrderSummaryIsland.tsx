import { useEffect, useRef, useState } from "react";
import { taxRows } from "../tax-rows";

interface Money {
	currency: string;
	amount: number;
}
interface Item {
	id: string;
	name: string;
	quantity: number;
	total: Money;
}
interface Order {
	id: string;
	orderNumber: string;
	status: string;
	customerEmail: string;
	total: Money;
	currency: string;
	taxLines?: Array<{ label: string; amount: Money; rate?: number }>;
	taxTotal?: Money;
}
type PollResponse =
	| { status: "ready"; order: Order; items: Item[] }
	| { status: "pending" }
	| { status: "failed" };

export interface OrderSummaryIslandProps {
	orderDraftId: string;
	pollIntervalMs?: number;
	maxDurationMs?: number;
	locale?: string;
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

export default function OrderSummaryIsland({
	orderDraftId,
	pollIntervalMs = 800,
	maxDurationMs = 60_000,
	locale = "en-US",
}: OrderSummaryIslandProps) {
	const tr = locale.toLowerCase().startsWith("tr");
	const [result, setResult] = useState<PollResponse | null>(null);
	const [timedOut, setTimedOut] = useState(false);
	const [mockNote, setMockNote] = useState<string | null>(null);
	const timerRef = useRef<number | null>(null);
	const notifiedRef = useRef(false);

	useEffect(() => {
		const deadline = Date.now() + maxDurationMs;
		async function confirmMockPayment(): Promise<void> {
			const params = new URLSearchParams(window.location.search);
			if (params.get("mock") !== "1") return;
			setMockNote(tr ? "Deneme ödemesi onaylanıyor…" : "Confirming the test payment…");
			const amount = Number(params.get("mock_amount"));
			const currency = (params.get("mock_currency") ?? "USD").toUpperCase();
			const email = params.get("mock_email") ?? "";
			let splitSettlement: unknown;
			const encoded = params.get("mock_split");
			if (encoded) {
				try {
					splitSettlement = JSON.parse(atob(encoded));
				} catch {
					splitSettlement = undefined;
				}
			}
			const body = {
				id: `evt_mock_${orderDraftId}`,
				type: "charge.succeeded",
				orderDraftId,
				paymentReference: `mock_pay_${orderDraftId}`,
				checkoutReference: `mock_ref_${orderDraftId}`,
				amount: Number.isSafeInteger(amount) ? amount : 0,
				currency,
				...(email ? { email } : {}),
				...(splitSettlement ? { splitSettlement } : {}),
			};
			const res = await fetch("/_emdash/api/plugins/dashcommerce/checkout/webhook?provider=mock", {
				method: "POST",
				headers: {
					"content-type": "application/json",
					"x-mock-signature": "t=demo,v1=ok",
				},
				body: JSON.stringify(body),
			});
			if (!res.ok) {
				const text = await res.text();
				throw new Error(text || `Test payment confirmation failed (${res.status})`);
			}
			setMockNote(
				tr ? "Deneme ödemesi onaylandı. Kart çekilmedi." : "Test payment confirmed. No card was charged.",
			);
		}

		async function poll() {
			if (Date.now() > deadline) {
				setTimedOut(true);
				// Give any lingering cart UI a chance to drop stale items
				// even if order polling timed out — the webhook may have
				// arrived after our window closed.
				if (!notifiedRef.current) {
					notifiedRef.current = true;
					window.dispatchEvent(
						new CustomEvent("dashcommerce:cart-updated", {
							detail: { silent: true },
						}),
					);
				}
				return;
			}
			try {
				const res = await fetch(
					`/_emdash/api/plugins/dashcommerce/orders/by-draft?id=${encodeURIComponent(orderDraftId)}`,
					{ credentials: "include" },
				);
				const body = (await res.json()) as PollResponse;
				if (body.status === "ready" || body.status === "failed") {
					setResult(body);
					// Order persisted → webhook fired → server-side cart
					// has been cleared. Broadcast so CartDrawerIsland /
					// CartPageIsland refetch and render an empty cart.
					if (!notifiedRef.current) {
						notifiedRef.current = true;
						window.dispatchEvent(
							new CustomEvent("dashcommerce:cart-updated", {
								detail: { silent: true },
							}),
						);
					}
					return;
				}
				setResult(body);
				timerRef.current = window.setTimeout(poll, pollIntervalMs);
			} catch {
				timerRef.current = window.setTimeout(poll, pollIntervalMs);
			}
		}
		confirmMockPayment()
			.catch((err: unknown) => {
				setMockNote(err instanceof Error ? err.message : "Test payment confirmation failed");
			})
			.finally(() => {
				poll();
			});
		return () => {
			if (timerRef.current !== null) window.clearTimeout(timerRef.current);
		};
	}, [orderDraftId, pollIntervalMs, maxDurationMs]);

	if (timedOut) {
		return (
			<div role="alert">
				<h2>Processing your payment</h2>
				<p>
					Your payment is still being confirmed. You'll receive a receipt email shortly. If you have
					any concern, contact support with reference <code>{orderDraftId}</code>.
				</p>
			</div>
		);
	}

	if (!result || result.status === "pending") {
		return (
			<div>
				<h2>Confirming your order…</h2>
				<p>{mockNote ?? "Hold on, we're finalizing your payment."}</p>
			</div>
		);
	}

	if (result.status === "failed") {
		return (
			<div role="alert">
				<h2>We couldn't confirm your payment</h2>
				<p>
					If you were charged, please contact support with reference <code>{orderDraftId}</code>.
				</p>
			</div>
		);
	}

	const { order, items } = result;
	return (
		<section className="dc-order-summary">
				<h2>{tr ? `Siparişiniz alındı, #${order.orderNumber}` : `Thanks for your order, #${order.orderNumber}`}</h2>
			<p>
				{tr ? "Makbuz gönderildi: " : "A receipt has been sent to "}
				<strong>{order.customerEmail}</strong>.
			</p>
			{mockNote ? <p>{mockNote}</p> : null}
			<ul>
				{items.map((it) => (
					<li key={it.id}>
						{it.quantity} × {it.name} — {formatMoney(it.total, tr ? "tr-TR" : locale)}
					</li>
				))}
			</ul>
			{taxRows(order.taxLines, order.taxTotal ?? { currency: order.currency, amount: 0 }).map((row) => (
				<p key={row.label}>
					{row.label}: {formatMoney(row.amount, tr ? "tr-TR" : locale)}
				</p>
			))}
			<p className="dc-total">
				<strong>{tr ? "Toplam (KDV dahil):" : "Total:"}</strong> {formatMoney(order.total, tr ? "tr-TR" : locale)}
			</p>
			<style>{`
        .dc-order-summary {
          max-width: 32rem;
          margin: 2rem auto;
          padding: 2rem;
          background: var(--success-bg, rgba(76, 175, 120, 0.08));
          border: 1px solid var(--success, #b8d9bf);
          border-radius: var(--radius-lg, 8px);
          color: var(--text, #111);
        }
        .dc-order-summary ul {
          list-style: none;
          padding: 0;
        }
        .dc-order-summary li {
          padding: 0.5rem 0;
          border-bottom: 1px solid var(--border-mid, rgba(76, 175, 120, 0.25));
          color: var(--text, #111);
        }
        .dc-total {
          font-size: 1.2em;
          margin-top: 1rem;
          color: var(--text, #111);
        }
      `}</style>
		</section>
	);
}
