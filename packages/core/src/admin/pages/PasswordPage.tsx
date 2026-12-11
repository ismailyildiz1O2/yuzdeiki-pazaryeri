import { useState, type FormEvent } from "react";

/**
 * Signed-in admins set or replace their password here.
 * The EmDash profile screen has no extension point for this field.
 */
export function PasswordPage() {
	const [currentPassword, setCurrentPassword] = useState("");
	const [nextPassword, setNextPassword] = useState("");
	const [message, setMessage] = useState("");
	const [error, setError] = useState("");
	const [busy, setBusy] = useState(false);

	async function onSubmit(event: FormEvent) {
		event.preventDefault();
		setBusy(true);
		setError("");
		setMessage("");
		try {
			const response = await fetch("/_emdash/api/auth/password/change", {
				method: "POST",
				credentials: "include",
				headers: {
					"Content-Type": "application/json",
					"X-EmDash-Request": "1",
				},
				body: JSON.stringify({ currentPassword, nextPassword }),
			});
			const payload = (await response.json().catch(() => ({}))) as {
				error?: { message?: string };
			};
			if (!response.ok) {
				setError(payload.error?.message ?? "Şifre güncellenemedi");
				return;
			}
			setCurrentPassword("");
			setNextPassword("");
			setMessage("Şifre güncellendi.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<form onSubmit={onSubmit} style={{ display: "grid", gap: 12, maxWidth: 420 }}>
			<h1 style={{ margin: 0 }}>Şifre</h1>
			<p style={{ margin: 0 }}>
				Giriş e-postanız ve yeni şifre. Geçiş anahtarını Güvenlik ayarlarından ekleyebilirsiniz.
			</p>
			<label>
				Mevcut şifre
				<input
					type="password"
					value={currentPassword}
					autoComplete="current-password"
					onChange={(event) => setCurrentPassword(event.target.value)}
					style={{ display: "block", width: "100%", marginTop: 4, padding: 8 }}
				/>
			</label>
			<label>
				Yeni şifre
				<input
					type="password"
					value={nextPassword}
					autoComplete="new-password"
					required
					minLength={8}
					onChange={(event) => setNextPassword(event.target.value)}
					style={{ display: "block", width: "100%", marginTop: 4, padding: 8 }}
				/>
			</label>
			{error ? <p style={{ color: "#9b1c1c", margin: 0 }}>{error}</p> : null}
			{message ? <p style={{ margin: 0 }}>{message}</p> : null}
			<button type="submit" disabled={busy}>
				{busy ? "Kaydediliyor…" : "Şifreyi kaydet"}
			</button>
		</form>
	);
}
