import { describe, expect, test } from "bun:test";
import {
	PASSWORD_ITERATIONS,
	PASSWORD_LOCK_FAILURES,
	PASSWORD_LOCK_MS,
	assessLockout,
	emptyLockout,
	hashPassword,
	recordAttempt,
	timingSafeEqualBytes,
	timingSafeEqualHex,
	verifyPassword,
} from "../src/auth/password";

describe("password hashing", () => {
	test("PBKDF2-SHA256 verifies the same password and rejects a different one", async () => {
		const stored = await hashPassword("doğru-şifre-123");
		expect(stored.iterations).toBe(PASSWORD_ITERATIONS);
		expect(stored.iterations).toBeGreaterThanOrEqual(100_000);
		expect(stored.salt).toHaveLength(32);
		expect(stored.hash).toHaveLength(64);
		expect(await verifyPassword("doğru-şifre-123", stored.salt, stored.hash)).toBe(true);
		expect(await verifyPassword("yanlış-şifre-123", stored.salt, stored.hash)).toBe(false);
	});

	test("the same password and salt produce the same hash", async () => {
		const salt = "ab".repeat(16);
		const a = await hashPassword("tekrar", salt);
		const b = await hashPassword("tekrar", salt);
		expect(a.hash).toBe(b.hash);
		expect(timingSafeEqualHex(a.hash, b.hash)).toBe(true);
	});

	test("byte compare checks the whole buffer", () => {
		expect(timingSafeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
		expect(timingSafeEqualBytes(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
		expect(timingSafeEqualBytes(new Uint8Array([1, 2]), new Uint8Array([1, 2, 3]))).toBe(false);
	});
});

describe("lockout", () => {
	test("the fifth failure locks the account and a success clears it", () => {
		const now = 1_700_000_000_000;
		let state = emptyLockout();
		for (let i = 0; i < PASSWORD_LOCK_FAILURES - 1; i++) {
			state = recordAttempt(state, now, false);
			expect(state.lockedUntil).toBeNull();
		}
		state = recordAttempt(state, now, false);
		expect(state.failed).toBe(PASSWORD_LOCK_FAILURES);
		expect(state.lockedUntil).toBe(now + PASSWORD_LOCK_MS);
		expect(assessLockout(state, now + 1_000).locked).toBe(true);
		expect(assessLockout(state, now + PASSWORD_LOCK_MS).locked).toBe(false);
		expect(recordAttempt(state, now + 1_000, false).lockedUntil).toBe(state.lockedUntil);
		expect(recordAttempt(state, now + PASSWORD_LOCK_MS + 1, true)).toEqual(emptyLockout());
	});
});
