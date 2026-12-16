"""
A generated body shell (tools/models/gen_hunyuan.py, or TRELLIS.2) made fit to be compared with the scripted model it
was made from:
  1. turned so that its length lies along x and its nose forward (of the two ways round, the one nearer the scripted
     model's surface);
  2. scaled to the scripted model's box, which is the real vehicle's published measures;
  3. made one closed surface (voxel remesh) and cut to `budget` triangles (Blender's collapse decimation);
  4. coloured from the scripted model: each vertex takes the colour of the nearest point of the scripted surface
     (glass, lamps, tyres, plates where the scripted model has them), since the shell comes without colour;
  5. checked with the delivery gate, and the review sheet drawn (out/models/<name>.png).
The GLB goes to out/models/gen/, never to assets/: a generated model is kept only once the owner has said so.

  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 \
    --python tools/models/fit_generated.py -- out/models/gen/raw/car_dzire_hunyuan.glb assets/models/car_dzire.glb car_dzire_hunyuan 1000
"""
import math
import os
import sys

import bmesh
import bpy
from mathutils import Matrix, Vector
from mathutils.bvhtree import BVHTree

sys.path.append(os.path.dirname(os.path.abspath(__file__)))
from common import ROOT, bx_audit, bx_export, sheet, start, triangles  # noqa: E402

gen_path, ref_path, name, budget = sys.argv[sys.argv.index('--') + 1:][:4]
budget = int(budget)
start()


def imported(path):
	before = set(bpy.data.objects)
	bpy.ops.import_scene.gltf(filepath=path)
	obs = [ob for ob in bpy.data.objects if ob not in before and ob.type == 'MESH']
	for ob in obs:
		ob.data.transform(ob.matrix_world)
		ob.matrix_world = Matrix()
	return obs


def box_of(obs):
	pts = [v.co for ob in obs for v in ob.data.vertices]
	return Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))), Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))


# The scripted model: its surface as one tree, and each triangle's colour.
ref = imported(ref_path)
verts, tris, colours = [], [], []
for ob in ref:
	me = ob.data
	me.calc_loop_triangles()
	col = me.color_attributes.active_color
	base = len(verts)
	verts += [v.co.copy() for v in me.vertices]
	for t in me.loop_triangles:
		tris.append([base + i for i in t.vertices])
		colours.append(tuple(col.data[t.loops[0]].color_srgb))
tree = BVHTree.FromPolygons(verts, tris)
rlo, rhi = box_of(ref)
for ob in ref:
	bpy.data.objects.remove(ob)

# The generated shell, as one mesh.
gen = imported(gen_path)
bpy.ops.object.select_all(action='DESELECT')
for ob in gen:
	ob.select_set(True)
bpy.context.view_layer.objects.active = gen[0]
if len(gen) > 1:
	bpy.ops.object.join()
shell = bpy.context.view_layer.objects.active
shell.name = name
me = shell.data
for attr in list(me.color_attributes):
	me.color_attributes.remove(attr)

# Turned whichever of the 24 square ways (generators differ on which way is up: Hunyuan's GLB is y-up, TRELLIS.2's
# z-up) brings it, fitted into the scripted box, nearest the scripted surface: judged on a few thousand of its points.
import numpy as np  # noqa: E402

pts = np.array([me.vertices[i].co[:] for i in range(0, len(me.vertices), max(1, len(me.vertices) // 3000))])
turns = []
for rx in range(4):
	for ry in range(4):
		for rz in range(4):
			r = (Matrix.Rotation(rz * math.pi / 2, 3, 'Z') @ Matrix.Rotation(ry * math.pi / 2, 3, 'Y') @ Matrix.Rotation(rx * math.pi / 2, 3, 'X'))
			key = tuple(round(v) for row in r for v in row)
			if key not in [k for k, _ in turns]:
				turns.append((key, r))
rlo_, rhi_ = np.array(rlo[:]), np.array(rhi[:])


def misfit_of(r):
	q = pts @ np.array(r).T
	lo_, hi_ = q.min(0), q.max(0)
	q = (rlo_ + rhi_) / 2 + (q - (lo_ + hi_) / 2) * (rhi_ - rlo_) / np.maximum(hi_ - lo_, 1e-6)
	return sum((tree.find_nearest(Vector(p))[0] - Vector(p)).length for p in q)


best = min(turns, key=lambda t: misfit_of(t[1]))[1]
me.transform(best.to_4x4())


def fit():
	lo, hi = box_of([shell])
	s = Vector(((rhi.x - rlo.x) / (hi.x - lo.x), (rhi.y - rlo.y) / (hi.y - lo.y), (rhi.z - rlo.z) / (hi.z - lo.z)))
	me.transform(Matrix.Translation((rlo + rhi) / 2) @ Matrix.Diagonal(s).to_4x4() @ Matrix.Translation(-(lo + hi) / 2))
	return s


scale = fit()
# One surface, its faces all wound the same way (TRELLIS.2's come mixed), before it is cut down.
bm = bmesh.new()
bm.from_mesh(me)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=0.002)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bm.to_mesh(me)
bm.free()
raw = len(me.polygons)

# One closed surface, by voxel remeshing at a 150th of its length: TRELLIS.2's comes in many pieces with holes, which
# the cutting down below cannot join; every generated shell is treated alike.
rem = shell.modifiers.new('Remesh', 'REMESH')
rem.mode, rem.voxel_size = 'VOXEL', (rhi.x - rlo.x) / 150
bpy.ops.object.modifier_apply(modifier=rem.name)
# Down to the budget, in passes: one pass can stop short of its ratio.
for _ in range(8):
	now = sum(len(p.vertices) - 2 for p in me.polygons)
	if now <= budget:
		break
	dec = shell.modifiers.new('Decimate', 'DECIMATE')
	dec.ratio = max(0.05, budget / now)
	bpy.ops.object.modifier_apply(modifier=dec.name)

# Each face's colour from the scripted surface nearest its middle (a face, not a vertex, keeps colours' edges sharp).
paint = me.color_attributes.new('Color', 'BYTE_COLOR', 'CORNER')
for p in me.polygons:
	near = tree.find_nearest(p.center)
	c = colours[near[2]] if near[2] is not None else (1, 1, 1, 1)
	for li in p.loop_indices:
		paint.data[li].color_srgb = c
me.color_attributes.active_color = paint

bpy.context.view_layer.update()
gate = bx_audit.deliverable([shell], profile='game')
tris = triangles([shell])
path = os.path.join(ROOT, 'out/models/gen', f'{name}.glb')
if os.path.abspath(path) == os.path.abspath(gen_path):
	raise SystemExit(f'{path} is the generated input: the raw output belongs in out/models/gen/raw/')
bx_export.export(path, 'gltf', objects=[shell], export_vertex_color='ACTIVE', export_active_vertex_color_when_no_material=True, export_materials='NONE')
out = sheet(name, [shell])
print(f'FIT {name}: {raw} faces made, {tris} triangles kept, scaled by {tuple(round(v, 3) for v in scale)}, gate {"pass" if gate["pass"] else "FAIL: " + "; ".join(gate["errors"])}, {os.path.relpath(path, ROOT)}, {os.path.relpath(out, ROOT)}')
