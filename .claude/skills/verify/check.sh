#!/bin/bash
# Runs Tiny BLR's checks and leaves the evidence in out/verify/ (gitignored).
# usage: bash .claude/skills/verify/check.sh [tests] [motion] [views] [overlaps]   (default: all four)
# overlaps is npm test's slow one (about 5 minutes); it runs beside the others, so name the others alone to be quick.
# BASE=ref: what the motion figures are compared with (default main).
set -uo pipefail
cd "$(dirname "$0")/../../.." || exit 1
out=$PWD/out/verify
mkdir -p "$out"
[ $# -eq 0 ] && set -- tests motion views overlaps
failed=0
server=
base=
slow=
trap '[ -n "$server" ] && kill "$server" 2>/dev/null && wait "$server" 2>/dev/null; [ -n "$base" ] && rm -rf "$base"' EXIT

tests() {
	rm -rf "$out/tests"; mkdir -p "$out/tests"
	export out
	# The same list as npm test but for the overlaps, four at a time: they share no files or ports.
	node -p "require('./package.json').scripts.test.split('&&').map((s) => s.trim().split(/\s+/)[1]).filter((f) => f !== 'test/vehicle-overlaps.mjs').join('\n')" |
		xargs -P 4 -I{} bash -c 'log="$out/tests/$(basename "$1").log"; node "$1" >"$log" 2>&1 && echo "ok   $1" || { echo "FAIL $1 ($log)"; exit 1; }' _ {} || failed=1
}

motion() {
	git diff --quiet "${BASE:-main}" -- src public tools && echo "NOTE: src, public and tools are the same as ${BASE:-main}: the comparison shows nothing (set BASE to an older commit)"
	base=$(mktemp -d)
	git archive "${BASE:-main}" src public tools test authored package.json | tar -x -C "$base" || { failed=1; return; }
	node "$base/tools/replay.mjs" >"$out/motion-base.json" && node tools/replay.mjs >"$out/motion-now.json" || { echo 'FAIL replay'; failed=1; return; }
	echo "motion, ${BASE:-main} against now (no lines: identical):"
	diff "$out/motion-base.json" "$out/motion-now.json"
	node -e "
		const g = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')).ground
		const bad = ['frames_backwards', 'pivots_on_the_spot_frames', 'overlap_seconds'].filter((k) => g[k] !== 0)
		for (const k of bad) console.log('FAIL motion: ' + k + ' is ' + g[k] + ', must be 0')
		process.exit(bad.length ? 1 : 0)" "$out/motion-now.json" || failed=1
}

# It steps the page's clock itself, so a busy machine makes it slower, not different.
overlaps() {
	node test/vehicle-overlaps.mjs >"$out/overlaps.log" 2>&1 || { echo "FAIL overlaps ($out/overlaps.log)"; return 1; }
	echo "overlaps: $(tail -1 "$out/overlaps.log")"
}

shot() {
	local name=$1; shift
	node tools/harness/shot.mjs "$out/$name.png" --port "$port" "$@" >"$out/$name.log" 2>&1 || { echo "FAIL $name ($out/$name.log)"; return 1; }
	# shot.mjs prints the page's errors but still exits 0.
	if grep -E '^(page error|console):' "$out/$name.log"; then echo "FAIL $name"; return 1; fi
	echo "shot $out/$name.png"
}

views() {
	port=$(node -e "const s=require('net').createServer().listen(0,()=>{console.log(s.address().port);s.close()})")
	node tools/harness/serve.mjs 3700 "$port" >"$out/serve.log" 2>&1 &
	server=$!
	curl -sf --retry 30 --retry-delay 1 --retry-connrefused -o /dev/null "http://localhost:$port/" || { echo "FAIL server ($out/serve.log)"; failed=1; return; }
	# The five views of HANDOFF.md §7.1, two at a time (software WebGL takes several cores each).
	shot apron --at 560,430,4 --size 1190x700 & a=$!
	shot landside --at 470,120,2.2 --size 1190x700 & b=$!
	wait $a || failed=1; wait $b || failed=1
	shot close --follow VTIZD,11 & a=$!
	shot wide --at 1730,190,5 & b=$!
	wait $a || failed=1; wait $b || failed=1
	shot night --query '?night=1' --at 520,230,2.6 || failed=1
}

for part in "$@"; do
	case $part in tests|motion|views|overlaps) ;; *) echo "unknown part: $part"; exit 2 ;; esac
done
case " $* " in *' overlaps '*) overlaps & slow=$! ;; esac
for part in "$@"; do
	[ "$part" = overlaps ] || { echo "== $part"; $part; }
done
[ -n "$slow" ] && { echo '== waiting for overlaps'; wait "$slow" || failed=1; }
[ $failed -eq 0 ] && echo "passed: $*. Now look at the pictures and the motion figures" || echo 'CHECKS FAILED'
exit $failed
