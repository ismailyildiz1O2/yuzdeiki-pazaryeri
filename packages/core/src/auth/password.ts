/**
 * Workers-safe password hashing and account lockout.
 *
 * PBKDF2-SHA256 via Web Crypto. The hash compare walks every byte so a
 * mismatch on the first character does not return early.
 */

export const PASSWORD_ITERATIONS = 100_000;
export const PASSWORD_LOCK_FAILURES = 5;
export const PASSWORD_LOCK_MS = 15 * 60 * 1000;
const HASH_BYTES = 32;
const SALT_BYTES = 16;

export interface LockoutState {
	failed: number;
	lockedUntil: number | null;
}

export interface PasswordHash {
	salt: string;
	hash: string;
	iterations: number;
}

function bytesToHex(bytes: Uint8Array): string {
	return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function hexToBytes(hex: string): Uint8Array {
	const clean = hex.length % 2 === 0 ? hex : `0${hex}`;
	const out = new Uint8Array(clean.length / 2);
	for (let i = 0; i < out.length; i++) out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
	return out;
}

/** True when every byte matches. Length mismatches still scan a fixed buffer. */
export function timingSafeEqualBytes(left: Uint8Array, right: Uint8Array): boolean {
	const length = Math.max(left.length, right.length, 1);
	let diff = left.length ^ right.length;
	for (let i = 0; i < length; i++) {
		diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
	}
	return diff === 0;
}

export function timingSafeEqualHex(left: string, right: string): boolean {
	return timingSafeEqualBytes(hexToBytes(left), hexToBytes(right));
}

export async function hashPassword(password: string, saltHex?: string): Promise<PasswordHash> {
	const salt = saltHex ? hexToBytes(saltHex) : crypto.getRandomValues(new Uint8Array(SALT_BYTES));
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(password),
		"PBKDF2",
		false,
		["deriveBits"],
	);
	const bits = await crypto.subtle.deriveBits(
		{ name: "PBKDF2", salt: salt as BufferSource, iterations: PASSWORD_ITERATIONS, hash: "SHA-256" },
		key,
		HASH_BYTES * 8,
	);
	return {
		salt: bytesToHex(salt),
		hash: bytesToHex(new Uint8Array(bits)),
		iterations: PASSWORD_ITERATIONS,
	};
}

let dummyHash: PasswordHash | null = null;

/** A real PBKDF2 result used when the account does not exist, so the work stays similar. */
export async function dummyPasswordHash(): Promise<PasswordHash> {
	if (!dummyHash) dummyHash = await hashPassword("not-a-real-password", "11".repeat(SALT_BYTES));
	return dummyHash;
}

export async function verifyPassword(
	password: string,
	saltHex: string,
	expectedHash: string,
): Promise<boolean> {
	const actual = await hashPassword(password, saltHex);
	return timingSafeEqualHex(actual.hash, expectedHash);
}

export function emptyLockout(): LockoutState {
	return { failed: 0, lockedUntil: null };
}

/**
 * Drop an expired lock. A live lock is left unchanged so extra guesses
 * do not push the deadline further out.
 */
export function assessLockout(state: LockoutState, now: number): { locked: boolean; state: LockoutState } {
	if (state.lockedUntil != null && now < state.lockedUntil) {
		return { locked: true, state };
	}
	if (state.lockedUntil != null) {
		return { locked: false, state: emptyLockout() };
	}
	return { locked: false, state };
}

/** Apply one password attempt. The fifth failure arms the lock. */
export function recordAttempt(state: LockoutState, now: number, success: boolean): LockoutState {
	const assessed = assessLockout(state, now);
	if (assessed.locked) return assessed.state;
	if (success) return emptyLockout();
	const failed = assessed.state.failed + 1;
	if (failed >= PASSWORD_LOCK_FAILURES) {
		return { failed, lockedUntil: now + PASSWORD_LOCK_MS };
	}
	return { failed, lockedUntil: null };
}
