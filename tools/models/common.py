"""
What every model script in this folder shares: parts at metric scale, the delivery gate, the GLB and the review sheet
(docs/MODELS.md §4). Run a model script headless:

  /Applications/Blender.app/Contents/MacOS/Blender --background --factory-startup --python-exit-code 1 \
    --python tools/models/tug.py

Frame: x forward, y to the left, z up, in metres, the origin on the ground under the model's reference point. The glTF
export turns this to y up (x, z, -y), which is the frame the page's models are built in, so nothing else turns it.
A part is one mesh object in one colour; the colour is written as a vertex colour (no materials, no textures).
"""
import math
import os
import sys

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.append(os.path.join(ROOT, '.claude/skills/scenario-blender-expert/scripts'))
sys.path.append(os.path.join(ROOT, '.claude/skills/scenario-blender-export/scripts'))
import bx_audit  # noqa: E402
import bx_export  # noqa: E402

# The page's colours (public/aircraft3d.js, public/models.js).
INK = '#2a303a'
TYRE = '#24282d'
DARK = '#3b4048'
YELLOW = '#f0c020'
YELLOW_DEEP = '#e0b018'
WHITE = '#f2f2ef'
GREY = '#c9ced4'
RED = '#c23b2e'
AMBER = '#ffb020'
APRON = '#9aa0a6'


def rgb(colour):
	"""'#rrggbb' as three shares of one (sRGB)."""
	return [int(colour[i:i + 2], 16) / 255 for i in (1, 3, 5)]


def start():
	"""An empty scene."""
	bpy.ops.wm.read_factory_settings(use_empty=True)


def _part(name, bm, colour, bevel):
	bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
	me = bpy.data.meshes.new(name)
	bm.to_mesh(me)
	bm.free()
	paint = me.color_attributes.new('Color', 'BYTE_COLOR', 'CORNER')
	paint.data.foreach_set('color_srgb', (rgb(colour) + [1.0]) * len(me.loops))
	ob = bpy.data.objects.new(name, me)
	bpy.context.scene.collection.objects.link(ob)
	if bevel:
		# The hard-surface skill's stack, cut down to what shows at 8 px/m: one chamfer on every sharp edge, its
		# normals hardened, weighted normals last. `bevel` is the chamfer's width in metres.
		for p in me.polygons:
			p.use_smooth = True
		b = ob.modifiers.new('Bevel', 'BEVEL')
		b.width, b.segments, b.limit_method, b.angle_limit, b.harden_normals = bevel, 1, 'ANGLE', math.radians(30), True
		w = ob.modifiers.new('WeightedNormal', 'WEIGHTED_NORMAL')
		w.keep_sharp = True
	return ob


def box(name, lo, hi, colour, bevel=0.0):
	"""A box from corner `lo` to corner `hi`."""
	lo, hi = Vector(lo), Vector(hi)
	bm = bmesh.new()
	bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation((lo + hi) / 2) @ Matrix.Diagonal(hi - lo).to_4x4())
	return _part(name, bm, colour, bevel)


def beam(name, a, b, w, h, colour, bevel=0.0):
	"""A box with its long axis from `a` to `b`, `w` wide (level) and `h` deep."""
	a, b = Vector(a), Vector(b)
	x = (b - a).normalized()
	y = Vector((0, 1, 0)) if abs(x.z) > 0.999 else Vector((0, 0, 1)).cross(x).normalized()  # a post stands straight up
	turn = Matrix((x, y, x.cross(y))).transposed().to_4x4()
	bm = bmesh.new()
	bmesh.ops.create_cube(bm, size=1.0, matrix=Matrix.Translation((a + b) / 2) @ turn @ Matrix.Diagonal(((b - a).length, w, h)).to_4x4())
	return _part(name, bm, colour, bevel)


def prism(name, outline, y0, y1, colour, bevel=0.0):
	"""`outline` ([[x, z], …], in order round the shape) seen from the side, carried across from y0 to y1."""
	bm = bmesh.new()
	near = [bm.verts.new((x, y0, z)) for x, z in outline]
	far = [bm.verts.new((x, y1, z)) for x, z in outline]
	bm.faces.new(near)
	bm.faces.new(far[::-1])
	n = len(outline)
	for i in range(n):
		bm.faces.new((near[i], far[i], far[(i + 1) % n], near[(i + 1) % n]))
	return _part(name, bm, colour, bevel)


def wheel(name, x, y, r, w, sides=10):
	"""A wheel standing on the ground at (x, y): a low prism of `sides`, `r` in radius and `w` wide. It does not turn."""
	bm = bmesh.new()
	bmesh.ops.create_cone(bm, cap_ends=True, segments=sides, radius1=r, radius2=r, depth=w, matrix=Matrix.Translation((x, y, r)) @ Matrix.Rotation(math.pi / 2, 4, 'X'))
	return _part(name, bm, TYRE, 0)


def beacon(x, y, z):
	"""Where the amber beacon shines at night: a point, not a shape."""
	ob = bpy.data.objects.new('beacon', None)
	ob.location = (x, y, z)
	bpy.context.scene.collection.objects.link(ob)
	return ob


def triangles(parts):
	dg = bpy.context.evaluated_depsgraph_get()
	return sum(len(p.vertices) - 2 for ob in parts for p in ob.evaluated_get(dg).data.polygons)


def finish(name, parts, lamp, budget):
	"""The gate, the GLB in assets/models and the sheet in out/models. Stops (exit code 1) if the gate or budget fails."""
	bpy.context.view_layer.update()
	gate = bx_audit.deliverable(parts, profile='game')
	for line in gate['warnings']:
		# No textures here, wheels' ends are many-sided on purpose, and a part's hidden face against its neighbour is harmless.
		if not any(k in line for k in ('UV map', 'material', 'n-gons', 'back-to-back')):
			print('warning:', line)
	if not gate['pass']:
		raise SystemExit('gate failed:\n  ' + '\n  '.join(gate['errors']))
	tris = triangles(parts)
	if tris > budget:
		raise SystemExit(f'{name}: {tris} triangles, over the budget of {budget}')
	path = os.path.join(ROOT, 'assets/models', f'{name}.glb')
	os.makedirs(os.path.dirname(path), exist_ok=True)
	bx_export.export(path, 'gltf', objects=parts + [lamp], export_vertex_color='ACTIVE', export_active_vertex_color_when_no_material=True, export_materials='NONE')
	out = sheet(name, parts)
	print(f'RESULT {name}: {tris} triangles, {len(parts)} parts, gate pass, {os.path.relpath(path, ROOT)}, {os.path.relpath(out, ROOT)}')


def sheet(name, parts):
	"""
	The review sheet: the page's view (orthographic, 45° down), seen from two sides.
	Each large picture is 64 px/m; under it are the same view at 8 and at 4 px/m, as the page
	shows it at its closest and on the apron, each also enlarged three times. Workbench's outline stands in for the page's ink.
	"""
	sc = bpy.context.scene
	sc.render.engine = 'BLENDER_WORKBENCH'
	sh = sc.display.shading
	sh.light, sh.color_type, sh.show_object_outline, sh.show_shadows = 'STUDIO', 'VERTEX', True, False
	sh.object_outline_color = rgb(INK)
	sc.view_settings.view_transform = 'Standard'
	sc.world = bpy.data.worlds.new('apron')
	sc.world.color = [c ** 2.2 for c in rgb(APRON)]
	sc.render.image_settings.file_format = 'PNG'
	cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
	cam.data.type = 'ORTHO'
	cam.data.clip_end = 500
	sc.collection.objects.link(cam)
	sc.camera = cam
	ground = box('ground', (-40, -40, -0.02), (40, 40, -0.001), APRON)
	corners = [ob.matrix_world @ Vector(c) for ob in parts for c in ob.bound_box]
	centre = sum(corners, Vector()) / len(corners)
	out = os.path.join(ROOT, 'out/models')
	os.makedirs(out, exist_ok=True)
	W, H = 800, 560
	STRIP = 232  # the small pictures go in a strip under the large ones (row 0 is the page's bottom)
	page = np.ones((H + STRIP, W * 2, 4), dtype=np.float32) * np.array(rgb(APRON) + [1.0], dtype=np.float32)
	for k, yaw in enumerate((-115, 40)):  # degrees round from the model's nose to where the eye stands
		away = Vector((math.cos(math.radians(yaw)), math.sin(math.radians(yaw)), 1)).normalized()  # 45° above the ground
		cam.location = centre + away * 100
		cam.rotation_euler = away.to_track_quat('Z', 'Y').to_euler()
		# (px/m, width, height, where on the page, how many times enlarged): the small ones at true size and, beside
		# each, enlarged without smoothing so that its pixels can be counted.
		for px_m, w, h, at, zoom in ((64, W, H, (0, STRIP), 1), (8, 104, 72, (8, 8), 1), (8, 104, 72, (120, 8), 3), (4, 52, 36, (8, 88), 1), (4, 52, 36, (440, 8), 3)):
			sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = w, h, 100
			cam.data.ortho_scale = w / px_m
			sc.render.filepath = os.path.join(out, f'_{name}_view.png')
			bpy.ops.render.render(write_still=True)
			img = bpy.data.images.load(sc.render.filepath)
			px = np.empty(w * h * 4, dtype=np.float32)
			img.pixels.foreach_get(px)
			bpy.data.images.remove(img)
			px = px.reshape(h, w, 4).repeat(zoom, axis=0).repeat(zoom, axis=1)
			page[at[1]:at[1] + h * zoom, k * W + at[0]:k * W + at[0] + w * zoom] = px
	os.remove(os.path.join(out, f'_{name}_view.png'))
	bpy.data.objects.remove(ground)
	path = os.path.join(out, f'{name}.png')
	img = bpy.data.images.new('sheet', W * 2, H + STRIP)
	img.pixels.foreach_set(page.ravel())
	img.filepath_raw, img.file_format = path, 'PNG'
	img.save()
	return path
