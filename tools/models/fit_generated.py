"""
A generated body shell (tools/models/gen_hunyuan.py, or TRELLIS.2) made fit to be compared with the scripted model it
was made from:
  1. turned so that its length lies along x and its nose forward (of the two ways round, the one nearer the scripted
     model's surface);
  2. scaled to the scripted model's box, which is the real vehicle's published measures;
  3. cut to `budget` triangles (Blender's collapse decimation);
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

# Its length along x, then into the scripted box; of the two ways round, the one nearer the scripted surface.
lo, hi = box_of([shell])
if hi.y - lo.y > hi.x - lo.x:
	me.transform(Matrix.Rotation(math.pi / 2, 4, 'Z'))


def fit():
	lo, hi = box_of([shell])
	s = Vector(((rhi.x - rlo.x) / (hi.x - lo.x), (rhi.y - rlo.y) / (hi.y - lo.y), (rhi.z - rlo.z) / (hi.z - lo.z)))
	me.transform(Matrix.Translation((rlo + rhi) / 2) @ Matrix.Diagonal(s).to_4x4() @ Matrix.Translation(-(lo + hi) / 2))
	return s


def misfit():
	step = max(1, len(me.vertices) // 4000)
	return sum((tree.find_nearest(me.vertices[i].co)[0] - me.vertices[i].co).length for i in range(0, len(me.vertices), step))


scale = fit()
first = misfit()
me.transform(Matrix.Rotation(math.pi, 4, 'Z'))
fit()
if misfit() > first:
	me.transform(Matrix.Rotation(math.pi, 4, 'Z'))
	fit()
raw = len(me.polygons)

# Down to the budget.
dec = shell.modifiers.new('Decimate', 'DECIMATE')
dec.ratio = min(1.0, budget / max(1, sum(len(p.vertices) - 2 for p in me.polygons)))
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
