// How the page is sent what is live: each aircraft's line only when the page does not already have it, and the reply
// compressed. The lines are most of a snapshot (65 of 68 KB), and most of them are the same from one poll to the next.
import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'

/**
 * Marks each aircraft of `snapshot` (World.snapshot) with `pv`, a mark of its line as sent, and leaves out the lines
 * the page already has. `have` is what the page holds: 'id:pv,id:pv'. Changes and returns `snapshot`.
 */
export function slim(snapshot, have = '') {
	const held = new Map(have.split(',').map((s) => s.split(':')))
	for (const ac of snapshot.aircraft) {
		ac.pv = createHash('md5').update(JSON.stringify(ac.path)).digest('base64url').slice(0, 8)
		if (held.get(ac.id) === ac.pv) delete ac.path
	}
	return snapshot
}

/** `body` (a string or Buffer) gzipped where the asker (`req`) takes that, with the headers to send with it. */
export function packed(req, body) {
	if (!/\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) return { body, headers: {} }
	return { body: gzipSync(body), headers: { 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' } }
}
