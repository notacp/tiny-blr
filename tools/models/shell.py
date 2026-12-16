"""
Smooth body shells for road vehicles (16 Dec 2026), for car_dzire.py and bus_switch_eiv12.py: chosen over cross-
sections through hand-set stations, and over generated shells (Hunyuan3D 2.1), by the owner on seeing the three side
by side (Claude outputs/vehicles-approach-fable.png).

The way:
  1. The body's lines (roof, bonnet, shoulder, underside, the width in plan) are smooth curves through a few knots
     (`curve`), not a table of stations. The knots at the ends are the maker's published measures; those between are
     estimates of the type's proportions, said in each script.
  2. The surface is laid straight at the triangle budget as rings of points joined by quads (`skin`), smooth-shaded,
     with sharp edges only where it turns by more than `sharp` degrees. Nothing is subdivided and cut down again:
     cutting a dense mesh to 1,000 triangles is what made the generated shells jagged.
  3. Glass is not a part laid over the body: it is faces of the shell in the glass's colour, so its edges follow the
     rings exactly (a raked windscreen, pillars that lean) and nothing gaps or flickers.
  4. Lamps and grilles are pieces of the same surface lifted off it (`patch`), so they wrap round a rounded corner;
     each is its own object, named for the page.

Frame and units as common.py: x forward, y left, z up, metres. No generation model is used.
"""
import math
import os
import sys

import bmesh
import bpy
import numpy as np

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import rgb  # noqa: E402


def curve(knots):
	"""
	A smooth line through `knots` [(x, value), …] that never overshoots them (a monotone cubic), as a function of x.
	Outside the knots it holds the end values.
	"""
	xs = np.array([k[0] for k in knots], dtype=float)
	ys = np.array([k[1] for k in knots], dtype=float)
	h = np.diff(xs)
	d = np.diff(ys) / h
	m = np.zeros(len(xs))
	m[0], m[-1] = d[0], d[-1]
	for i in range(1, len(xs) - 1):
		if d[i - 1] * d[i] > 0:
			w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
			m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])

	def at(x):
		x = min(max(x, xs[0]), xs[-1])
		i = min(max(int(np.searchsorted(xs, x)) - 1, 0), len(xs) - 2)
		t = (x - xs[i]) / h[i]
		return float((2 * t ** 3 - 3 * t ** 2 + 1) * ys[i] + (t ** 3 - 2 * t ** 2 + t) * h[i] * m[i] + (-2 * t ** 3 + 3 * t ** 2) * ys[i + 1] + (t ** 3 - t ** 2) * h[i] * m[i + 1])

	return at


def _painted(name, bm, colours, sharp):
	"""The mesh object from `bm`, whose faces carry an index into `colours` in the layer 'c'; smooth-shaded."""
	bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
	bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
	layer = bm.faces.layers.int['c']
	index = [f[layer] for f in bm.faces]
	me = bpy.data.meshes.new(name)
	bm.to_mesh(me)
	bm.free()
	paint = me.color_attributes.new('Color', 'BYTE_COLOR', 'CORNER')
	for p, k in zip(me.polygons, index):
		for li in p.loop_indices:
			paint.data[li].color_srgb = rgb(colours[k]) + [1.0]
		p.use_smooth = True
	me.set_sharp_from_angle(angle=math.radians(sharp))
	ob = bpy.data.objects.new(name, me)
	bpy.context.scene.collection.objects.link(ob)
	# Large faces lead the shading and narrow ones carry the turn, as on common.py's bevelled parts.
	w = ob.modifiers.new('WeightedNormal', 'WEIGHTED_NORMAL')
	w.keep_sharp = True
	return ob


def skin(name, rings, paint, sharp=40.0):
	"""
	A closed shell through `rings`: each a list of (x, y, z) round the body, all of the same number, in the same
	order. Neighbouring rings are joined by quads. `paint(i, j)` gives the colour ('#rrggbb') of the quad between
	rings i and i + 1 and points j and j + 1; an end ring is closed by one flat face, `paint(i, None)`, unless its
	points have been folded onto a line (see `folded`), which closes it by itself.
	"""
	bm = bmesh.new()
	layer = bm.faces.layers.int.new('c')
	colours = []

	def tag(face, colour):
		if colour not in colours:
			colours.append(colour)
		face[layer] = colours.index(colour)

	vs = [[bm.verts.new(p) for p in ring] for ring in rings]
	n = len(rings[0])
	for i, (a, b) in enumerate(zip(vs, vs[1:])):
		for j in range(n):
			k = (j + 1) % n
			# A quad with two corners at one place (at a fold, or where two points of a ring meet) is a triangle.
			corners, seen = [], []
			for v in (a[j], a[k], b[k], b[j]):
				if not any((v.co - s).length < 1e-5 for s in seen):
					corners.append(v)
					seen.append(v.co)
			if len(corners) >= 3:
				tag(bm.faces.new(corners), paint(i, j))
	for i, ring in ((0, vs[0]), (len(vs) - 1, vs[-1])):
		if max(abs(v.co.y) for v in ring) > 1e-5 and len({tuple(round(c, 5) for c in v.co) for v in ring}) > 2:
			tag(bm.faces.new(ring), paint(i, None))
	return _painted(name, bm, colours, sharp)


def folded(ring, push=0.0):
	"""`ring` with every point moved onto the middle plane (y = 0) and `push` m along x: the ring that closes an end."""
	return [(x + push, 0.0, z) for x, y, z in ring]


def mirrored(half):
	"""A whole ring from its left half [(x, y, z), …] (y ≥ 0): the half, then its mirror image back to the start."""
	return list(half) + [(x, -y, z) for x, y, z in reversed(half) if y > 1e-6]


def band(j, n):
	"""
	Which band of a ring of `n` points (from `mirrored`) the quad from point j is in, counted from the underside and
	the same on both sides; -1 across the underside, -2 across the top.
	"""
	m = n // 2
	return -2 if j == m - 1 else -1 if j == n - 1 else min(j, n - 2 - j)


def patch(name, grid, colour, middle, lift=0.012, sink=0.03, sharp=40.0):
	"""
	A piece of a shell lifted off it: `grid` is rows of the shell's own points [[(x, y, z), …], …]; the piece stands
	`lift` m proud of them and goes `sink` m in, away from `middle` (a point inside the body). A lamp, a grille.
	"""
	P = np.array(grid, dtype=float)
	du = np.gradient(P, axis=0) if P.shape[0] > 1 else None
	dv = np.gradient(P, axis=1)
	normal = np.cross(du, dv)
	normal /= np.maximum(np.linalg.norm(normal, axis=2, keepdims=True), 1e-9)
	if np.sum(normal * (P - np.array(middle))) < 0:
		normal = -normal
	bm = bmesh.new()
	layer = bm.faces.layers.int.new('c')
	outer = [[bm.verts.new(p) for p in row] for row in P + normal * lift]
	inner = [[bm.verts.new(p) for p in row] for row in P - normal * sink]
	rows, cols = P.shape[:2]
	for sheet_ in (outer, inner):
		for i in range(rows - 1):
			for j in range(cols - 1):
				bm.faces.new((sheet_[i][j], sheet_[i][j + 1], sheet_[i + 1][j + 1], sheet_[i + 1][j]))
	rim = [(i, 0) for i in range(rows)] + [(rows - 1, j) for j in range(1, cols)] + [(i, cols - 1) for i in range(rows - 2, -1, -1)] + [(0, j) for j in range(cols - 2, 0, -1)]
	for (i, j), (k, l) in zip(rim, rim[1:] + rim[:1]):
		bm.faces.new((outer[i][j], outer[k][l], inner[k][l], inner[i][j]))
	return _painted(name, bm, [colour], sharp)
