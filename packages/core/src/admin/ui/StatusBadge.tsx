import { STATUS_FILL, STATUS_FILL_DEFAULT, T } from "../theme";

const STATUS_LABEL: Record<string, string> = {
	pending: "Beklemede",
	processing: "Hazırlanıyor",
	"on-hold": "Bekletildi",
	completed: "Tamamlandı",
	cancelled: "İptal",
	canceled: "İptal",
	refunded: "İade edildi",
	"partially-refunded": "Kısmi iade",
	failed: "Başarısız",
	paid: "Ödendi",
	unpaid: "Ödenmedi",
	active: "Aktif",
	paused: "Duraklatıldı",
	past_due: "Gecikmiş",
	"past-due": "Gecikmiş",
	trialing: "Deneme",
	approved: "Onaylandı",
	rejected: "Reddedildi",
	spam: "İstenmeyen",
	draft: "Taslak",
	published: "Yayında",
};

export function StatusBadge({ status }: { status: string }) {
	const color = STATUS_FILL[status] ?? STATUS_FILL_DEFAULT;
	const label = STATUS_LABEL[status] ?? status;
	return (
		<span
			style={{
				background: color,
				color: T.onFill,
				borderRadius: 4,
				padding: "2px 8px",
				fontSize: "0.8em",
				textTransform: "uppercase",
				letterSpacing: 0.5,
			}}
		>
			{label}
		</span>
	);
}
