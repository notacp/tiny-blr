#!/usr/bin/env python3
"""Makes the tiles the page shows from the model's paintings and the plain bake (docs/SEAMS.md §3.1, §3.2).

The image model paints each 2×2 block of tiles on its own, so whatever it decides differs from block to block: the
tone of asphalt and grass, how strong the mowing stripes are. The bake is one renderer's picture and has no such
breaks. So the ground is the bake's own, and the painting is kept only for what stands on the ground (buildings,
trees, cars: the mask from mask.mjs). There the painting's overall colour is brought to the bake's:

    out = painted + blur(bake − painted)

the blur taken over a block's objects alone (the ground's colour is not smeared into a roof), never beyond the block,
and as wide as the block, so it is one shift for the block. --ground-m above 0 treats the ground likewise with that
blur, keeping the painting's fine texture there; the joins then show again in the mowing stripes.

usage: python3 tools/bake/compose.py [--out public/tiles-styled] [--only bi_bj,...] [--ground-m 0] [--object-m 150] [--levels]
Reads public/tiles/0 (the bake), <out>/painted (the paintings, as restyle.mjs leaves them; public/tiles-styled's
where <out> has none) and
out/mask (mask.mjs; run that first). Writes <out>/0 and the coarser levels and manifest.json. With --only, just those
blocks' level-0 tiles (to try a setting), no coarser levels; with --levels, only the coarser levels and manifest. Needs Pillow and numpy.
"""
import json, os, sys, datetime
from concurrent.futures import ProcessPoolExecutor
import numpy as np
from PIL import Image

root = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
arg = lambda name, fallback: sys.argv[sys.argv.index(name) + 1] if name in sys.argv else fallback
plain_dir = os.path.join(root, 'public/tiles')
out_dir = os.path.join(root, arg('--out', 'public/tiles-styled'))
painted_dir = os.path.join(out_dir, 'painted') if os.path.isdir(os.path.join(out_dir, 'painted')) else os.path.join(root, 'public/tiles-styled/painted')
mask_dir = os.path.join(root, 'out/mask')
manifest = json.load(open(os.path.join(plain_dir, 'manifest.json')))
PX = manifest['px']
PPM = manifest['ppm']
# How broad a colour must be to come from the bake (the blur's standard deviation, in metres): on the ground (0: all
# of it, the ground is the bake's), and on what stands on it. There it is as wide as a block (256 m), which comes
# to one shift of colour for all a block's objects: at 2 m every roof unit glows, at 20 m a corner of roof holding
# mostly glass takes the glass's shift as a patch.
GROUND_M = float(arg('--ground-m', 0))
OBJECT_M = float(arg('--object-m', 150))
# The mask is grown by this much (m) and then softened over as much again: the model draws outlines a little outside
# the shapes it was given.
GROW_M = 0.5
QUALITY = 90


def blur(a, sigma):
	"""A Gaussian blur of a 2D or 3D float array (three box blurs), the picture's edge held at its border."""
	if sigma <= 0:
		return a
	# Three boxes of width w make a Gaussian of standard deviation sqrt((w² − 1) / 4).
	w = max(1, int(round(np.sqrt(4 * sigma * sigma + 1))) | 1)
	r = w // 2
	for axis in (0, 1):
		for _ in range(3):
			pad = [(0, 0)] * a.ndim
			pad[axis] = (r + 1, r)
			c = np.cumsum(np.pad(a, pad, mode='edge'), axis=axis, dtype=np.float64)
			n = a.shape[axis]
			hi = np.take(c, np.arange(w, w + n), axis=axis)
			lo = np.take(c, np.arange(0, n), axis=axis)
			a = ((hi - lo) / w).astype(np.float32)
	return a


def tile(folder, name, ext='webp', mode='RGB'):
	f = os.path.join(folder, f'{name}.{ext}')
	return np.asarray(Image.open(f).convert(mode), dtype=np.float32) if os.path.exists(f) else None


def block(b):
	"""Composes the tiles of block `b` ('bi_bj'); returns the names written."""
	bi, bj = map(int, b.split('_'))
	# Rows go up the view: tile (…, 2bj + 1) is the top half of the block's picture.
	kids = {(dx, dy): f'{2 * bi + dx}_{2 * bj + dy}' for dx in (0, 1) for dy in (0, 1)}
	P = np.zeros((2 * PX, 2 * PX, 3), np.float32)
	S = np.zeros_like(P)
	M = np.zeros((2 * PX, 2 * PX), np.float32)
	done = []
	for (dx, dy), name in kids.items():
		p, s, m = tile(os.path.join(plain_dir, '0'), name), tile(painted_dir, name), tile(mask_dir, name, 'png', 'L')
		if p is None:
			continue
		at = (slice((1 - dy) * PX, (2 - dy) * PX), slice(dx * PX, (dx + 1) * PX))
		# A tile with no painting keeps the bake's picture; the difference there is nothing.
		P[at] = p
		S[at] = s if s is not None else p
		if m is None:
			raise SystemExit(f'no mask for tile {name}: run node tools/bake/mask.mjs first')
		M[at] = m / 255
		if s is not None:
			done.append((name, at))
	if not done:
		return []
	grow = GROW_M * PPM
	# Grown: a blurred mask passes 0.5 at the shape's edge; taking it from 0.2 up moves the edge outwards.
	m = np.clip((blur(M, grow) - 0.2) / 0.6, 0, 1)
	m = blur(m, grow)
	g = 1 - m
	D = P - S
	# Each surface's broad difference from the bake, averaged over that surface alone.
	ground = blur(D * g[..., None], GROUND_M * PPM) / np.maximum(blur(g, GROUND_M * PPM), 1e-3)[..., None]
	objects = blur(D * m[..., None], OBJECT_M * PPM) / np.maximum(blur(m, OBJECT_M * PPM), 1e-3)[..., None]
	out = np.clip(S + g[..., None] * ground + m[..., None] * objects + 0.5, 0, 255).astype(np.uint8)
	os.makedirs(os.path.join(out_dir, '0'), exist_ok=True)
	for name, at in done:
		Image.fromarray(out[at]).save(os.path.join(out_dir, '0', f'{name}.webp'), quality=QUALITY, method=4)
	return [name for name, _ in done]


def parent(args):
	"""One tile of level z from the four of level z − 1 under it. A quarter with no tile here is the bake's."""
	z, name = args
	i, j = map(int, name.split('_'))
	big = Image.new('RGBA', (2 * PX, 2 * PX), (0, 0, 0, 0))
	for dx in (0, 1):
		for dy in (0, 1):
			kid = os.path.join(str(z - 1), f'{2 * i + dx}_{2 * j + dy}.webp')
			f = next((f for f in (os.path.join(out_dir, kid), os.path.join(plain_dir, kid)) if os.path.exists(f)), None)
			if f:
				big.paste(Image.open(f).convert('RGBA'), (dx * PX, (1 - dy) * PX))
	os.makedirs(os.path.join(out_dir, str(z)), exist_ok=True)
	# Where the bake has nothing either (beyond its edge) the tile is clear, as the page's own joinTiles leaves it.
	big = big.resize((PX, PX), Image.LANCZOS)
	(big if big.getextrema()[3][0] < 255 else big.convert('RGB')).save(os.path.join(out_dir, str(z), f'{name}.webp'), quality=QUALITY, method=4)


if __name__ == '__main__':
	painted = sorted(f[:-5] for f in os.listdir(painted_dir) if f.endswith('.webp'))
	up = lambda names: sorted({'_'.join(str(int(v) // 2) for v in n.split('_')) for n in names})
	only = arg('--only', None)
	blocks = [b for b in up(painted) if not only or b in only.split(',')]
	with ProcessPoolExecutor() as pool:
		# --levels: the coarser levels and manifest again from the level-0 tiles already there.
		base = sorted(f[:-5] for f in os.listdir(os.path.join(out_dir, '0')) if f.endswith('.webp')) if '--levels' in sys.argv else sorted(n for names in pool.map(block, blocks, chunksize=4) for n in names)
		print(f'{len(base)} tiles composed from {len(blocks)} blocks (ground {GROUND_M} m, objects {OBJECT_M} m)')
		if only:
			sys.exit(0)
		levels = [base]
		while len(levels[-1]) > 4:
			levels.append(up(levels[-1]))
			list(pool.map(parent, [(len(levels) - 1, n) for n in levels[-1]], chunksize=4))
			print(f'level {len(levels) - 1}: {len(levels[-1])} tiles')
	old = os.path.join(out_dir, 'manifest.json')
	styled = json.load(open(old)).get('styled') if os.path.exists(old) else None
	json.dump({**manifest, 'tiles': levels, 'styled': styled, 'composed': {'groundM': GROUND_M, 'objectM': OBJECT_M}, 'made': datetime.datetime.utcnow().isoformat() + 'Z'}, open(old, 'w'))
	print(f'wrote {old}')
