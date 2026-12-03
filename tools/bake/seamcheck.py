#!/usr/bin/env python3
"""How well the restyled tiles join: the colour step across every tile edge, for edges inside one painted block and
edges between two blocks, beside the same figure for the plain bake (which has no joins to show).

usage: python3 tools/bake/seamcheck.py [--styled public/tiles-styled] [--worst 12]
Needs Pillow and numpy (pip install pillow numpy).

A step is the mean absolute difference (0 to 255, over red, green and blue) between the strips either side of an
edge, each 16 px deep and averaged along the edge in 16 pieces. About 6 and over shows as a line on screen.
The map joins well when "between blocks" reads the same as "inside a block". Exits 1 if its median is over 1.3 times.
"""
import json, os, sys
import numpy as np
from PIL import Image

root = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..'))
arg = lambda name, fallback: sys.argv[sys.argv.index(name) + 1] if name in sys.argv else fallback
styled_dir = os.path.join(root, arg('--styled', 'public/tiles-styled'))
plain_dir = os.path.join(root, 'public/tiles')
styled = set(json.load(open(os.path.join(styled_dir, 'manifest.json')))['tiles'][0])
plain = set(json.load(open(os.path.join(plain_dir, 'manifest.json')))['tiles'][0])

cache = {}
def edges(folder, name):
	key = (folder, name)
	if key not in cache:
		im = np.asarray(Image.open(os.path.join(folder, '0', name + '.webp')).convert('RGB').resize((256, 256), Image.BOX), dtype=np.float32)
		piece = lambda a, axis: a.mean(axis=axis).reshape(16, 16, 3).mean(axis=1)
		cache[key] = {'L': piece(im[:, :4], 1), 'R': piece(im[:, -4:], 1), 'T': piece(im[:4, :], 0), 'B': piece(im[-4:, :], 0)}
	return cache[key]
step = lambda folder, a, b, ea, eb: float(np.abs(edges(folder, a)[ea] - edges(folder, b)[eb]).mean())

rows = {('restyled', 'inside a block'): [], ('restyled', 'between blocks'): [], ('plain bake', 'inside a block'): [], ('plain bake', 'between blocks'): []}
worst = []
for name in sorted(styled & plain):
	i, j = map(int, name.split('_'))
	# Tile (i + 1, j) is to the right; (i, j + 1) is above. A block is tiles 2b and 2b + 1 each way.
	for ni, nj, ea, eb in ((i + 1, j, 'R', 'L'), (i, j + 1, 'T', 'B')):
		other = f'{ni}_{nj}'
		if other not in styled or other not in plain:
			continue
		where = 'inside a block' if (i // 2, j // 2) == (ni // 2, nj // 2) else 'between blocks'
		s, p = step(styled_dir, name, other, ea, eb), step(plain_dir, name, other, ea, eb)
		rows[('restyled', where)].append(s)
		rows[('plain bake', where)].append(p)
		if where == 'between blocks':
			worst.append((s - p, s, p, name, other))

print(f'{len(styled & plain)} restyled tiles; {len(plain - styled)} tiles show the plain bake (their block was rejected)')
print(f'{"":28}{"edges":>7}{"median":>8}{"90%":>7}{"over 6":>8}')
for (kind, where), v in rows.items():
	v = np.array(v)
	print(f'{kind + ", " + where:28}{len(v):7d}{np.median(v):8.1f}{np.percentile(v, 90):7.1f}{100 * (v > 6).mean():7.0f}%')
worst.sort(reverse=True)
print('worst joins (restyled step, plain step, tiles):')
for _, s, p, a, b in worst[: int(arg('--worst', 12))]:
	print(f'  {s:5.1f} {p:5.1f}  {a} | {b}')
inside, between = np.median(rows[('restyled', 'inside a block')]), np.median(rows[('restyled', 'between blocks')])
sys.exit(0 if between <= 1.3 * inside else 1)
