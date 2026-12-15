"""
The fuselage's details as the makers' drawings show them: cockpit panes, doors and cabin windows.

Reads the same side views as audit.py (airport-planning documents in local/planning/, never committed) and prints
what is drawn inside the fuselage, in metres back from the nose and up from the ground, laid over the aircraft as
audit.py lays it (the silhouette's width is the type's length; it stands on its lowest tyre). Only numbers come into
the project (public/shared/airframes.js, each type's `detail`).

usage: python3 tools/models/details.py TYPE            the doors and windows found, as a `detail` line
       python3 tools/models/details.py TYPE write      the same, put into public/shared/airframes.js
       python3 tools/models/details.py TYPE nose [m]   every line drawn in the first m metres (default 9), to put the
                                                    cockpit's panes together from
       python3 tools/models/details.py TYPE picture out.png [b0 b1]   the side view with a metre grid, to look at

Vector pages only (how: fill or lines); for a type whose page is a picture, `picture` shows it under the grid.
"""
import json, math, os, re, sys
import numpy as np
import pymupdf
from PIL import Image, ImageDraw
sys.path.insert(0, os.path.dirname(__file__))
import audit

def lengths():
	"""Each type's length from airframes.js."""
	src = open(os.path.join(audit.ROOT, 'public', 'shared', 'airframes.js')).read()
	return {m.group(1): float(m.group(2)) for m in re.finditer(r"^\t(\w+): \{\n\t\tL: ([\d.]+)", src, re.M)}

def frame(type_):
	"""The side view's page, and how its points become metres: (page, x of the nose, y of the ground, points a metre).
	For a picture page the same in the picture's own pixels, and the picture."""
	t = audit.TYPES[type_]
	v = t['views']['side']
	doc = pymupdf.open(os.path.join(audit.PLANNING, audit.DOCS[t['doc']][0]))
	page = doc[v['page'] - 1]
	# audit.drawing crops its silhouette to the aircraft; the crop's place is found again here from the same picture.
	full, zoom = uncropped(type_, 'side')
	rows = np.flatnonzero(full.any(1))
	cols = np.flatnonzero(full.any(0))
	x0, y0 = v['clip'][0], v['clip'][1]
	L = lengths()[type_]
	k = ((cols[-1] + 1 - cols[0]) / zoom) / L
	return doc, page, v, x0 + cols[0] / zoom, y0 + (rows[-1] + 1) / zoom, k

def uncropped(type_, view):
	"""audit.drawing's silhouette before it is cropped (the same steps), and its pixels a point."""
	keep = {}
	real = audit.keep_large
	def spy(mask, share=0.004):
		keep['m'] = real(mask, share)
		return keep['m']
	audit.keep_large = spy
	try:
		_, zoom = audit.drawing(type_, view)
	finally:
		audit.keep_large = real
	return keep['m'], zoom

def segments(type_):
	"""Every stroked line of the side view's page as runs of points in metres [(b, z), ...]."""
	doc, page, v, nx, gy, k = frame(type_)
	if v['how'] == 'image':
		raise SystemExit(f'{type_}: its page is a picture; use `picture`')
	out = []
	for d in page.get_drawings():
		if 's' not in d['type']:
			continue
		run = []
		def flush():
			if len(run) > 1:
				out.append(list(run))
			run.clear()
		for it in d['items']:
			if it[0] == 'l':
				pts = [it[1], it[2]]
			elif it[0] == 'c':
				# A curve, as eight straight pieces.
				p0, p1, p2, p3 = it[1:5]
				pts = [pymupdf.Point(*(((1 - s) ** 3) * np.array(p0) + 3 * ((1 - s) ** 2) * s * np.array(p1) + 3 * (1 - s) * s * s * np.array(p2) + (s ** 3) * np.array(p3))) for s in np.linspace(0, 1, 9)]
			elif it[0] == 're':
				r = it[1]
				pts = [r.tl, r.tr, r.br, r.bl, r.tl]
			else:
				continue
			q = [((p.x - nx) / k, (gy - p.y) / k) for p in pts]
			if run and math.dist(run[-1], q[0]) > 0.02:
				flush()
			run.extend(q if not run else q[1:])
		flush()
	return out

def shapes(runs, tol=0.05):
	"""Runs joined where their ends meet into whole shapes: [(b0, b1, z0, z1, closed, runs)]."""
	parent = list(range(len(runs)))
	def find(i):
		while parent[i] != i:
			parent[i] = parent[parent[i]]
			i = parent[i]
		return i
	ends = [(i, p) for i, r in enumerate(runs) for p in (r[0], r[-1])]
	ends.sort(key=lambda e: e[1])
	for a in range(len(ends)):
		for b in range(a + 1, len(ends)):
			if ends[b][1][0] - ends[a][1][0] > tol:
				break
			if math.dist(ends[a][1], ends[b][1]) <= tol:
				parent[find(ends[a][0])] = find(ends[b][0])
	groups = {}
	for i, r in enumerate(runs):
		groups.setdefault(find(i), []).append(r)
	out = []
	for g in groups.values():
		bs = [p[0] for r in g for p in r]
		zs = [p[1] for r in g for p in r]
		# Closed when every end meets another end.
		e = [p for r in g for p in (r[0], r[-1])]
		closed = all(sum(math.dist(p, q) <= tol for q in e) >= 2 for p in e)
		out.append((min(bs), max(bs), min(zs), max(zs), closed, g))
	return out

def detail(type_):
	L = lengths()[type_]
	body = body_of(type_)
	runs = [r for r in segments(type_) if all(-0.2 < b < L + 0.2 for b, _ in r)]
	windows, doors = [], []
	for b0, b1, z0, z1, closed, g in shapes(runs):
		w, h = b1 - b0, z1 - z0
		mid = (b0 + b1) / 2
		top, belly = body(mid)
		if not closed or z0 < belly + 0.3 or z1 > top - 0.05:
			continue
		if 0.12 <= w <= 0.5 and 0.2 <= h <= 0.6:
			windows.append((mid, (z0 + z1) / 2, w, h))
		elif 0.4 <= w <= 1.4 and 0.8 <= h <= 2.4:
			doors.append((b0, b1, z0, z1))
	windows.sort()
	doors.sort()
	return windows, doors

def body_of(type_):
	"""The traced fuselage's top and belly at a station, from airframes.js."""
	src = open(os.path.join(audit.ROOT, 'public', 'shared', 'airframes.js')).read()
	m = re.search(r"^\t" + type_ + r": \{.*?body: (\[\[.*?\]\])", src, re.S | re.M)
	rows = json.loads(m.group(1))
	def at(b):
		for p, q in zip(rows, rows[1:]):
			if b <= q[0]:
				s = min(max((b - p[0]) / (q[0] - p[0]), 0), 1)
				return p[1] + (q[1] - p[1]) * s, p[2] + (q[2] - p[2]) * s
		return rows[-1][1], rows[-1][2]
	return at

def picture(type_, out, b0=-0.5, b1=9.0, px=160):
	"""The side view between b0 and b1 metres back from the nose, `px` pixels a metre, under a grid every 0.5 m
	(a heavier line every metre, numbered)."""
	doc, page, v, nx, gy, k = frame(type_)
	L = lengths()[type_]
	z1 = 8.5 if L < 50 else 11.5
	if v['how'] == 'image':
		xref = page.get_images(full=True)[v['image']][0]
		pix = pymupdf.Pixmap(doc, xref)
		if pix.n - pix.alpha != 1:
			pix = pymupdf.Pixmap(pymupdf.csRGB, pix)
		im = Image.frombytes('RGB' if pix.n >= 3 else 'L', (pix.w, pix.h), pix.samples).convert('RGB')
		box = (nx + b0 * k, gy - z1 * k, nx + b1 * k, gy + 0.3 * k)
		im = im.crop(tuple(round(c) for c in box)).resize((round((b1 - b0) * px), round((z1 + 0.3) * px)), Image.LANCZOS)
	else:
		clip = pymupdf.Rect(nx + b0 * k, gy - z1 * k, nx + b1 * k, gy + 0.3 * k)
		pm = page.get_pixmap(matrix=pymupdf.Matrix(px / k, px / k), clip=clip)
		im = Image.frombytes('RGB', (pm.w, pm.h), pm.samples)
	g = ImageDraw.Draw(im, 'RGBA')
	X = lambda b: (b - b0) * px
	Y = lambda z: (z1 - z) * px
	b = math.ceil(b0 * 2) / 2
	while b <= b1:
		whole = abs(b - round(b)) < 1e-6
		g.line([X(b), 0, X(b), im.height], fill=(220, 0, 0, 150 if whole else 60), width=1)
		if whole:
			g.text((X(b) + 2, 2), f'{b:g}', fill=(200, 0, 0, 255))
		b += 0.5
	z = 0.0
	while z <= z1:
		whole = abs(z - round(z)) < 1e-6
		g.line([0, Y(z), im.width, Y(z)], fill=(0, 90, 220, 150 if whole else 60), width=1)
		if whole:
			g.text((2, Y(z) + 2), f'{z:g}', fill=(0, 70, 200, 255))
		z += 0.5
	im.save(out)

def rows_of(windows, doors):
	"""The cabin windows as rows [z, width, height, [b, ...]]: one row a deck. Marks doubled by other lines crossing
	them are dropped; a long gap (where the wing, seen from the side, stands in front of the windows) is filled at
	the row's own pitch, leaving out the places a door takes."""
	rows = []
	for w in sorted(windows, key=lambda w: w[1]):
		if rows and abs(rows[-1][-1][1] - w[1]) < 0.2:
			rows[-1].append(w)
		else:
			rows.append([w])
	out = []
	for row in rows:
		if len(row) < 6:
			continue
		row.sort()
		bs = [w[0] for w in row]
		steps = [b - a for a, b in zip(bs, bs[1:]) if 0.4 <= b - a <= 0.75]
		if not steps:
			continue
		pitch = float(np.median(steps))
		kept = [bs[0]]
		for b in bs[1:]:
			if b - kept[-1] >= 0.8 * pitch:
				kept.append(b)
		z = float(np.median([w[1] for w in row]))
		near_door = lambda b: any(d[0] - 0.5 < b < d[1] + 0.5 and d[2] < z < d[3] for d in doors)
		full = [kept[0]]
		for b in kept[1:]:
			gap = b - full[-1]
			if gap >= 4.5 * pitch:
				n = round(gap / pitch)
				a = full[-1]
				full.extend(q for q in (a + gap * i / n for i in range(1, n)) if not near_door(q))
			full.append(b)
		out.append([round(z, 2), round(float(np.median([w[2] for w in row])), 2), round(float(np.median([w[3] for w in row])), 2), [round(float(b), 2) for b in full]])
	return out

def block(type_):
	"""The type's `detail` line for airframes.js."""
	windows, doors = detail(type_)
	doors = [[round(float(v), 2) for v in d] for d in doors]
	rows = rows_of(windows, doors)
	# Not a door: a shape wholly above the highest row of windows (lines of the wing or fin crossing the fuselage).
	if rows:
		doors = [d for d in doors if d[2] < max(r[0] for r in rows)]
	t = audit.TYPES[type_]
	return ('// The doors and cabin windows the drawing shows on the left side (tools/models/details.py): ' + audit.DOCS[t['doc']][1].split(',')[0] + ', ' + t['figure'] + '.',
		'detail: {doors: ' + json.dumps(doors) + (', rows: ' + json.dumps(rows) if rows else '') + '},')

def write(type_):
	path = os.path.join(audit.ROOT, 'public', 'shared', 'airframes.js')
	src = open(path).read()
	m = re.search(r"^\t" + type_ + r": \{\n", src, re.M)
	end = src.index('\n\t},\n', m.end())
	body = src[m.end():end]
	body = re.sub(r"\t\t// The doors and cabin windows the drawing shows[^\n]*\n\t\tdetail: [^\n]*\n", '', body)
	note, line = block(type_)
	at = body.index('\t\t// Traced from the drawing') if '\t\t// Traced from the drawing' in body else body.index('\t\toutline: {')
	body = body[:at] + '\t\t' + note + '\n\t\t' + line + '\n' + body[at:]
	open(path, 'w').write(src[:m.end()] + body + src[end:])

def main():
	type_ = sys.argv[1]
	what = sys.argv[2] if len(sys.argv) > 2 else 'detail'
	if what == 'picture':
		a = [float(x) for x in sys.argv[4:6]]
		picture(type_, sys.argv[3], *(a if len(a) == 2 else ()))
	elif what == 'nose':
		reach = float(sys.argv[3]) if len(sys.argv) > 3 else 9
		for r in segments(type_):
			if all(-0.1 < b < reach and 0.5 < z < 12 for b, z in r):
				simple = [r[0]]
				for p in r[1:]:
					if abs(p[0] - simple[-1][0]) + abs(p[1] - simple[-1][1]) > 0.06:
						simple.append(p)
				if len(simple) > 1:
					print(' '.join(f'{b:.2f},{z:.2f}' for b, z in simple))
	elif what == 'write':
		write(type_)
		print(type_, 'written')
	else:
		print('\n'.join(block(type_)))

if __name__ == '__main__':
	main()
