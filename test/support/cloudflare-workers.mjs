// A stand-in for the Workers runtime's `cloudflare:workers` (test/support/hooks.mjs): only what worker/field.mjs uses.
export class DurableObject {
	constructor(ctx, env) {
		this.ctx = ctx
		this.env = env
	}
}
