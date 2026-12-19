import { describe, expect, it } from "bun:test";
import { canonicalRedirect } from "../src/lib/canonical-redirect";

function run(url: string, init: RequestInit = {}) {
	const u = new URL(url);
	const headers = new Headers(init.headers);
	if (!headers.has("host")) headers.set("host", u.host);
	return canonicalRedirect(new Request(url, { ...init, headers }), u);
}

describe("canonical redirect", () => {
	it("sends www to the apex over https and keeps path and query", () => {
		const r = run("https://www.yuzdeiki.com/shop?q=a%20b");
		expect(r?.status).toBe(301);
		expect(r?.headers.get("location")).toBe("https://yuzdeiki.com/shop?q=a%20b");
	});
	it("sends http apex to https", () => {
		const r = run("http://yuzdeiki.com/odeme");
		expect(r?.status).toBe(301);
		expect(r?.headers.get("location")).toBe("https://yuzdeiki.com/odeme");
	});
	it("sends http www straight to https apex", () => {
		expect(run("http://www.yuzdeiki.com/")?.headers.get("location")).toBe("https://yuzdeiki.com/");
	});
	it("uses x-forwarded-proto when the URL says https", () => {
		const r = run("https://yuzdeiki.com/x", { headers: { "x-forwarded-proto": "http" } });
		expect(r?.headers.get("location")).toBe("https://yuzdeiki.com/x");
	});
	it("does not redirect https apex (no loop)", () => {
		expect(run("https://yuzdeiki.com/")).toBeNull();
		expect(run("https://yuzdeiki.com/", { headers: { "x-forwarded-proto": "https" } })).toBeNull();
		const first = run("https://www.yuzdeiki.com/a");
		const loc = first!.headers.get("location")!;
		expect(run(loc)).toBeNull();
	});
	it("never redirects localhost, 127.0.0.1 or workers.dev", () => {
		expect(run("http://localhost:8787/")).toBeNull();
		expect(run("http://127.0.0.1:8787/")).toBeNull();
		expect(run("https://yuzdeiki-pazaryeri.taslakkitap.workers.dev/")).toBeNull();
		expect(run("http://yuzdeiki-pazaryeri.taslakkitap.workers.dev/")).toBeNull();
	});
	it("does not redirect POST or other methods", () => {
		expect(run("http://yuzdeiki.com/cb", { method: "POST" })).toBeNull();
		expect(run("https://www.yuzdeiki.com/cb", { method: "POST" })).toBeNull();
	});
	it("redirects HEAD", () => {
		expect(run("https://www.yuzdeiki.com/", { method: "HEAD" })?.status).toBe(301);
	});
});
