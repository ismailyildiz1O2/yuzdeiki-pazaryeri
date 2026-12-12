import { useEffect, useState, type FormEvent } from "react";

const headers = {
	"Content-Type": "application/json",
	"X-EmDash-Request": "1",
};

async function post(url: string, body: unknown): Promise<{ ok: boolean; message: string }> {
	const response = await fetch(url, {
		method: "POST",
		credentials: "include",
		headers,
		body: JSON.stringify(body),
	});
	const payload = (await response.json().catch(() => ({}))) as {
		data?: { message?: string };
		error?: { message?: string };
	};
	const message = payload.error?.message ?? payload.data?.message ?? "";
	return { ok: response.ok, message };
}

function Field({
	label,
	type,
	value,
	onChange,
	autoComplete,
}: {
	label: string;
	type: string;
	value: string;
	onChange: (value: string) => void;
	autoComplete: string;
}) {
	return (
		<label style={{ display: "block", textAlign: "left" }}>
			<span style={{ display: "block", marginBottom: 4, fontSize: 14 }}>{label}</span>
			<input
				type={type}
				value={value}
				autoComplete={autoComplete}
				required
				onChange={(event) => onChange(event.target.value)}
				style={{ width: "100%", padding: "8px 10px", border: "1px solid #ccc", borderRadius: 6 }}
			/>
		</label>
	);
}

/** Shown under the passkey control on login and on the setup sign-in step. */
export function LoginButton() {
	const setup = typeof window !== "undefined" && window.location.pathname.includes("/setup");
	const [email, setEmail] = useState("");
	const [name, setName] = useState("");
	const [password, setPassword] = useState("");
	const [setupToken, setSetupToken] = useState("");
	const [error, setError] = useState("");
	const [info, setInfo] = useState("");
	const [busy, setBusy] = useState(false);
	const [forgot, setForgot] = useState(false);

	useEffect(() => {
		if (!document.cookie.split("; ").some((part) => part.startsWith("emdash-locale="))) {
			document.cookie = "emdash-locale=tr; Path=/; Max-Age=31536000; SameSite=Lax";
		}
	}, []);

	async function onSubmit(event: FormEvent) {
		event.preventDefault();
		setBusy(true);
		setError("");
		setInfo("");
		try {
			if (forgot && !setup) {
				const result = await post("/_emdash/api/auth/password/forgot", { email });
				if (!result.ok) setError(result.message || "Gönderilemedi");
				else setInfo(result.message || "Hesap varsa sıfırlama bağlantısı gönderildi.");
				return;
			}
			const result = await post(setup ? "/_emdash/api/auth/password/setup" : "/_emdash/api/auth/password/login", {
				email,
				name,
				password,
				...(setup ? { setupToken } : {}),
			});
			if (!result.ok) {
				setError(result.message || "Giriş yapılamadı");
				return;
			}
			window.location.assign("/_emdash/admin");
		} finally {
			setBusy(false);
		}
	}

	return (
		<form onSubmit={onSubmit} style={{ display: "grid", gap: 12 }} onClick={(event) => event.stopPropagation()}>
			<strong style={{ textAlign: "left" }}>{setup ? "E-posta ve şifre ile kur" : "E-posta ile giriş"}</strong>
			<Field label="E-posta" type="email" value={email} onChange={setEmail} autoComplete="username" />
			{setup ? (
				<Field label="Ad" type="text" value={name} onChange={setName} autoComplete="name" />
			) : null}
			{setup ? (
				<Field label="Kurulum kodu" type="password" value={setupToken} onChange={setSetupToken} autoComplete="off" />
			) : null}
			{forgot && !setup ? null : (
				<Field
					label="Şifre"
					type="password"
					value={password}
					onChange={setPassword}
					autoComplete={setup ? "new-password" : "current-password"}
				/>
			)}
			{error ? <p style={{ color: "#9b1c1c", margin: 0, textAlign: "left" }}>{error}</p> : null}
			{info ? <p style={{ margin: 0, textAlign: "left" }}>{info}</p> : null}
			<button type="submit" disabled={busy} style={{ padding: "8px 12px" }}>
				{busy ? "Bekleyin…" : forgot && !setup ? "Sıfırlama bağlantısı gönder" : setup ? "Yönetici oluştur" : "Giriş yap"}
			</button>
			{setup ? null : (
				<button
					type="button"
					onClick={() => {
						setForgot((value) => !value);
						setError("");
						setInfo("");
					}}
					style={{ background: "transparent", border: 0, textDecoration: "underline", cursor: "pointer" }}
				>
					{forgot ? "Girişe dön" : "Şifremi unuttum"}
				</button>
			)}
		</form>
	);
}
