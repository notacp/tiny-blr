// Runs the server and starts it again whenever its code changes or it stops, so edits show up without a restart.
// File times are checked by hand once a second: change notices do not always arrive for files edited from outside.
import { spawn } from 'node:child_process'
import { readdir, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const watched = async () => {
	const files = [path.join(root, 'server.mjs')]
	for (const dir of ['src', 'public/shared']) for (const f of await readdir(path.join(root, dir))) files.push(path.join(root, dir, f))
	let latest = 0
	for (const f of files) latest = Math.max(latest, (await stat(f).catch(() => ({ mtimeMs: 0 }))).mtimeMs)
	return latest
}

let child
let seen = await watched()
const start = () => {
	child = spawn(process.execPath, [path.join(root, 'server.mjs')], { stdio: 'inherit', cwd: root })
	child.on('exit', (code, signal) => {
		if (signal === 'SIGTERM') return start()
		console.log(`server stopped (${code}); starting again in 3 s`)
		setTimeout(start, 3000)
	})
}
start()
setInterval(async () => {
	const latest = await watched().catch(() => seen)
	if (latest > seen) {
		seen = latest
		console.log('code changed; restarting')
		child.kill('SIGTERM')
	}
}, 1000)
for (const sig of ['SIGINT', 'SIGHUP', 'SIGTERM']) process.on(sig, () => {
	child.removeAllListeners('exit')
	child.kill()
	process.exit(0)
})
