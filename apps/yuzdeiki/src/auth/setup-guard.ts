import { timingSafeEqualBytes } from "@dashcommerce/core";

export const SETUP_COOKIE = "yuzdeiki-kurulum";

/** EmDash wizard pages and APIs. The password setup route checks the body itself. */
export const EMDASH_SETUP_PREFIXES = ["/_emdash/admin/setup", "/_emdash/api/setup"] as const;

export function isEmDashSetupPath(pathname: string): boolean {
	return EMDASH_SETUP_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

export function expectedSetupToken(fromRuntime?: string): string {
	const runtime = fromRuntime?.trim();
	if (runtime) return runtime;
	const fromProcess = typeof process !== "undefined" ? process.env.ADMIN_SETUP_TOKEN : undefined;
	return (fromProcess ?? "").trim();
}

export function setupTokenMatches(provided: string, expected: string): boolean {
	if (!expected) return false;
	return timingSafeEqualBytes(new TextEncoder().encode(provided), new TextEncoder().encode(expected));
}

/** 409 once an admin exists, 403 when the token is missing or wrong, otherwise allow. */
export function decideSetupGate(input: {
	provided: string;
	expected: string;
	setupComplete: boolean;
}): 200 | 403 | 409 {
	if (input.setupComplete) return 409;
	if (!setupTokenMatches(input.provided, input.expected)) return 403;
	return 200;
}
