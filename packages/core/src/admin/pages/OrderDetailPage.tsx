/**
 * Order detail — status transitions, refunds, and full line-item history.
 *
 * Destructive/financial actions go through `confirm()` so cashier mistakes
 * don't immediately fire refunds. All write paths produce `toast`
 * notifications and are gated by a per-action pending state so rapid
 * double-clicks don't submit twice.
 */

import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { format as formatMoney, minorUnitsFactor } from "../../money";
import {
	Alert,
	Button,
	Card,
	FormField,
	Input,
	Loading,
	NumberInput,
	Table,
	Toggle,
	confirm,
	toast,
	usePluginAPI,
} from "../kit";
import { MoneyDisplay } from "../ui/MoneyDisplay";
import { StatusBadge } from "../ui/StatusBadge";
import { EmptyState } from "../ui/EmptyState";
import type {
	Order,
	OrderItem,
	OrderProviderSplitAllocation,
	OrderStatus,
	Refund,
} from "../../types";
import { T } from "../theme";

/** Stable id for one refund attempt, so a retry after a timeout is idempotent. */
function newRefundRequestId(): string {
	if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
		return `refund:${crypto.randomUUID()}`;
	}
	return `refund:${Date.now().toString(36)}:${Math.random().toString(36).slice(2)}`;
}

// Allowed forward transitions mirrored from `../../orders/status.ts` so the
// UI can hide impossible targets without round-tripping to the server.
const ALLOWED_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
	pending: ["processing", "on-hold", "cancelled", "failed"],
	processing: [
		"completed",
		"on-hold",
		"cancelled",
		"refunded",
		"partially-refunded",
	],
	"on-hold": ["processing", "cancelled"],
	completed: ["refunded", "partially-refunded"],
	cancelled: [],
	refunded: [],
	"partially-refunded": ["refunded", "completed"],
	failed: ["pending", "cancelled"],
};

const DESTRUCTIVE_STATUSES: ReadonlySet<OrderStatus> = new Set([
	"cancelled",
	"refunded",
	"failed",
]);

const STATUS_LABEL: Record<OrderStatus, string> = {
	pending: "Beklemede",
	processing: "Hazırlanıyor",
	"on-hold": "Bekletildi",
	completed: "Tamamlandı",
	cancelled: "İptal",
	refunded: "İade edildi",
	"partially-refunded": "Kısmi iade",
	failed: "Başarısız",
};

function currentOrderId(): string | null {
	const hash = window.location.hash.replace(/^#/, "");
	const match = hash.match(/orders\/([^/?]+)/);
	return match?.[1] ?? null;
}

interface OrderDetail {
	order: Order;
	items: OrderItem[];
	refunds: Refund[];
	/** False for non-admins. Absent from older servers: treat as allowed. */
	canRefund?: boolean;
}

export function OrderDetailPage() {
	const api = usePluginAPI();
	const [id, setId] = useState<string | null>(() => currentOrderId());
	const [data, setData] = useState<OrderDetail | null>(null);
	const [loading, setLoading] = useState(true);
	const [loadError, setLoadError] = useState<string | null>(null);

	const reload = useCallback(async () => {
		if (!id) return;
		try {
			const fresh = await api.get<OrderDetail>(`admin/orders/item?id=${encodeURIComponent(id)}`);
			setData(fresh);
			setLoadError(null);
		} catch (err) {
			setLoadError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	}, [api, id]);

	useEffect(() => {
		const onHash = () => setId(currentOrderId());
		window.addEventListener("hashchange", onHash);
		return () => window.removeEventListener("hashchange", onHash);
	}, []);

	useEffect(() => {
		if (!id) {
			setLoading(false);
			return;
		}
		setLoading(true);
		void reload();
	}, [id, reload]);

	if (!id) {
		return <Alert type="warning" title="Sipariş seçilmedi" />;
	}
	if (loading) return <Loading />;
	if (loadError || !data) {
		return (
			<Alert type="error" title="Sipariş yüklenemedi">
				{loadError ?? "Bulunamadı."}
			</Alert>
		);
	}

	const { order, items, refunds, canRefund } = data;

	return (
		<div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
			<BackToOrdersLink />
			<OrderHeader order={order} onChanged={reload} />
			<ItemsCard items={items} />
			<SplitSettlementCard order={order} />
			{canRefund === false ? (
				<Card title="İade yap">
					<Alert type="info" title="Yalnızca yöneticiler">
						Only an admin can issue refunds.
					</Alert>
				</Card>
			) : (
				<RefundCard key={order.id} order={order} items={items} onRefunded={reload} />
			)}
			<RefundHistoryCard refunds={refunds} />
		</div>
	);
}

function BackToOrdersLink() {
	return (
		<div>
			<Button
				size="sm"
				variant="secondary"
				onClick={() => {
					// Clearing the hash lets OrdersPage re-mount the list view.
					if (window.location.hash) {
						history.replaceState(null, "", window.location.pathname + window.location.search);
						window.dispatchEvent(new HashChangeEvent("hashchange"));
					}
				}}
			>
				← Back to orders
			</Button>
		</div>
	);
}

// ────────────────────────────────────────────────────────────────────────────
// Header + status transitions
// ────────────────────────────────────────────────────────────────────────────

function OrderHeader({
	order,
	onChanged,
}: {
	order: Order;
	onChanged: () => Promise<void> | void;
}) {
	const api = usePluginAPI();
	const [pending, setPending] = useState<OrderStatus | null>(null);

	const targets = ALLOWED_TRANSITIONS[order.status] ?? [];

	async function transition(next: OrderStatus): Promise<void> {
		if (DESTRUCTIVE_STATUSES.has(next)) {
			const ok = await confirm({
				title: `Mark order ${order.orderNumber} as ${STATUS_LABEL[next].toLowerCase()}?`,
				description:
					next === "cancelled"
						? "Ödenmiş siparişi iptal etmek parayı iade etmez. Gerekirse ayrıca iade yapın."
						: next === "refunded"
							? "Bu yalnızca sipariş durumunu değiştirir. Parayı iade paneliyle geri verin."
							: "Başarısız işaretlemek müşterinin gördüğü durumu kapatır.",
				confirmLabel: STATUS_LABEL[next],
				destructive: true,
			});
			if (!ok) return;
		}
		setPending(next);
		try {
			await api.post(`admin/orders/status?id=${encodeURIComponent(order.id)}`, { status: next });
			toast.success(`Order moved to ${STATUS_LABEL[next].toLowerCase()}`);
			await onChanged();
		} catch (err) {
			toast.error(
				"Sipariş güncellenemedi",
				err instanceof Error ? err.message : String(err),
			);
		} finally {
			setPending(null);
		}
	}

	const rowStyle: CSSProperties = {
		display: "flex",
		flexWrap: "wrap",
		gap: 12,
		alignItems: "center",
	};

	return (
		<Card title={`Order ${order.orderNumber}`}>
			<div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
				<div style={rowStyle}>
					<StatusBadge status={order.status} />
					<StatusBadge status={order.paymentStatus} />
					<span style={{ color: T.textMuted, fontSize: 13 }}>
						Placed {new Date(order.createdAt).toLocaleString()}
					</span>
				</div>
				<div style={rowStyle}>
					<span>
						<strong>Müşteri:</strong> {order.customerEmail}
					</span>
					<span>
						<strong>Toplam:</strong> <MoneyDisplay value={order.total} />
					</span>
					<span>
						<strong>Ödenen:</strong> <MoneyDisplay value={order.paidTotal} />
					</span>
					<span>
						<strong>İade:</strong>{" "}
						<MoneyDisplay value={order.refundedTotal} />
					</span>
				</div>
				<div style={{ fontSize: 13, color: T.text }}>
					<strong>Teslimat:</strong>{" "}
					{`${order.shippingAddress.line1}, ${order.shippingAddress.city}, ${order.shippingAddress.country}`}
				</div>
				{targets.length > 0 && (
					<div style={{ ...rowStyle, marginTop: 4 }}>
						<span style={{ fontSize: 13, color: T.text }}>Taşı:</span>
						{targets.map((t) => (
							<Button
								key={t}
								size="sm"
								variant={DESTRUCTIVE_STATUSES.has(t) ? "danger" : "secondary"}
								disabled={pending !== null}
								onClick={() => transition(t)}
							>
								{pending === t ? "İşleniyor…" : STATUS_LABEL[t]}
							</Button>
						))}
					</div>
				)}
			</div>
		</Card>
	);
}

// ────────────────────────────────────────────────────────────────────────────
// Items
// ────────────────────────────────────────────────────────────────────────────

function ItemsCard({ items }: { items: OrderItem[] }) {
	return (
		<Card title="Kalemler">
			{items.length === 0 ? (
				<EmptyState title="Bu siparişte kalem yok" />
			) : (
				<Table<OrderItem>
					data={items}
					getRowKey={(i) => i.id}
					columns={[
						{
							key: "name",
							header: "Ürün",
							render: (i) => (
								<>
									<div>{i.name}</div>
									<div style={{ fontSize: 12, color: T.textMuted }}>
										SKU {i.sku || "—"}
									</div>
								</>
							),
						},
						{
							key: "qty",
							header: "Adet",
							render: (i) => i.quantity,
						},
						{
							key: "unit",
							header: "Birim",
							render: (i) => <MoneyDisplay value={i.unitPrice} />,
						},
						{
							key: "total",
							header: "Toplam",
							render: (i) => <MoneyDisplay value={i.total} />,
						},
					]}
				/>
			)}
		</Card>
	);
}

// ────────────────────────────────────────────────────────────────────────────
// Split settlement
// ────────────────────────────────────────────────────────────────────────────

function SplitSettlementCard({ order }: { order: Order }) {
	const split = order.providerSplits;
	if (!split) return null;
	return (
		<Card title="Bölünmüş tahsilat">
			<p style={{ color: T.textMuted, marginTop: 0 }}>
				Reported by {split.providerId} when the payment was captured. This records what the
				provider says each account earned; it does not change the shares DashCommerce
				computed.
			</p>
			<Alert type="warning" title="Bölünmüş ödemede iade">
				A refund comes out of the platform balance; vendor shares are not recovered
				automatically. If the provider cannot refund a split payment from DashCommerce, use
				its dashboard.
			</Alert>
			<Table<OrderProviderSplitAllocation>
				data={split.allocations}
				getRowKey={(a) => a.accountReference}
				columns={[
					{
						key: "vendor",
						header: "Satıcı",
						render: (a) => a.vendorId ?? "Eşleşmeyen hesap",
					},
					{
						key: "account",
						header: "Hesap",
						render: (a) => a.accountReference,
					},
					{
						key: "amount",
						header: "Aktarılan",
						render: (a) => <MoneyDisplay value={a.amount} />,
					},
				]}
			/>
			{split.platformRemainder && (
				<p style={{ marginBottom: 4 }}>
					<strong>Platform kalanı:</strong>{" "}
					<MoneyDisplay value={split.platformRemainder} />
				</p>
			)}
			{split.providerFee && (
				<p style={{ marginBottom: 0 }}>
					<strong>Sağlayıcı kesintisi:</strong> <MoneyDisplay value={split.providerFee} />
				</p>
			)}
		</Card>
	);
}

// ────────────────────────────────────────────────────────────────────────────
// Refund panel
// ────────────────────────────────────────────────────────────────────────────

interface RefundAttempt {
	request: {
		amount: number;
		currency: string;
		reason?: string;
		restock?: boolean;
		refundRequestId: string;
	};
	providerPending: boolean;
}

function RefundCard({
	order,
	items,
	onRefunded,
}: {
	order: Order;
	items: OrderItem[];
	onRefunded: () => Promise<void> | void;
}) {
	const api = usePluginAPI();
	const remainingMinor = order.paidTotal.amount - order.refundedTotal.amount;
	const factor = minorUnitsFactor(order.currency);
	const remainingMajor = remainingMinor / factor;
	const decimalPlaces = Math.log10(factor);

	const [amountMajor, setAmountMajor] = useState<number | undefined>(undefined);
	const [reason, setReason] = useState("");
	const [restock, setRestock] = useState(false);
	const [pending, setPending] = useState(false);
	const [attempt, setAttempt] = useState<RefundAttempt | null>(null);
	const submitting = useRef(false);
	const fieldsLocked = pending || attempt !== null;

	async function issueRefund(): Promise<void> {
		if (submitting.current) return;
		const amount = attempt?.request.amount ?? Math.round((amountMajor ?? 0) * factor);
		if (!Number.isSafeInteger(amount) || amount <= 0) {
			toast.error("Pozitif bir iade tutarı girin");
			return;
		}
		if (!attempt && amount > remainingMinor) {
			toast.error(
				"İade, iade edilebilir bakiyeyi aşıyor",
				"Tutarı kalan bakiyeye indirin.",
			);
			return;
		}

		submitting.current = true;
		setPending(true);
		try {
			let activeAttempt = attempt;
			if (!activeAttempt) {
				const fullRefund = amount === remainingMinor;
				const ok = await confirm({
					title: fullRefund ? "Kalan bakiye iade edilsin mi?" : "Kısmi iade yapılsın mı?",
					description: `The payment provider will refund ${formatMoney({ amount, currency: order.currency })} to the customer. This cannot be undone.`,
					confirmLabel: "İade yap",
					destructive: true,
				});
				if (!ok) return;
				activeAttempt = {
					request: {
						amount,
						currency: order.currency,
						reason: reason || undefined,
						restock: restock || undefined,
						refundRequestId: newRefundRequestId(),
					},
					providerPending: false,
				};
				setAttempt(activeAttempt);
			}

			const result = await api.post<{ refund: Refund }>(
				`admin/orders/refund?id=${encodeURIComponent(order.id)}`,
				activeAttempt.request,
			);
			if (result.refund?.status === "pending") {
				setAttempt({ ...activeAttempt, providerPending: true });
				toast.info("İade beklemede", "Sağlayıcının son sonucu için durumu yeniden kontrol edin.");
				return;
			}
			if (result.refund?.status === "failed") {
				toast.error(
					"Sağlayıcı iadeyi reddetti",
					"Sipariş değişmedi. Hazır olunca yeni deneme başlatın.",
				);
			} else if (result.refund?.status === "succeeded") {
				toast.success(
					"İade yapıldı",
					`${formatMoney(result.refund.amount)} returned to customer.`,
				);
			} else {
				throw new Error("İade yanıtında tanınan bir durum yok.");
			}
			setAmountMajor(undefined);
			setReason("");
			setRestock(false);
			setAttempt(null);
			await onRefunded();
		} catch (err) {
			toast.error("İade durumu alınamadı", err instanceof Error ? err.message : String(err));
		} finally {
			submitting.current = false;
			setPending(false);
		}
	}

	return (
		<Card title="İade yap">
			{remainingMinor <= 0 && !attempt ? (
				<Alert type="info" title="İade edilebilir bakiye yok">
					This order has already been fully refunded or never captured
					payment.
				</Alert>
			) : (
				<div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
					{attempt && !pending && (
						<Alert
							type="info"
							title={attempt.providerPending ? "İade beklemede" : "İade durumu alınamadı"}
						>
							{attempt.providerPending
								? "Sağlayıcının son sonucu için yeniden kontrol edin."
								: "Aynı bilgilerle iadeyi yeniden kontrol edin veya gönderin."}
						</Alert>
					)}
					<div style={{ fontSize: 13, color: T.text }}>
						Up to <MoneyDisplay value={{ ...order.paidTotal, amount: remainingMinor }} /> can
						still be refunded.
					</div>
					<div
						style={{
							display: "grid",
							gridTemplateColumns: "1fr 1fr",
							gap: 12,
						}}
					>
						<FormField label={`Amount (${order.currency})`} required>
							<NumberInput
								value={amountMajor}
								onChange={setAmountMajor}
								min={0}
								max={remainingMajor}
								step={1 / factor}
								placeholder={remainingMajor.toFixed(decimalPlaces)}
								disabled={fieldsLocked}
							/>
						</FormField>
						<FormField label="Gerekçe" description="İsteğe bağlı, iade geçmişinde görünür.">
							<Input
								value={reason}
								onChange={(e) => setReason(e.currentTarget.value)}
								placeholder="ör. Teslimatta hasarlı"
								disabled={fieldsLocked}
							/>
						</FormField>
					</div>
					{items.some((i) => !i.isDigital) && (
						<Toggle
							label="Stoka geri al"
							checked={restock}
							onChange={setRestock}
							disabled={fieldsLocked}
						/>
					)}
					<div style={{ display: "flex", gap: 8 }}>
						<Button
							variant="danger"
							disabled={pending || (!attempt && !amountMajor)}
							onClick={issueRefund}
						>
							{pending
								? "İade kontrol ediliyor…"
								: attempt?.providerPending
									? "İade durumunu kontrol et"
									: attempt
										? "İadeyi yeniden dene"
										: "İade yap"}
						</Button>
						<Button
							variant="secondary"
							disabled={fieldsLocked}
							onClick={() => setAmountMajor(remainingMajor)}
						>
							Fill remaining balance
						</Button>
					</div>
				</div>
			)}
		</Card>
	);
}

// ────────────────────────────────────────────────────────────────────────────
// Refund history
// ────────────────────────────────────────────────────────────────────────────

function RefundHistoryCard({ refunds }: { refunds: Refund[] }) {
	return (
		<Card title="İade geçmişi">
			{refunds.length === 0 ? (
				<EmptyState title="Henüz iade yok" />
			) : (
				<Table<Refund>
					data={refunds}
					getRowKey={(r) => r.id}
					columns={[
						{
							key: "amt",
							header: "Tutar",
							render: (r) => <MoneyDisplay value={r.amount} />,
						},
						{
							key: "reason",
							header: "Gerekçe",
							render: (r) => r.reason ?? "—",
						},
						{
							key: "status",
							header: "Durum",
							render: (r) => <StatusBadge status={r.status} />,
						},
						{
							key: "when",
							header: "Ne zaman",
							render: (r) => new Date(r.createdAt).toLocaleString(),
						},
					]}
				/>
			)}
		</Card>
	);
}
