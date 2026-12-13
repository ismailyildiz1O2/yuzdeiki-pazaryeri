// Minimal typing for the Workers runtime module (bindings and secrets).
declare module "cloudflare:workers" {
	export const env: Record<string, unknown>;
}
