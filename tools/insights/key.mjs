// The private signing key stays on this Mac. Only its public verifier is bundled with the Worker.
import { createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { STORE } from '../../worker/insights.mjs'

const file = new URL('../../local/insights/owner.pem', import.meta.url)
export function owner() {
	return existsSync(file) ? createPrivateKey(readFileSync(file)) : null
}
export function setup() {
	mkdirSync(new URL('.', file), { recursive: true, mode: 0o700 })
	if (!existsSync(file)) {
		const { privateKey } = generateKeyPairSync('ed25519')
		writeFileSync(file, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
	}
}
export const verifier = (privateKey) => (privateKey ? createPublicKey(privateKey).export({ format: 'jwk' }) : null)
export const signature = (key, now) => 'Signature ' + now + '.' + sign(null, Buffer.from(STORE + '.' + now), key).toString('base64')
