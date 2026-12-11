/**
 * Subscriptions admin — list with filters + pagination via
 * `useListControls`, plus cancel/pause/resume with confirm dialogs,
 * per-row pending states, and toast feedback.
 *
 * The payment provider is the source of truth for subscription state, so we
 * deliberately avoid optimistic updates: after every action we reload the
 * list so the row reflects whatever webhook response came back.
 */

import { useCallback, useMemo, useState } from "react";
import {
	Alert,
	Button,
	Card,
	Input,
	Loading,
	Select,
	Table,
	confirm,
	toast,
	usePluginAPI,
} from "../kit";
import { MoneyDisplay } from "../ui/MoneyDisplay";
import { StatusBadge } from "../ui/StatusBadge";
import { EmptyState } from "../ui/EmptyState";
import { intervalLabel } from "../../subscriptions/interval-label";
import { renewalAmountOf } from "../../subscriptions/renewal-amount";
import type { Subscription, SubscriptionStatus } from "../../types";
import { useListControls } from "../hooks/useListControls";
import { T } from "../theme";

type SubscriptionRow = Subscription & { providerLabel?: string };

type Action = "cancel-eop" | "cancel-now" | "pause" | "resume";

interface SubscriptionsFilters {
	status: SubscriptionStatus | "";
	email: string;
	productId: string;
	from: string;
	to: string;
}

const STATUS_FILTERS: {
	value: SubscriptionsFilters["status"];
	label: string;
}[] = [
	{ value: "", label: "Tüm durumlar" },
	{ value: "active", label: "Aktif" },
	{ value: "trialing", label: "Deneme" },
	{ value: "past_due", label: "Gecikmiş" },
	{ value: "paused", label: "Duraklatıldı" },
	{ value: "canceled", label: "İptal edildi" },
	{ value: "unpaid", label: "Ödenmedi" },
];

const INITIAL: SubscriptionsFilters = {
	status: "",
	email: "",
	productId: "",
	from: "",
	to: "",
};

function isCancellable(sub: Subscription): boolean {
	const cancelled: SubscriptionStatus[] = ["canceled", "incomplete_expired"];
	return !cancelled.includes(sub.status) && !sub.cancelAtPeriodEnd;
}

function isProviderManaged(sub: Subscription): boolean {
	return Boolean(sub.providerId && sub.providerId !== "stripe");
}

function isPausable(sub: Subscription): boolean {
	return (sub.status === "active" || sub.status === "trialing") && !isProviderManaged(sub);
}

function isResumable(sub: Subscription): boolean {
	return sub.status === "paused" || (isProviderManaged(sub) && sub.status === "canceled");
}

export function SubscriptionsPage() {
	const api = usePluginAPI();
	const [pending, setPending] = useState<{ id: string; action: Action } | null>(null);

	const buildQuery = useMemo(
		() => (f: SubscriptionsFilters) => ({
			status: f.status || undefined,
			email: f.email.trim() || undefined,
			productId: f.productId.trim() || undefined,
			from: f.from || undefined,
			to: f.to || undefined,
		}),
		[],
	);

	const { filters, setFilter, resetFilters, items, loading, error, hasMore, loadMore, reload } =
		useListControls<SubscriptionsFilters, SubscriptionRow>({
			api,
			endpoint: "admin/subscriptions",
			initialFilters: INITIAL,
			buildQuery,
			limit: 50,
		});

	const act = useCallback(
		async (sub: Subscription, action: Action): Promise<void> => {
			if (pending) return;
			if (action === "cancel-now" || action === "cancel-eop") {
				const immediate = action === "cancel-now";
				const ok = await confirm({
					title: immediate ? "Abonelik hemen iptal edilsin mi?" : "Dönem sonunda iptal edilsin mi?",
					description: immediate
						? "Müşteri erişimini hemen kaybeder. Kalan süre kendiliğinden iade edilmez."
						: `Access continues until ${new Date(sub.currentPeriodEnd).toLocaleDateString()}, then the payment provider will cancel the subscription.`,
					confirmLabel: immediate ? "Hemen iptal et" : "Dönem sonunda iptal",
					destructive: true,
				});
				if (!ok) return;
			}
			if (action === "pause") {
				const ok = await confirm({
					title: "Abonelik duraklatılsın mı?",
					description:
						"The payment provider stops generating invoices until the subscription is resumed. The customer keeps their record but won't be billed.",
					confirmLabel: "Pause",
				});
				if (!ok) return;
			}
			setPending({ id: sub.id, action });
			try {
				const actionBase = `admin/subscriptions/action?id=${encodeURIComponent(sub.id)}`;
				if (action === "cancel-eop") {
					await api.post(`${actionBase}&action=cancel`, {
						mode: "at_period_end",
					});
					toast.success("Dönem sonunda iptal edilecek");
				} else if (action === "cancel-now") {
					await api.post(`${actionBase}&action=cancel`, {
						mode: "immediate",
					});
					toast.success("Abonelik iptal edildi");
				} else if (action === "pause") {
					await api.post(`${actionBase}&action=pause`, {});
					toast.success("Abonelik duraklatıldı");
				} else if (action === "resume") {
					await api.post(`${actionBase}&action=resume`, {});
					toast.success("Abonelik sürdürüldü");
				}
				await reload();
			} catch (err) {
				toast.error("İşlem başarısız", err instanceof Error ? err.message : String(err));
			} finally {
				setPending(null);
			}
		},
		[api, pending, reload],
	);

	const activeFilters = [
		filters.status,
		filters.email.trim(),
		filters.productId.trim(),
		filters.from,
		filters.to,
	].filter((v) => v !== "" && v !== undefined).length;

	return (
		<Card title="Abonelikler">
			<div
				style={{
					display: "grid",
					gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
					gap: 12,
					marginBottom: 12,
				}}
			>
				<Select
					label="Durum"
					value={filters.status}
					options={STATUS_FILTERS}
					onChange={(e) => setFilter("status", e.currentTarget.value as SubscriptionStatus | "")}
				/>
				<Input
					label="Müşteri e-postası"
					value={filters.email}
					onChange={(e) => setFilter("email", e.currentTarget.value)}
					placeholder="ör. ayse@"
				/>
				<Input
					label="Ürün kimliği"
					value={filters.productId}
					onChange={(e) => setFilter("productId", e.currentTarget.value)}
					placeholder="ULID or slug"
				/>
				<Input
					label="Başlangıç"
					type="date"
					value={filters.from}
					onChange={(e) => setFilter("from", e.currentTarget.value)}
				/>
				<Input
					label="Bitiş"
					type="date"
					value={filters.to}
					onChange={(e) => setFilter("to", e.currentTarget.value)}
				/>
			</div>
			{activeFilters > 0 && (
				<div
					style={{
						display: "flex",
						gap: 8,
						alignItems: "center",
						marginBottom: 12,
					}}
				>
					<span style={{ color: T.textMuted, fontSize: 13 }}>
						{activeFilters} filter{activeFilters === 1 ? "" : "s"} applied
					</span>
					<Button size="sm" variant="secondary" onClick={resetFilters}>
						Clear
					</Button>
				</div>
			)}

			{error && (
				<Alert type="error" title="Abonelikler yüklenemedi">
					{error}
				</Alert>
			)}

			{items.length === 0 && !loading ? (
				<EmptyState
					title={activeFilters > 0 ? "Eşleşen abonelik yok" : "Henüz abonelik yok"}
					description={
						activeFilters > 0
							? "Süzgeçleri genişletin."
							: "Müşteri abonelik ürünü alınca burada görünür."
					}
				/>
			) : (
				<>
					<Table<SubscriptionRow>
						data={items}
						getRowKey={(s) => s.id}
						columns={[
							{
								key: "provider",
								header: "Sağlayıcı",
								render: (s) => s.providerLabel ?? s.providerId ?? "Stripe",
							},
							{
								key: "status",
								header: "Durum",
								render: (s) => (
									<div
										style={{
											display: "flex",
											flexDirection: "column",
											gap: 4,
										}}
									>
										<StatusBadge status={s.status} />
										{s.cancelAtPeriodEnd && (
											<span style={{ fontSize: 12, color: T.warning }}>Dönem sonunda iptal</span>
										)}
									</div>
								),
							},
							{
								key: "amt",
								header: "Tutar",
								render: (s) => (
									<>
										<MoneyDisplay value={renewalAmountOf(s)} />
										<span style={{ color: T.textMuted }}>
											{" "}
											/ {intervalLabel(s.interval, s.intervalCount)}
										</span>
									</>
								),
							},
							{
								key: "period",
								header: "Cari dönem",
								render: (s) =>
									`${new Date(s.currentPeriodStart).toLocaleDateString()} → ${new Date(
										s.currentPeriodEnd,
									).toLocaleDateString()}`,
							},
							{
								key: "act",
								header: "",
								render: (s) => (
									<SubscriptionActions sub={s} pending={pending} onAct={(a) => act(s, a)} />
								),
							},
						]}
					/>
					<div
						style={{
							display: "flex",
							justifyContent: "center",
							padding: 12,
						}}
					>
						{loading ? (
							<Loading label="Yükleniyor…" />
						) : hasMore ? (
							<Button variant="secondary" onClick={loadMore}>
								Load more
							</Button>
						) : items.length > 0 ? (
							<span style={{ color: T.textMuted, fontSize: 13 }}>
								End of results — {items.length} subscriptions
							</span>
						) : null}
					</div>
				</>
			)}
		</Card>
	);
}

function SubscriptionActions({
	sub,
	pending,
	onAct,
}: {
	sub: Subscription;
	pending: { id: string; action: Action } | null;
	onAct: (action: Action) => void;
}) {
	const isPendingHere = pending?.id === sub.id;
	const label = (action: Action, fallback: string): string => {
		if (isPendingHere && pending?.action === action) return "İşleniyor…";
		return fallback;
	};

	return (
		<div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
			{isResumable(sub) && (
				<Button
					size="sm"
					variant="primary"
					disabled={isPendingHere}
					onClick={() => onAct("resume")}
				>
					{label("resume", "Sürdür")}
				</Button>
			)}
			{isPausable(sub) && (
				<Button
					size="sm"
					variant="secondary"
					disabled={isPendingHere}
					onClick={() => onAct("pause")}
				>
					{label("pause", "Duraklat")}
				</Button>
			)}
			{isCancellable(sub) && (
				<>
					{!isProviderManaged(sub) && (
						<Button
							size="sm"
							variant="secondary"
							disabled={isPendingHere}
							onClick={() => onAct("cancel-eop")}
						>
							{label("cancel-eop", "Dönem sonunda iptal")}
						</Button>
					)}
					<Button
						size="sm"
						variant="danger"
						disabled={isPendingHere}
						onClick={() => onAct("cancel-now")}
					>
						{label("cancel-now", "Hemen iptal et")}
					</Button>
				</>
			)}
		</div>
	);
}
