// Draws the aircraft, tugs and jet bridges as 3D models, in a WebGL layer over the map and in the map's own view.
//
// The map is seen from 45° above in parallel projection (view.js): a point's height and its distance up the view
// both move it up the screen by the same amount. An orthographic camera tilted 45° down makes exactly that picture,
// so the models line up with the painted map to the pixel, and the depth buffer can hide them behind the buildings.
//
// Each model is drawn in three passes, as a toy on a table would look: a soft shadow on the ground away from the sun,
// a dark outline (the model drawn again inside out and a little swollen), and the model itself, lit in three flat
// tones.
//
// Every aircraft of one kind (type and livery) is drawn together, in one call per pass. A kind's parts (fuselage,
// wings and engines, gear, propellers, tug, the vans round it on its stand) are one geometry, each vertex marked with
// its part. Each aircraft's matrices for its parts are rows of a float texture, read in the shader, so a part moves,
// folds up or vanishes (a zero matrix) at no extra cost.
//
// Shadows are drawn first, into a picture of their own: every caster flattened onto the ground along the sun's rays,
// each aircraft as dark as its own height allows, overlaps keeping the darker rather than adding up. That picture is
// blurred a little and laid on the ground before anything else, so that the buildings drawn after it still cover it.
import * as THREE from './vendor/three.min.js'
import { assemble, bridgeUnit, buildWalkways, splitBridge, BRIDGE, BRIDGE_HEAD, bridgeHeads, buildAircraft, buildTug, beaconOf, buildBridges, buildBuildings, buildMasts, buildService, SERVICE, vehicleShape, houseShape, treeKindShape, TREE_KINDS, personShape, lampPostShape, propeller, shapeOf, treeShape, TREE_CROWN } from './aircraft3d.js'
import { propsFor } from './props.js'
import { yardLamps } from './shared/layout.js'
import { boundaries } from './boundaries.js'
import { stationGround, shelterBoxes, PAVED_COVER } from './station.js'
import { AIRFRAMES } from './shared/airframes.js'
import { fireStand, FIRE_TENDERS } from './shared/landmarks.js'
import { trafficFor, vehicleAt, outShare, giveWay, motionAt } from './traffic.js'
import { carsFor } from './parking.js'
import { lightsFor, LIGHT } from './lights.js'
import { overlap } from './shared/footprint.js'
import { serviceWays, turnAtLane } from './service.js'
import { pace, reached, along, facing } from './pace.js'

const TILT = Math.SQRT1_2
const D = Math.PI / 180
/** The outline's width in CSS pixels, at most. Two thirds of the 1.0 it was (docs/MODELS.md §6.1; `?outline=1.5` shows the old line). */
const OUTLINE_PX = 0.67
/** The thinnest outline, in CSS pixels, and the model length on screen (CSS px) from which it is drawn full width. */
const OUTLINE_MIN_PX = 0.4
const OUTLINE_FULL_AT_PX = 120
const INK = '#2a303a'
// The scene grade (docs/BLEND.md §3.1 to §3.3): what makes every live model's colour, line and shadow the painted
// scene's. All in the screen's own values (sRGB, 0 to 1). `grade` (0 none, 1 full) sets how much of it is applied.
/** The owner's choice of strength, 4 Dec 2026: half by day, so that aircraft keep their paint; full by night. */
const GRADE_DAY = 0.5
const GRADE_NIGHT = 1
/** How much of the scene's ink an outline takes, whatever the grade: at half, aircraft hold their shape. */
const OUTLINE_LOOK = 0.5
/** Paint keeps this share of its distance from its own grey: the loudest (tug yellow, 0.9 saturated) comes to 0.55. */
const GRADE_SATURATION = 0.58
/** The day's light on the scene: the apron's own rgb(214 211 201), brought up to a white. */
const GRADE_PAPER = [1, 211 / 214, 201 / 214]
/** Nothing is darker than this (the ground's darkest hundredth is 0.34; tyres come to a little under it). */
const GRADE_FLOOR = 0.26
/** Brightness is bent over from the knee towards the ceiling: lit white lands just above the apron (0.83). */
const GRADE_KNEE = 0.72
const GRADE_CEILING = 0.9
/** The three tones of the fill, of 255: as they were, and nearer each other as the paintings shade. */
const TONES = [[168, 212, 255], [205, 232, 255]]
/** The ground's ink, rgb(42 48 58), which the ground lays at 0.55 strength; an outline is its fill's own colour */
/** darkened by OUTLINE_DARKEN and mixed half way to that ink, laid at the same strength. */
const GROUND_INK = [42 / 255, 48 / 255, 58 / 255]
const INK_STRENGTH = 0.55
const OUTLINE_DARKEN = 0.45
/**
 * The night's tint over the ground (tiles.js NIGHT, at 0.72 × night): graded models take the same colour, a little
 * less of it, as they stand on aprons and roads under lamps, where the ground has pools of light laid over the tint.
 */
const NIGHT_TINT = [10 / 255, 17 / 255, 40 / 255]
const NIGHT_STRENGTH = 0.72 * 0.86
/** The road and car park lamps' heads show from this scale (CSS px per metre). */
const STREET_HEADS_FROM = 0.5
/** The lit windows' strongest opacity at full night. */
const WINDOW_MOST = 0.88
/** How much of the night's tint the lamps take off what stands in their full light (lights.js). */
const LAMP_LIFT = 0.45
/** The light map's cell (m) and its largest side (px). */
const LIGHT_MAP_M = 3
const LIGHT_MAP_PX = 2048
/** A built-in material's vertex shader, where it projects the vertex: its place on the ground too (map metres). */
const GROUND_VERTEX = `#include <project_vertex>
vec4 groundW = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
groundW = instanceMatrix * groundW;
#endif
groundW = modelMatrix * groundW;
vGround = vec2(groundW.x, -groundW.z);`

/**
 * How much lamp light falls where, for the grade's uniforms (uLightMap, uLightBox): each light of lights.js as the
 * base map paints its pool, added up, its strongest kind's middle at 1. Painted once.
 */
function lightMap(airport) {
	const lights = lightsFor(airport)
	const pad = Math.max(...Object.values(LIGHT).map((l) => l.r))
	const xs = lights.map((l) => l.x), ys = lights.map((l) => l.y)
	const box = lights.length ? [Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) + pad, Math.max(...ys) + pad] : [0, 0, 1, 1]
	const m = Math.max(LIGHT_MAP_M, (box[2] - box[0]) / LIGHT_MAP_PX, (box[3] - box[1]) / LIGHT_MAP_PX)
	const c = document.createElement('canvas')
	c.width = Math.max(1, Math.ceil((box[2] - box[0]) / m))
	c.height = Math.max(1, Math.ceil((box[3] - box[1]) / m))
	const g = c.getContext('2d')
	g.fillStyle = '#000'
	g.fillRect(0, 0, c.width, c.height)
	g.globalCompositeOperation = 'lighter'
	const most = Math.max(...Object.values(LIGHT).map((l) => l.a))
	for (const l of lights) {
		const { r, a } = LIGHT[l.kind]
		// Rows go north (texture v up): the canvas is flipped by the texture's flipY.
		const u = (l.x - box[0]) / m, v = (box[3] - l.y) / m, rad = r / m
		const grad = g.createRadialGradient(u, v, 0, u, v, rad)
		grad.addColorStop(0, `rgb(255 255 255 / ${a / most})`)
		grad.addColorStop(0.45, `rgb(255 255 255 / ${(0.5 * a) / most})`)
		grad.addColorStop(1, 'rgb(255 255 255 / 0)')
		g.fillStyle = grad
		g.fillRect(u - rad, v - rad, 2 * rad, 2 * rad)
	}
	const texture = new THREE.CanvasTexture(c)
	texture.colorSpace = THREE.NoColorSpace
	texture.minFilter = texture.magFilter = THREE.LinearFilter
	texture.generateMipmaps = false
	return { uLightMap: { value: texture }, uLightBox: { value: new THREE.Vector4(box[0], box[1], 1 / (box[2] - box[0]), 1 / (box[3] - box[1])) } }
}

/** The contact shade: how dark at most, under what touches the ground; none under what is this high (m); its blur (m). */
const CONTACT_SHADE = 0.5
const CONTACT_M = 9
const CONTACT_BLUR_M = 1.0
/** A cast shadow as the bake gives buildings (basemap.js): this colour at this strength × the sun's. */
const CAST_COLOUR = '#18202e'
const CAST_SHADE = 0.2
/** The white of car park bay lines. */
const BAY_PAINT = '#f4f4ef'
const SHADOW_COLOUR = '#0e1624'
/** How soft a shadow's edge is: metres of blur, held between these CSS pixel widths. */
const SHADOW_BLUR_M = 0.3
const SHADOW_BLUR_PX = [1, 4]
/** Milliseconds a frame may spend building new models (HANDOFF §7.3); the rest wait for the next frame. */
const BUILD_MS = 4
/** A jet bridge's outline is sized as for a model this long, in metres (a typical walkway). */
const BRIDGE_M = 20
/** The vehicles of a turnaround (aircraft3d.js SERVICE), each a part of the aircraft's model. */
const CREWS = SERVICE.length
/** How likely each vehicle is to be at a given aircraft (decided by its id), in SERVICE's order. */
const SERVICE_CHANCE = [0.7, 0.85, 0.8, 0.6, 0.5, 0.75, 1, 1]
/** When each sets off after the aircraft parks (s). */
const SERVICE_DUE_S = [0, 20, 40, 60, 90, 110, 10, 30]
/** These come only to a jet on a stand with no bridge (turboprops have their own steps). */
const REMOTE_ONLY = ['stairs', 'bus']
/** These wait this long on their spot (s) and then drive away as they came: the bus takes an arrival's passengers. */
const SERVICE_STAY_S = { bus: 180 }
/** Where each drives in from, relative to its spot (m: back along the aircraft, out to its right). */
const SERVICE_FROM = [-12, 45]
/** A marshaller comes out when the aircraft is this close (m), stays this long after it stops (ms), and stands this far
 * ahead of the stop point (m). */
const MARSHAL_FROM_M = 250
const MARSHAL_AFTER_MS = 60_000
const MARSHAL_AHEAD_M = 14
/** A marshaller is kept clear of as a square this far (m) either way of where they stand. */
const MARSHAL_CLEAR_M = 0.6
/** A turnaround's vehicles are all in place this long after it parks (ms); until then the picture keeps changing. */
/**
 * Along the service roads (service.js) they hold this speed (m/s), pulling away, slowing for bends and braking to a
 * stop as pace.js has it (docs/BLEND.md §3.5); the longest way (service.js WAY_MAX_M) then takes under this long (s).
 */
const SERVICE_MS = 8
const SERVICE_WAY_S = 90
/** They keep this far beyond the wing tip until abeam their spot (m), and pass this far ahead of the nose wheel when they must go round (m). */
const SERVICE_CLEAR_M = 8
// Minimum offset outside the wing and room to turn a baggage train beside a bridge foot (m).
const WING_MARGIN_M = 1.5
const BRIDGE_TURN_M = 12
const SERVICE_ROUND_M = 22
/** A vehicle points at its way this far ahead (m), and over its last metres (m) straightens up to how it stands at work. */
const SERVICE_AHEAD_M = 4
const SERVICE_TURN_M = 9
/** It comes the last this many metres (at least) to its spot straight, facing as it will stand there. */
const APPROACH_M = 6
/** A vehicle stands this long (s) before its moving piece (a boom, a body) goes to work, which takes this long (s). */
const RAISE_WAIT_S = 1
const RAISE_S = 4
/** Leaving, the turnaround's vehicles go on one after another, each this long (s) after the one before has reached the road; with warning enough, the last of them is gone this long before the pushback (s). */
const LEAVE_GAP_S = 2
const PUSH_CLEAR_S = 20
/** A turnaround vehicle on its way in stops this far short (m) of another aircraft's way, braking at up to this and pulling away at this (m/s²). */
const CREW_SHORT_M = 6
/** It keeps this far (m) from the turnaround's vehicles ahead of it. */
const CREW_GAP_M = 1.5
const CREW_BRAKE_MS2 = 2.5
const CREW_GAIN_MS2 = 1.2
const SERVICE_BUSY_MS = Math.max(SERVICE_DUE_S[5] + SERVICE_WAY_S + RAISE_WAIT_S + RAISE_S, SERVICE_DUE_S[7] + 2 * SERVICE_WAY_S + SERVICE_STAY_S.bus) * 1000
/** A geometry's extent (a Box3 in its own frame), worked out once: for the probe (see createModels). */
const boxes = new WeakMap()
const boxOf = (g) => {
	if (!boxes.has(g)) boxes.set(g, (g.computeBoundingBox(), g.boundingBox.clone()))
	return boxes.get(g)
}
/** 0 to 1, eased at both ends. */
const smooth = (k) => {
	const t = Math.min(1, Math.max(0, k))
	return t * t * (3 - 2 * t)
}

/** The parts of an aircraft model, each moved by its own matrix. Crew layouts take the numbers from `crew` up. */
const PART = { fuselage: 0, body: 1, gear: 2, blades: 3, tug: 4, crew: 5, noseGear: 5 + CREWS, reverser: 6 + CREWS, panel: 7 + CREWS }
/** Moving surfaces (flaps, spoilers, slats, both sides) a model may have, each a part. */
const PANELS = 10
/** Two wing walkers at the wingtips during pushback, one part after the moving surfaces. */
PART.walkers = PART.panel + PANELS
/** The turnaround vehicles with a piece that moves on its own (a belt loader's boom, a catering truck's body), each a part after the walkers. */
const TWO_STATE = ['belt', 'belt2', 'catering']
PART.travel = PART.walkers + 1
const PARTS = PART.travel + TWO_STATE.length
/** How far the moving surfaces turn when fully out, in degrees: flaps at their landing setting. */
const PANEL_DEG = { flap: 35, spoiler: 45, slat: 20 }
/** Trees are drawn in patches this many metres square, each left out when out of view. */
const TREE_CELL_M = 500
/** Houses and lamp posts are grouped by patches of ground this size (m), likewise. */
const HOUSE_CELL_M = 1000
/**
 * Over the baked tiles, the trees, houses and lamp posts are drawn (into the depth buffer only) from this scale up
 * (CSS px/m). Further out the tiles show them and nothing small enough to matter passes behind one.
 */
const PROPS_FROM = 0.5
/** How fast a bridge's cab moves (m/s) and rises (m/s), and how far it stands off the fuselage (m, cab centre). */
const BRIDGE_SPEED = 1.0
const BRIDGE_RISE = 0.25
const BRIDGE_STANDOFF_M = 2.0
/** The longest a tunnel reaches (m): a door further than this from the rotunda is not served. */
const BRIDGE_REACH_M = 50
/** Road traffic is laid on roads this far (m) beyond the aerodrome's fence: what the cloud clearing shows. */
const TRAFFIC_REACH_M = 1400
/** Room for this many of BMTC's real buses (src/buses.mjs) in the bus fleet: about 20 are in the map's box at a time. */
const REAL_BUSES = 64
/** Traffic is drawn from this scale (CSS px per metre), and moves on in steps of this many ms (about 30 a second). */
/** No turnaround vehicle, tug or walker is drawn below this scale (px/m). */
const VEHICLES_FROM = 0.25
const TRAFFIC_FROM = 0.3
const TRAFFIC_STEP_MS = 33
/**
 * How a road vehicle's parts move and light (its parts as tools/models/pack.mjs partOf numbers them: 1 and 2 front and
 * rear wheels, 3 head lamps, 4 tail lamps, 5 and 6 left and right indicators, 7 and 8 a door's rear and front leaf), in
 * the model's frame (x forward, y up, z to the right; metres), from two numbers a vehicle (traffic.js motionAt):
 * `motion` (distance come (m), the front wheels' steer (rad, to the right), lean (rad, right side up), dip (rad, nose
 * up)) and `lamps` (braking 0 or 1, indicating 1 left or -1 right, the doors' opening 0 to 1, 1 for a cab's yellow
 * plates (part 9) as a commercial vehicle carries).
 */
const VEHICLE_MOTION = `
attribute float fade;
attribute float part;
attribute vec3 hub;
attribute vec4 motion;
attribute vec4 lamps;
uniform float uClock;
varying float vFade;
varying vec3 vLamp;
vec2 turned(vec2 p, vec2 about, float a) {
	vec2 d = p - about;
	return about + vec2(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a));
}
vec3 vehicleMoved(vec3 p) {
	vLamp = vec3(0.0);
	if (part > 0.5 && part < 2.5) {
		// A wheel rolls the distance come over its radius (its middle's height); the front pair steers about its own middle.
		p.xy = turned(p.xy, hub.xy, -motion.x / max(hub.y, 0.1));
		if (part < 1.5) p.xz = turned(p.xz, hub.xz, motion.y);
		return p;
	}
	// A door's leaves slide apart; then the body leans and dips about a point 0.4 m up.
	if (part > 6.5) p.x += (part < 7.5 ? -0.55 : 0.55) * lamps.z;
	p.zy = turned(p.zy, vec2(0.0, 0.4), motion.z);
	p.xy = turned(p.xy, vec2(0.0, 0.4), motion.w);
	if (part > 3.5 && part < 4.5 && lamps.x > 0.5) vLamp = vec3(1.0, 0.16, 0.1);
	if (part > 4.5 && part < 6.5 && lamps.y == (part < 5.5 ? 1.0 : -1.0) && fract(uClock * 1.5) < 0.5) vLamp = vec3(1.0, 0.62, 0.12);
	return p;
}`
/**
 * A road vehicle's steer, lean and dip: wheelbases (m) by fleet, the lean for a m/s² of sideways pull and the dip for
 * a m/s² of change of speed (rad), and the most of each (rad).
 */
/** A cab's plates (VEHICLE_MOTION part 9): '#f0c020' as linear values, as the vertex colours are. */
const PLATE_YELLOW = 'vec3(0.871, 0.527, 0.014)'
const WHEELBASE = { car_dzire: 2.45, car_swift: 2.45, car_creta: 2.61, car_innova: 2.75, bus_switch_eiv12: 6.32, bus_volvo_8400: 5.94, bus_tata_starbus_ev: 6.3 }
/** BMTC's buses close up, by the type the server gives each (src/buses.mjs typeOf). */
const BUS_SHAPES = { switch: 'bus_switch_eiv12', volvo: 'bus_volvo_8400', tata: 'bus_tata_starbus_ev' }
const LEAN_PER = 0.02
const DIP_PER = 0.008
const STEER_MAX = 0.6
const LEAN_MAX = 0.05
const DIP_MAX = 0.03

/**
 * The landside cars' shapes close up (tools/models/car_dzire.py, cars.py), and which of them a car is from any number
 * of its own: half saloons (the Dzire), the rest hatchbacks and SUVs.
 */
const CAR_KINDS = ['car_dzire', 'car_swift', 'car_innova', 'car_creta']
/** The kinds of car, and the bus, are drawn as they are from this scale up (px/m). */
const CAR_KINDS_FROM = 6
/**
 * Further out every car and cab is this cheap saloon (260 triangles against the Dzire's 996), and every bus this cheap
 * one (352 against the Switch's 1,456): a car is 18 px long there, the kinds cannot be told apart, and the opening view
 * keeps within its million triangles (docs/SMOOTHNESS.md §6; it was at 982,000 before these).
 */
const FAR_CAR = 'car_saloon'
const FAR_BUS = 'city_bus'
const carKind = (n) => Math.floor(Math.abs(n) * 7.31) % 4
/** Road vehicles show their lamps when the night is at least this far on (0 day, 1 night). */
const ROAD_LAMPS_FROM = 0.3
/** The airside traffic's kinds (traffic.js) and their models, each in its own fleet colour as modelled. */
const AIRSIDE_SHAPES = { ops: 'ops_car', tractor: 'baggage_tractor', apronbus: 'apron_bus', fuel: 'fuel_dispenser' }
const CAB_COLOUR = '#f4f4f0'
const CAR_COLOURS = ['#f2f2f0', '#f2f2f0', '#d9dbde', '#a9aeb4', '#5d636b', '#2c3036', '#2c3036', '#8c1d1d', '#1d3d73', '#c9b48a', '#7a2f2f', '#3a5f3a']
/** Slats are fully out by this share of the flaps' travel (they run out first). */
const SLATS_PER_FLAP = 2.5
/** Texels per aircraft in the part texture: four for each part's matrix, then one of its own values. */
const ROW = PARTS * 4 + 1

/**
 * The outline's width in CSS pixels for a model `lengthPx` CSS pixels long on screen. A full-width line round a model a
 * few pixels long would swallow it, so small models get thinner lines.
 */
function outlinePx(lengthPx) {
	// Full width from a model 120 px long; down to 0.4 px (thinner shimmers rather than thins) for one 15 px long.
	return Math.min(OUTLINE_PX, Math.max(OUTLINE_MIN_PX, (lengthPx / OUTLINE_FULL_AT_PX) * OUTLINE_PX))
}

/**
 * The cloud deck: everything beyond the airport lies under cloud, as a model on a table would end at its edge. A
 * plane CLOUD_M up (above every building outside the fence, below every aircraft in the air) with a clearing over the
 * aerodrome, its edge soft and broken by the clouds' own shapes.
 */
const CLOUD_M = 60
/** The cloud deck's size (m), the clearing's reach beyond the aerodrome's fence (m), and how soft its edge is (m). */
const CLOUD_SIZE_M = 24_000
const CLEARING_M = 650
const CLEARING_SOFT_M = 600
/**
 * The clouds are two layers of billows, each drifting its own way (m/s east, north); the picture passes slowly from one
 * to the other and back (CLOUD_TURN_S), so that the clouds change shape as they go rather than slide as one picture.
 */
const CLOUD_DRIFT = [[5.5, 1.5], [3, -2.5]]
const CLOUD_TURN_S = 90
/** How much ground one repeat of the noise covers (m): the billows, what bends them, and their wisps. */
const BILLOW_M = 9000
const BEND_M = 14_000
const WISP_M = 2300
/** The clouds move on in steps of this many milliseconds: far out, where alone they show whole, under a fifth of a pixel. */
const CLOUD_STEP_MS = 200
/** On opening, the clouds part over the field from its middle outwards, over this long (ms). */
const PART_MS = 3400
/** The clouds' colours, lit and in shade, by day and by night. */
const CLOUD_LIT = ['#e6eaed', '#3f4a64']
const CLOUD_SHADE = ['#aab4c0', '#222a3d']

const CLOUD_VERTEX = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`
const CLOUD_FRAGMENT = `
uniform sampler2D uMask;
uniform sampler2D uNoise;
uniform vec4 uDrift;
uniform float uTurn;
uniform float uParted;
uniform vec3 uLit;
uniform vec3 uShade;
varying vec2 vUv;
float billow(vec2 p) {
	vec2 bend = vec2(texture2D(uNoise, p / ${BEND_M}.0).r, texture2D(uNoise, p.yx / ${BEND_M}.0 + 0.43).r) - 0.5;
	vec2 q = p + bend * 2600.0;
	return texture2D(uNoise, q / ${BILLOW_M}.0).r * 0.8 + texture2D(uNoise, q / ${WISP_M}.0 + 0.37).r * 0.2;
}
// The two layers together, as strong halfway between them as at either.
float clouds(vec2 p) {
	float n = mix(billow(p - uDrift.xy), billow(p - uDrift.zw + 5100.0), uTurn) - 0.5;
	return n / sqrt(uTurn * uTurn + (1.0 - uTurn) * (1.0 - uTurn)) + 0.5;
}
void main() {
	vec2 p = (vUv - 0.5) * ${CLOUD_SIZE_M}.0;
	float n = clouds(p);
	// Parting: the middle of the field first, ragged with the clouds' own shapes.
	float late = length(p) / 5000.0 * 0.6 + n * 0.4;
	float clear = texture2D(uMask, vUv).r * smoothstep(0.0, 0.25, uParted * 1.25 - late);
	// Cloud where the clearing fades, its edge pushed in and out by the cloud pattern.
	float d = smoothstep(0.3, 0.72, (1.0 - clear) * 1.15 + (n - 0.5) * 0.7);
	// Lit from the north-west: a billow is bright on the side where it falls away towards the light.
	float slope = n - clouds(p + vec2(-170.0, 170.0));
	vec3 c = mix(uShade, uLit, clamp(smoothstep(0.25, 0.72, n) * 0.75 + 0.15 + slope * 2.2, 0.0, 1.0));
	gl_FragColor = vec4(c, d * 0.97);
	#include <colorspace_fragment>
}`

/** A square of tileable cloud noise, `size` pixels: a few octaves of smoothed random values that wrap at the edges. */
function cloudNoise(size = 256) {
	let a = 9781
	const rnd = () => ((a = (a * 16807) % 2147483647) / 2147483647)
	const out = new Float32Array(size * size)
	for (const [cells, weight] of [[4, 0.5], [8, 0.25], [16, 0.15], [32, 0.1]]) {
		const grid = Array.from({ length: cells * cells }, rnd)
		const at = (i, j) => grid[(((j % cells) + cells) % cells) * cells + (((i % cells) + cells) % cells)]
		const ease = (t) => t * t * (3 - 2 * t)
		for (let y = 0; y < size; y++)
			for (let x = 0; x < size; x++) {
				const u = (x / size) * cells
				const v = (y / size) * cells
				const i = Math.floor(u)
				const j = Math.floor(v)
				const fu = ease(u - i)
				const fv = ease(v - j)
				const top = at(i, j) * (1 - fu) + at(i + 1, j) * fu
				const bottom = at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu
				out[y * size + x] += (top * (1 - fv) + bottom * fv) * weight
			}
	}
	const cv = document.createElement('canvas')
	cv.width = cv.height = size
	const g = cv.getContext('2d')
	const img = g.createImageData(size, size)
	for (let k = 0; k < out.length; k++) {
		const v = Math.round(out[k] * 255)
		img.data.set([v, v, v, 255], k * 4)
	}
	g.putImageData(img, 0, 0)
	const t = new THREE.CanvasTexture(cv)
	t.wrapS = t.wrapT = THREE.RepeatWrapping
	return t
}

/** The clearing over the aerodrome, as a texture over the cloud deck: white where clear, black under cloud. */
function clearingMask(airport, centre) {
	const size = 1024
	const k = size / CLOUD_SIZE_M
	const cv = document.createElement('canvas')
	cv.width = cv.height = size
	const g = cv.getContext('2d')
	g.fillStyle = '#000'
	g.fillRect(0, 0, size, size)
	// Deck texture x runs east; v runs north (the plane is laid flat with its top edge to the north).
	g.setTransform(k, 0, 0, -k, size / 2 - centre[0] * k, size / 2 + centre[1] * k)
	g.filter = `blur(${CLEARING_SOFT_M * k}px)`
	g.fillStyle = g.strokeStyle = '#fff'
	g.lineWidth = CLEARING_M * 2
	g.lineJoin = 'round'
	for (const poly of airport.airfield) {
		g.beginPath()
		poly.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)))
		g.closePath()
		g.fill()
		g.stroke()
	}
	const t = new THREE.CanvasTexture(cv)
	t.flipY = true
	return t
}

/** Reads a vertex's part matrix, and the aircraft's own values, from the part texture. */
const PARTS_VERTEX = `
uniform sampler2D uParts;
attribute float part;
mat4 partMatrix() {
	int x = int(part + 0.5) * 4;
	int y = gl_InstanceID;
	return mat4(texelFetch(uParts, ivec2(x, y), 0), texelFetch(uParts, ivec2(x + 1, y), 0), texelFetch(uParts, ivec2(x + 2, y), 0), texelFetch(uParts, ivec2(x + 3, y), 0));
}
vec4 ownValues() { return texelFetch(uParts, ivec2(${ROW - 1}, gl_InstanceID), 0); }
`
// How much of an aircraft is faded out (docs/LAWS.md §3), ownValues().y: 0 drawn whole, 1 not at all. Faded by leaving
// out pixels in a fixed 4 x 4 pattern, so the model stays opaque (no sorting of its parts) and costs nothing when whole.
const FADE_FRAGMENT = `
varying float vGone;
float bayer4(vec2 p) {
	ivec2 q = ivec2(mod(p, 4.0));
	int i = q.x + q.y * 4;
	int m[16] = int[16](0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5);
	return (float(m[i]) + 0.5) / 16.0;
}
`
const FADE_DISCARD = 'if (vGone > 0.0 && bayer4(gl_FragCoord.xy) < vGone) discard;'

// The scene grade, for any fragment shader: `graded(c)` is screen colour c as the scene would have it; uGrade is how
// much of that to take, uNight the ground's night tint (rgb) and its strength now (a).
// Under the lamps (lights.js) the tint is lifted by up to LAMP_LIFT, as the ground's pools are laid over its tint:
// uLightMap holds how much light falls where (red, 0 to 1), over the ground box uLightBox (x0, y0, 1 / width,
// 1 / height, map metres), vGround each fragment's place on the ground.
const GRADE = `
uniform float uGrade;
uniform vec4 uNight;
uniform sampler2D uLightMap;
uniform vec4 uLightBox;
varying vec2 vGround;
float nightLeft() {
	vec2 uv = (vGround - uLightBox.xy) * uLightBox.zw;
	float lit = uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ? 0.0 : texture2D(uLightMap, uv).r;
	return uNight.a * (1.0 - ${LAMP_LIFT} * lit);
}
vec3 graded(vec3 c) {
	float y = dot(c, vec3(0.2126, 0.7152, 0.0722));
	vec3 g = mix(vec3(y), c, ${GRADE_SATURATION}) * vec3(${GRADE_PAPER.map((v) => v.toFixed(4)).join(', ')});
	g = ${GRADE_FLOOR} + ${(1 - GRADE_FLOOR).toFixed(2)} * g;
	float v = max(g.r, max(g.g, g.b));
	float bent = min(v, ${GRADE_KNEE}) + ${(GRADE_CEILING - GRADE_KNEE).toFixed(2)} * (1.0 - exp(-max(v - ${GRADE_KNEE}, 0.0) / ${(GRADE_CEILING - GRADE_KNEE).toFixed(2)}));
	return g * bent / max(v, 1e-4);
}
vec3 inScene(vec3 c) {
	return mix(mix(c, graded(c), uGrade), uNight.rgb, nightLeft());
}`

// The outline: pushed out along its outline normal by a width in metres, in the world, so the instance's scale and
// the part's own scale do not thin it.
const OUTLINE_VERTEX = `${PARTS_VERTEX}
attribute vec3 outlineNormal;
varying vec2 vGround;
uniform float uWidth;
varying vec3 vPaint;
varying float vGone;
void main() {
	vPaint = color;
	vGone = ownValues().y;
	mat4 m = modelMatrix * instanceMatrix * partMatrix();
	vec4 w = m * vec4(position, 1.0);
	vGround = vec2(w.x, -w.z);
	vec3 n = mat3(m) * outlineNormal;
	float l = length(n);
	if (l > 1e-6) w.xyz += n / l * length(outlineNormal) * uWidth;
	gl_Position = projectionMatrix * viewMatrix * w;
}`
// Its colour: the fill's own (its paint in the shade's light, uLit, graded) darkened and mixed towards the ground's
// ink, at the strength the ground's lines have; with no grade, the plain ink it was.
const OUTLINE_FRAGMENT = `${GRADE}${FADE_FRAGMENT}
uniform vec3 uColour;
uniform vec3 uLit;
uniform float uLine;
varying vec3 vPaint;
void main() {
	${FADE_DISCARD}
	vec3 fill = graded(pow(vPaint * uLit, vec3(1.0 / 2.2)));
	vec3 line = mix(fill, mix(fill * ${OUTLINE_DARKEN}, vec3(${GROUND_INK.map((v) => v.toFixed(4)).join(', ')}), 0.5), ${INK_STRENGTH});
	gl_FragColor = vec4(mix(mix(uColour, line, uLine), uNight.rgb, nightLeft()), 1.0);
}`

// The shadow: the model flattened onto the ground along the light (uLight is the ground shift east and south per metre
// of height), writing how dark this aircraft's shadow is, into the picture's red. With uContact 1 it is the contact
// shade instead, into the green: the model's plan shape straight down, darkest under what touches the ground and
// none under what is CONTACT_M up (so a wheel and a vehicle sit on the apron, and an aircraft in the air has none).
// SHADOW_PLAIN is the same for a model with no parts (a car, a person), which has only the contact shade.
const shadowVertex = (parts) => `${parts ? PARTS_VERTEX : ''}
uniform vec2 uLight;
uniform float uContact;
varying float vDark;
void main() {
	vec4 w = modelMatrix * instanceMatrix * ${parts ? 'partMatrix() * ' : ''}vec4(position, 1.0);
	vDark = mix(${parts ? 'ownValues().x' : '0.0'}, clamp(1.0 - w.y / ${CONTACT_M.toFixed(1)}, 0.0, 1.0), uContact)${parts ? ' * (1.0 - ownValues().y)' : ''};
	w.xz -= w.y * uLight * (1.0 - uContact);
	w.y = 0.0;
	gl_Position = projectionMatrix * viewMatrix * w;
}`
const SHADOW_VERTEX = shadowVertex(true)
const SHADOW_PLAIN = shadowVertex(false)
const SHADOW_FRAGMENT = `
uniform float uContact;
varying float vDark;
void main() { gl_FragColor = vec4(vDark * (1.0 - uContact), vDark * uContact, 0.0, 0.0); }`

// The shadow picture laid on the screen: nine taps between texels, weighted 1-2-1, for a soft edge.
const COMPOSITE_VERTEX = `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`
const COMPOSITE_FRAGMENT = `
uniform sampler2D uShadow;
uniform vec2 uStep;
uniform vec2 uStepContact;
uniform vec3 uColour;
uniform float uShade;
uniform float uContactShade;
varying vec2 vUv;
void main() {
	// The cast shadow (red) and the contact shade (green, blurred wider), one over the other.
	float s = 0.0;
	float c = 0.0;
	for (int i = -1; i <= 1; i++)
		for (int j = -1; j <= 1; j++) {
			float w = float((2 - abs(i)) * (2 - abs(j)));
			s += texture2D(uShadow, vUv + vec2(i, j) * uStep).r * w;
			c += texture2D(uShadow, vUv + vec2(i, j) * uStepContact).g * w;
		}
	s *= uShade / 16.0;
	c *= uContactShade / 16.0;
	gl_FragColor = vec4(uColour, s + c * (1.0 - s));
	#include <colorspace_fragment>
}`

// Lamps: glowing points a given number of metres across.
const LAMP_VERTEX = `
attribute vec3 lampColour;
attribute float size;
uniform float uPx;
varying vec3 vColour;
void main() {
	vColour = lampColour;
	gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
	gl_PointSize = size * uPx;
}`
const LAMP_FRAGMENT = `
uniform sampler2D uGlow;
varying vec3 vColour;
void main() {
	gl_FragColor = vec4(vColour, texture2D(uGlow, gl_PointCoord).a);
	#include <colorspace_fragment>
}`

/** A soft round glow, for lamps and their pools of light. */
function glowTexture() {
	const cv = document.createElement('canvas')
	cv.width = cv.height = 64
	const g = cv.getContext('2d')
	const r = g.createRadialGradient(32, 32, 0, 32, 32, 32)
	r.addColorStop(0, 'rgba(255,255,255,1)')
	r.addColorStop(0.25, 'rgba(255,255,255,0.75)')
	r.addColorStop(1, 'rgba(255,255,255,0)')
	g.fillStyle = r
	g.fillRect(0, 0, 64, 64)
	const t = new THREE.CanvasTexture(cv)
	t.colorSpace = THREE.SRGBColorSpace
	return t
}

/** Each lamp's colour and size in metres, and which switch (a bit of `lampsOn`) lights it. */
const LAMPS = {
	navL: { colour: '#ff4a3d', size: 1.6, on: 1 },
	navR: { colour: '#58f08a', size: 1.6, on: 1 },
	tail: { colour: '#fff7e0', size: 1.3, on: 1 },
	beacon: { colour: '#ff3b30', size: 2.2, on: 2 },
	beaconLow: { colour: '#ff3b30', size: 1.8, on: 2 },
	strobeL: { colour: '#ffffff', size: 3.2, on: 4 },
	strobeR: { colour: '#ffffff', size: 3.2, on: 4 },
	landing: { colour: '#fff4d6', size: 3.4, on: 8 },
	taxi: { colour: '#fff4d6', size: 2.4, on: 16 },
	// A ground vehicle's beacon: lit by night while the vehicle is out, whatever the aircraft's switches.
	amber: { colour: '#ffb020', size: 1.0, on: 0 },
}

/** Which of an aircraft's lamps are lit now, as bits: 1 navigation, 2 beacon, 4 strobes, 8 landing, 16 taxi. */
function lampsOn(it, night) {
	if (it.ghost || it.gone > 0.5) return 0
	const lit = it.lit ?? {}
	const t = it.blink ?? 0
	const tick = t % 1.2
	// The beacon flashes once every 1.1 s; the strobes twice every 1.2 s.
	const beat = t % 1.1 < 0.14
	const strobe = tick < 0.05 || (tick > 0.12 && tick < 0.17)
	return (lit.nav && night > 0.2 ? 1 : 0) | (lit.beacon && beat ? 2 : 0) | (lit.strobe && strobe ? 4 : 0) | (lit.landing && (night > 0.3 || it.z < 600) ? 8 : 0) | ((lit.taxi || lit.landing) && night > 0.3 ? 16 : 0)
}

/**
 * Sets up the layer on `canvas`. Returns { update(items, env), resize(W, H, dpr), tiled(on), stats() }, or undefined
 * where WebGL is not to be had (the page then draws its flat aircraft instead). With `bake`, the picture is kept after
 * drawing (so the bake can copy it) and the jet bridges, which move, are left out. `outline` scales every outline's
 * width, for trying a thinner line (docs/MODELS.md §6.1). `probe` ({ render }, the page's ?probe=1, for
 * tools/harness/overlaps.mjs only) has every frame's aircraft, vehicles, people and jet bridge parts laid out in
 * `probe.frame`, as if seen close up, and nothing drawn unless `probe.render` is set.
 */
export function createModels(canvas, airport, { bake = false, clouds: cloudy = true, turnarounds = false, outline = 1, probe } = {}) {
	let renderer
	try {
		renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: bake })
	} catch (e) {
		console.warn('No WebGL: drawing flat aircraft.', e)
		return undefined
	}
	renderer.setClearColor(0x000000, 0)
	renderer.sortObjects = true
	// Three renders make a frame (shadows, their picture, the scene); the counts are kept across them.
	renderer.info.autoReset = false
	const scene = new THREE.Scene()
	const shadowScene = new THREE.Scene()
	const groundScene = new THREE.Scene()
	// Nothing in the scenes moves by its own transform (instances move by their matrices): the scenes' matrices are
	// worked out only when something is added (`moved`), not on every one of a frame's three renders.
	for (const sc of [scene, shadowScene, groundScene]) sc.matrixWorldAutoUpdate = false
	const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 40_000)
	const sun = new THREE.DirectionalLight(0xffffff, 2.2)
	scene.add(sun, sun.target)
	const ambient = new THREE.AmbientLight(0xffffff, 1.1)
	scene.add(ambient)

	// Flat fills in three close tones (shade, half-light, light) and crisp ink outlines, as the line-art tiles are drawn.
	const tones = new THREE.DataTexture(new Uint8Array(TONES[0]), 3, 1, THREE.RedFormat)
	tones.minFilter = tones.magFilter = THREE.NearestFilter
	tones.needsUpdate = true
	const ink = { value: new THREE.Color(INK) }
	const light = { value: new THREE.Vector2() }
	// The scene grade's strength, the night's tint and the light on a shaded face, shared by every live material.
	const grade = { value: GRADE_DAY }
	/** A strength asked for by hand (`grade(k)`), in place of the day's and night's own; 0 also puts the outlines and shadows back as they were. */
	let gradeSet
	const line = { value: OUTLINE_LOOK }
	const nightTint = { value: new THREE.Vector4(...NIGHT_TINT, 0) }
	const shadeLight = { value: new THREE.Color() }
	const lamplight = lightMap(airport)
	/** Puts the scene grade at the end of a built-in material's fragment shader; `also` makes its other changes. */
	const inScene = (m, key, also) => {
		m.onBeforeCompile = (shader) => {
			also?.(shader)
			Object.assign(shader.uniforms, { uGrade: grade, uNight: nightTint, ...lamplight })
			shader.vertexShader = `varying vec2 vGround;\n${shader.vertexShader}`.replace('#include <project_vertex>', GROUND_VERTEX)
			shader.fragmentShader = `${GRADE}\n${shader.fragmentShader}`.replace('#include <colorspace_fragment>', '#include <colorspace_fragment>\ngl_FragColor.rgb = inScene(gl_FragColor.rgb);')
		}
		m.customProgramCacheKey = () => key
		return m
	}
	/**
	 * The scenery's fill (buildings, trees, houses, masts, lamp posts): its own colours by day, the ground's night tint by
	 * night (lifted under the lamps, as the ground's is). Seen only where the tiles do not show them: the turned view.
	 */
	const painted = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: tones })
	painted.onBeforeCompile = (shader) => {
		Object.assign(shader.uniforms, { uGrade: grade, uNight: nightTint, ...lamplight })
		shader.vertexShader = `varying vec2 vGround;\n${shader.vertexShader}`.replace('#include <project_vertex>', GROUND_VERTEX)
		shader.fragmentShader = `${GRADE}\n${shader.fragmentShader}`.replace('#include <colorspace_fragment>', '#include <colorspace_fragment>\ngl_FragColor.rgb = mix(gl_FragColor.rgb, uNight.rgb, nightLeft());')
	}
	painted.customProgramCacheKey = () => 'scenery'
	/** The fill of what is live but has no parts (cars on the roads and in the car parks, people); scenery keeps `painted`. */
	const livePainted = inScene(new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: tones }), 'live')
	/**
	 * The same for road traffic, which fades in and out at a road's ends (`fade`, 0 to 1 for each vehicle): it is
	 * blended by that much. (It was drawn with fewer of its pixels, in a fine pattern, which showed as a chequer at
	 * 8 px/m.)
	 */
	const liveFading = inScene(new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: tones, transparent: true }), 'fading', (shader) => {
		shader.uniforms.uClock = trafficClockUniform
		shader.vertexShader = `${VEHICLE_MOTION}\n${shader.vertexShader}`.replace('#include <begin_vertex>', `#include <begin_vertex>\nvFade = fade;\ntransformed = vehicleMoved(transformed);\nif (part > 8.5 && lamps.w > 0.5) vColor.rgb = ${PLATE_YELLOW};`)
		// (A lit lamp is drawn after the scene's grade and night tint, so that it stays bright at night.)
		shader.fragmentShader = `varying float vFade;\nvarying vec3 vLamp;\n${shader.fragmentShader}`
			.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= vFade;')
			.replace('#include <colorspace_fragment>', '#include <colorspace_fragment>\nif (vLamp.r + vLamp.g > 0.0) gl_FragColor.rgb = vLamp;')
	})
	/** Seconds, for the road traffic's indicators to flash by (set as the traffic is drawn). */
	const trafficClockUniform = { value: 0 }
	/** Their contact shade (they cast no shadow of their own). */
	const plainContact = new THREE.ShaderMaterial({
		vertexShader: SHADOW_PLAIN, fragmentShader: SHADOW_FRAGMENT, uniforms: { uLight: light, uContact: { value: 1 } }, depthTest: false, depthWrite: false,
		blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
	})
	/** `mesh` with its contact shade: a second mesh in the shadow picture that shares its instances. */
	const grounded = (mesh) => {
		const shade = new THREE.InstancedMesh(mesh.geometry, plainContact, mesh.instanceMatrix.count)
		shade.instanceMatrix = mesh.instanceMatrix
		shade.frustumCulled = false
		shadowScene.add(shade)
		mesh.userData.shade = shade
		return mesh
	}

	/** A toon material whose vertices are moved by their part's matrix; only the fuselage (part 0) takes the `map`. */
	const partsToon = (parts, map) => {
		const m = new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: tones, ...(map && { map }) })
		return inScene(m, 'parts', (shader) => {
			shader.uniforms.uParts = parts
			shader.vertexShader = `${PARTS_VERTEX}\nvarying float vMapped;\nvarying float vGone;\n${shader.vertexShader}`
				.replace('#include <beginnormal_vertex>', 'mat4 partM = partMatrix();\nvMapped = part < 0.5 ? 1.0 : 0.0;\nvGone = ownValues().y;\n#include <beginnormal_vertex>\nobjectNormal = mat3(partM) * objectNormal;')
				.replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed = (partM * vec4(transformed, 1.0)).xyz;')
			shader.fragmentShader = `varying float vMapped;\n${FADE_FRAGMENT}\n${shader.fragmentShader}`.replace('#include <map_fragment>', 'if (vMapped > 0.5) {\n#include <map_fragment>\n}').replace('void main() {', `void main() {\n${FADE_DISCARD}`)
		})
	}
	const partsOutline = (parts, width) => new THREE.ShaderMaterial({ vertexShader: OUTLINE_VERTEX, fragmentShader: OUTLINE_FRAGMENT, side: THREE.BackSide, vertexColors: true, uniforms: { uParts: parts, uWidth: width, uColour: ink, uGrade: grade, uNight: nightTint, ...lamplight, uLit: shadeLight, uLine: line } })
	// Overlapping shadows keep the darker of the two (MAX), rather than adding up. `contact` 1: the contact shade.
	const partsShadow = (parts, contact = 0) =>
		new THREE.ShaderMaterial({
			vertexShader: SHADOW_VERTEX, fragmentShader: SHADOW_FRAGMENT, uniforms: { uParts: parts, uLight: light, uContact: { value: contact } }, depthTest: false, depthWrite: false,
			blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
		})

	/**
	 * A batch: every instance of one geometry, in one call per pass. Holds the part texture (a row per instance), the
	 * model, its outline and its shadow, which share the instances' matrices. `fit(n)` makes room for n instances.
	 * Fills in and returns `b`.
	 */
	const batch = (geometry, map, { shadow = true } = {}, b = {}) => {
		Object.assign(b, { geometry, parts: { value: null }, width: { value: 0.05 }, cap: 0, count: 0 })
		b.fill = partsToon(b.parts, map)
		b.edgeMaterial = partsOutline(b.parts, b.width)
		b.shadowMaterial = shadow ? partsShadow(b.parts) : undefined
		b.contactMaterial = partsShadow(b.parts, 1)
		b.fit = (n) => {
			if (n <= b.cap) return
			b.cap = Math.max(4, 2 ** Math.ceil(Math.log2(n)))
			b.data = new Float32Array(ROW * b.cap * 4)
			b.parts.value?.dispose()
			b.parts.value = new THREE.DataTexture(b.data, ROW, b.cap, THREE.RGBAFormat, THREE.FloatType)
			for (const m of [b.mesh, b.edge, b.shade, b.touch]) m?.removeFromParent()
			b.mesh = new THREE.InstancedMesh(geometry, b.fill, b.cap)
			b.edge = new THREE.InstancedMesh(geometry, b.edgeMaterial, b.cap)
			b.edge.instanceMatrix = b.mesh.instanceMatrix
			scene.add(b.mesh, b.edge)
			if (b.shadowMaterial) {
				b.shade = new THREE.InstancedMesh(geometry, b.shadowMaterial, b.cap)
				b.shade.instanceMatrix = b.mesh.instanceMatrix
				shadowScene.add(b.shade)
			}
			b.touch = new THREE.InstancedMesh(geometry, b.contactMaterial, b.cap)
			b.touch.instanceMatrix = b.mesh.instanceMatrix
			shadowScene.add(b.touch)
			for (const m of [b.mesh, b.edge, b.shade, b.touch]) if (m) m.frustumCulled = false
			moved = true
		}
		/** Shows the first `n` instances, their matrices and parts as written since. */
		b.show = (n) => {
			b.count = n
			for (const m of [b.mesh, b.edge, b.shade, b.touch]) if (m) {
				m.count = n
				m.visible = n > 0
			}
			if (!n) return
			b.mesh.instanceMatrix.needsUpdate = true
			b.parts.value.needsUpdate = true
		}
		/** Puts matrix `m` (or nothing, a zero matrix) as part `p` of instance `i`. */
		b.part = (i, p, m) => {
			const at = (i * ROW + p * 4) * 4
			if (m) b.data.set(m.elements, at)
			else b.data.fill(0, at, at + 16)
		}
		b.own = (i, dark, gone = 0) => {
			b.data[(i * ROW + ROW - 1) * 4] = dark
			b.data[(i * ROW + ROW - 1) * 4 + 1] = gone
		}
		return b
	}

	const glow = glowTexture()
	const poolMaterial = new THREE.MeshBasicMaterial({ map: glow, color: '#fff1cc', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.3 })
	const poolGeometry = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
	const discMaterial = new THREE.MeshBasicMaterial({ color: '#4a5562', transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide })
	/** A propeller's disc of radius 1, facing forward. */
	const discGeometry = new THREE.CircleGeometry(1, 28).rotateY(Math.PI / 2)

	// What stays put: the buildings with their roof furniture, crisp lines along their edges, the jet bridges, the
	// floodlight masts and the cars in the car parks.
	const buildingGeometry = buildBuildings(airport.buildings)
	const buildings = new THREE.Mesh(buildingGeometry, painted)
	// The windows lit at night: unlit by the scene, their own warm colours, fading in with the dark.
	const windowMaterial = new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0 })
	const windows = buildingGeometry.userData.windows ? new THREE.Mesh(buildingGeometry.userData.windows, windowMaterial) : undefined
	if (windows) scene.add(windows)
	// Over baked tiles the buildings are already in the picture: they are drawn into the depth buffer only, first, to
	// hide what stands behind them.
	const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false })
	let onTiles = false
	/** Whether a scene has had something added or moved since its matrices were last worked out. */
	let moved = true
	/** Drawing the bake's mask (see shadows()). */
	let masking = false
	let last = ''
	const edges = new THREE.LineSegments(new THREE.EdgesGeometry(buildingGeometry, 35), new THREE.LineBasicMaterial({ color: '#46505e', transparent: true, opacity: 0.55 }))
	scene.add(buildings, edges)
	// The jet bridges: fixed walkways out from the terminal (one model), and on each a rotunda with a tunnel and cab
	// that swing out to the forward door of the aircraft on its stand (one shared model, an instance a bridge). Both
	// are drawn like the aircraft, so that their outlines do not crack.
	const splits = (airport.jetBridges ?? []).filter((l) => l.length >= 2).map(splitBridge)
	const heads = bridgeHeads((airport.jetBridges ?? []).filter((l) => l.length >= 2), (airport.buildings ?? []).filter((b) => b.kind === 'terminal'))
	const walkwayGeometry = buildWalkways(splits.map((b) => b.fixed).filter((l) => l.length >= 2), heads)
	const bridges = batch(assemble(walkwayGeometry ? [[walkwayGeometry, 0]] : [[buildBridges([]), 0]]), undefined, { shadow: false })
	bridges.fit(1)
	bridges.part(0, 0, new THREE.Matrix4())
	bridges.mesh.setMatrixAt(0, new THREE.Matrix4())
	bridges.show(1)
	const arms = batch(assemble(bridgeUnit()), undefined, { shadow: false })
	arms.fit(Math.max(1, splits.length))
	for (let i = 0; i < splits.length; i++) arms.mesh.setMatrixAt(i, new THREE.Matrix4())
	// A bridge is not tied to a stand: where three stands share one piece of apron (a widebody's centre line between
	// two narrowbody lines, as at 13 to 15), the stand nearest a bridge's end is often not the one in use. Each frame
	// every parked jet takes the bridge nearest its door instead (`served`, below).
	const docks = splits.map((b) => ({ ...b, cur: [...b.end], sill: BRIDGE.floor, yaw: undefined }))
	/** The aircraft a bridge has reached out to this frame: dock to { it, door (0 the forward door, 1 the next) }; and the ids of those any bridge can reach. */
	const served = new Map()
	const bridged = new Set()
	let bridgeClock = performance.now()
	let trafficClock = Date.now()
	/** The aircraft's ways ahead this frame (see update). */
	let waysNow = []
	/** Two wing walkers, a little beyond each wingtip, in the frame of the nose wheel (model axes: x forward, z right). */
	const walkers = (shape) => {
		const x = shape.mainX - 0.12 * shape.L - shape.noseX
		const one = (side) => personShape('#ffd21f').translate(x, 0, side * (shape.S / 2 + 2))
		const g = new THREE.BufferGeometry()
		const a = one(1)
		const b = one(-1)
		for (const name of Object.keys(a.attributes)) g.setAttribute(name, new THREE.Float32BufferAttribute([...a.getAttribute(name).array, ...b.getAttribute(name).array], a.getAttribute(name).itemSize))
		g.setIndex([...a.getIndex().array, ...[...b.getIndex().array].map((k) => k + a.getAttribute('position').count)])
		return g
	}
	// Marshallers: at stands with no visual docking guidance (the eAIP's list), one stands ahead of the stop line, wands
	// out, while an aircraft taxis in to that stand and for a little after it stops.
	// (The eAIP writes stands as 02, the map as 2.)
	const plain = (ref) => ref.replace(/^0+(?=\d)/, '')
	const guided = new Set((airport.dockingGuidance ?? []).map(plain))
	const marshalled = (airport.stands ?? []).filter((st) => airport.dockingGuidance?.length && !st.ref.startsWith('#') && !guided.has(plain(st.ref)))
	const marshallers = grounded(new THREE.InstancedMesh(personShape('#ff7a1a', true), livePainted, Math.max(1, marshalled.length)))
	marshallers.frustumCulled = false
	marshallers.count = 0
	scene.add(marshallers)
	// When each aircraft's turnaround began (ms, performance clock). One seen to arrive (drawn moving, then parked)
	// begins when it is first drawn parked; one first drawn already parked began when it parked, where the page knows
	// that, else long ago, its vehicles in place. Kept while the aircraft is out of view (only what the view shows is drawn), so that looking away
	// and back does not play it again. With `turnarounds`, every aircraft's begins when it is first drawn and every vehicle comes (the harness).
	const parkedSince = new Map()
	const seenMoving = new Set()
	// (`ago`: how long it has stood there, ms, on the clock the flight card goes by, public/shared/cards.js, so that the
	// card and the picture agree on when its turnaround is at work.)
	const serviceStart = (id, ago) => {
		if (!parkedSince.has(id)) parkedSince.set(id, turnarounds || seenMoving.has(id) ? performance.now() : ago >= 0 ? performance.now() - ago : -1e9)
		return parkedSince.get(id)
	}
	const masts = buildMasts(airport.aprons ?? [])
	const mastMesh = new THREE.Mesh(masts.geometry, painted)
	scene.add(mastMesh)
	const kindShapes = Object.fromEntries(TREE_KINDS.map(({ kind }) => [kind, treeKindShape(kind)]))
	const showBoundaries = bake ? undefined : boundaries(airport, scene, livePainted, grounded, kindShapes.neem)
	// The bus station's paving and shelters (station.js), which the map's tiles do not have: on the ground before the
	// shadows (unlit: the ground pass has no lights), the canopies' slabs and the lanes first into the depth buffer only,
	// so that the paving leaves them be.
	if (!bake) {
		const station = stationGround(buildBuildings((airport.buildings ?? []).filter((b) => b.kind === 'roof' && b.poly.every(([x, y]) => x > 80 && x < 260 && y > 60 && y < 120))))
		const holding = [station.canopies, ...station.lanes].map((g) => Object.assign(new THREE.Mesh(g, depthOnly), { renderOrder: -3 }))
		const paving = new THREE.Mesh(station.paved, inScene(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: PAVED_COVER, depthWrite: false }), 'paved'))
		paving.renderOrder = -2
		groundScene.add(...holding, paving)
		const boxes = shelterBoxes()
		const cube = new THREE.BoxGeometry()
		cube.setAttribute('color', new THREE.BufferAttribute(new Float32Array(cube.attributes.position.count * 3).fill(1), 3))
		const shelters = grounded(new THREE.InstancedMesh(cube, livePainted, boxes.length))
		const sm = new THREE.Matrix4()
		const ss = new THREE.Vector3()
		const tint = new THREE.Color()
		boxes.forEach(({ x, y, z, width, depth, height, angle, paint }, i) => {
			shelters.setMatrixAt(i, sm.makeRotationY(angle).scale(ss.set(width, height, depth)).setPosition(x, z, -y))
			shelters.setColorAt(i, tint.setStyle(paint))
		})
		scene.add(shelters)
	}
	if (!bake) for (const pos of yardLamps(airport)) masts.heads.push([...pos, 7.5])
	const lampHeads = new THREE.Points(
		new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(masts.heads.flatMap(([x, y, z]) => [x, z, -y]), 3)),
		new THREE.PointsMaterial({ map: glow, color: '#ffe6b0', size: 16, sizeAttenuation: false, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }),
	)
	scene.add(lampHeads)
	// The lamps over the roads and car parks (lights.js), smaller and warmer than the apron's, lit with them.
	const streetHeads = new THREE.Points(
		new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(bake ? [] : lightsFor(airport).filter((l) => l.z > 0).flatMap((l) => [l.x, l.z, -l.y]), 3)),
		new THREE.PointsMaterial({ map: glow, color: '#e8b878', size: 5, sizeAttenuation: false, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }),
	)
	scene.add(streetHeads)
	const parked = carsFor(airport)
	// One mesh for each kind of car (docs/MODELS.md §5); which kind a car is follows from where it stands.
	const farParked = vehicleShape(FAR_CAR)
	const cars = CAR_KINDS.map((kind, k) => {
		const mine = parked.filter((car) => carKind(car.x + car.y) === k)
		const mesh = grounded(new THREE.InstancedMesh(vehicleShape(kind), livePainted, Math.max(1, mine.length)))
		// The first kind (the Dzire) is FAR_CAR further out than CAR_KINDS_FROM, as the traffic is (update swaps them).
		Object.assign(mesh.userData, { near: mesh.geometry, far: farParked })
		mesh.count = mine.length
		const m = new THREE.Matrix4()
		const q = new THREE.Quaternion()
		const c = new THREE.Color()
		mine.forEach((car, i) => {
			q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), car.angle)
			m.compose(new THREE.Vector3(car.x, 0, -car.y), q, new THREE.Vector3(1, 1, 1))
			mesh.setMatrixAt(i, m)
			mesh.setColorAt(i, c.setStyle(car.colour))
		})
		mesh.instanceMatrix.needsUpdate = true
		if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
		scene.add(mesh)
		return mesh
	})
	// The fire tenders, on their pad before the fire station (shared/landmarks.js fireStand). Not in the bake: the
	// tiles were painted without them; only their pad is in the tiles.
	const fire = !bake && fireStand(airport)
	{
		const stand = fire
		const tenders = grounded(new THREE.InstancedMesh(vehicleShape('fire_tender'), livePainted, FIRE_TENDERS.count))
		tenders.count = 0
		const m = new THREE.Matrix4()
		for (const { at, f } of stand?.spots ?? []) {
			tenders.setMatrixAt(tenders.count, m.makeTranslation(at[0], 0, -at[1]).multiply(new THREE.Matrix4().makeRotationY(Math.atan2(f[1], f[0]))))
			tenders.setColorAt(tenders.count++, new THREE.Color('#ffffff'))
		}
		tenders.userData.shade.count = tenders.count
		scene.add(tenders)
	}
	// The painted bays in the car parks, a hair above the ground.
	const bayLines = new THREE.LineSegments(
		new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(parked.bays.flatMap(([x1, y1, x2, y2]) => [x1, 0.03, -y1, x2, 0.03, -y2]), 3)),
		new THREE.LineBasicMaterial({ color: BAY_PAINT, transparent: true, opacity: 0.8 }),
	)
	scene.add(bayLines)
	// Trees and street lamps round the airfield (props.js) and village houses round the airport
	// (tools/ground/plots.py): instanced meshes per kind and per patch of ground, so that a patch out of view is not
	// drawn at all. Those standing where the baked tiles show them (`on`) are kept apart from the rest (`off`): over
	// the tiles the first are drawn into the depth buffer only, or not at all from far out. They are made by
	// `baked()`, once the page knows where the tiles reach and the ground pictures have come (the mapped trees and the
	// houses are in them; app.js).
	const pair = () => ({ on: new THREE.Group(), off: new THREE.Group() })
	const trees = pair()
	const lampPosts = pair()
	const houses = pair()
	for (const g of [trees, lampPosts, houses]) scene.add(g.on, g.off)
	/**
	 * Puts `list` into `groups` as instanced meshes, one per patch of ground `cell` metres square, shape and side of
	 * the tiles' edge. `at(item)` is its place [x, y], `shape(item)` its [name, geometry], `put(item, mesh, i)` sets
	 * its matrix and colour, and `on(x, y)` says whether the tiles show that ground.
	 */
	const scatter = (list, cell, at, shape, groups, put, on) => {
		const patches = new Map()
		for (const it of list) {
			const [x, y] = at(it)
			const where = on(x, y) ? 'on' : 'off'
			const [name, geometry] = shape(it)
			const key = `${Math.floor(x / cell)},${Math.floor(y / cell)},${name},${where}`
			if (!patches.has(key)) patches.set(key, { geometry, where, items: [] })
			patches.get(key).items.push(it)
		}
		for (const p of patches.values()) {
			const mesh = new THREE.InstancedMesh(p.geometry, painted, p.items.length)
			p.items.forEach((it, i) => put(it, mesh, i))
			mesh.instanceMatrix.needsUpdate = true
			if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
			// Bounds round the patch, for culling.
			mesh.computeBoundingSphere()
			groups[p.where].add(mesh)
		}
	}
	const placeProps = (on) => {
		const { trees: treeList, lamps: postList } = propsFor(airport)
		const houseList = airport.ground?.plots?.houses ?? []
		const m = new THREE.Matrix4()
		const q = new THREE.Quaternion()
		const c = new THREE.Color()
		const yAxis = new THREE.Vector3(0, 1, 0)
		scatter(treeList, TREE_CELL_M, (t) => [t.x, t.y], (t) => [t.kind ?? 'neem', kindShapes[t.kind ?? 'neem']], trees, (t, mesh, i) => {
			const crown = TREE_KINDS.find((k) => k.kind === (t.kind ?? 'neem')).crown
			const spread = t.r / crown / t.h
			mesh.setMatrixAt(i, m.compose(new THREE.Vector3(t.x, 0, -t.y), q.setFromAxisAngle(yAxis, t.tone * 6.28), new THREE.Vector3(t.h * spread, t.h, t.h * spread)))
			// Each a slightly different shade.
			const k = 0.88 + 0.24 * t.tone
			mesh.setColorAt(i, c.setRGB(k * (0.97 + 0.06 * ((t.tone * 7) % 1)), k, k * 0.96))
		}, on)
		const post = lampPostShape()
		scatter(postList, HOUSE_CELL_M, (p) => [p.x, p.y], () => ['post', post], lampPosts, (p, mesh, i) => mesh.setMatrixAt(i, m.compose(new THREE.Vector3(p.x, 0, -p.y), q.setFromAxisAngle(yAxis, ((90 - p.hdg) * Math.PI) / 180), new THREE.Vector3(1, 1, 1))), on)
		const house = houseShape()
		const houseTones = airport.ground?.plots?.houseColours ?? ['#e9e6df']
		scatter(houseList, HOUSE_CELL_M, (h) => [h[0], h[1]], () => ['house', house], houses, ([x, y, w, l, h, deg, colour], mesh, i) => {
			mesh.setMatrixAt(i, m.compose(new THREE.Vector3(x, 0, -y), q.setFromAxisAngle(yAxis, (deg * Math.PI) / 180), new THREE.Vector3(l, h, w)))
			mesh.setColorAt(i, c.setStyle(houseTones[colour]))
		}, on)
	}
	/** Over the tiles, what stands up in their picture is drawn into the depth buffer only, first. */
	const dress = () => {
		for (const mesh of [buildings, mastMesh, ...trees.on.children, ...houses.on.children, ...lampPosts.on.children]) {
			mesh.material = onTiles ? depthOnly : painted
			mesh.renderOrder = onTiles ? -1 : 0
		}
		moved = true
		last = ''
	}

	// Road traffic (traffic.js) on the roads that can be seen through the clouds: one instanced draw per kind.
	const fence = (airport.airfield ?? []).flat()
	const reach = [Math.min(...fence.map((p) => p[0])) - TRAFFIC_REACH_M, Math.min(...fence.map((p) => p[1])) - TRAFFIC_REACH_M, Math.max(...fence.map((p) => p[0])) + TRAFFIC_REACH_M, Math.max(...fence.map((p) => p[1])) + TRAFFIC_REACH_M]
	const traffic = trafficFor(airport, (x, y) => x > reach[0] && x < reach[2] && y > reach[1] && y < reach[3])
	const fleets = {}
	/**
	 * The mesh a vehicle of the traffic is drawn with at scale `s` (px/m): a car is one of the three kinds, by its own
	 * random number; further out than CAR_KINDS_FROM a car or cab is FAR_CAR and a bus FAR_BUS (each kind is a draw call).
	 */
	const fleetOf = (v, s = 99) => {
		const far = s < CAR_KINDS_FROM
		if (v.kind === 'car') return far ? FAR_CAR : CAR_KINDS[carKind(v.colour * 1000)]
		if (v.kind === 'bus') return far ? FAR_BUS : BUS_SHAPES[v.type] ?? BUS_SHAPES.switch
		// (Half the cabs are Dzires, half Innovas, by the same number that picks a car's kind; their plates are yellow.)
		if (v.kind === 'cab') return far ? FAR_CAR : carKind(v.colour * 1000) < 2 ? 'car_dzire' : 'car_innova'
		return v.kind
	}
	for (const [kind, shape] of [...[...CAR_KINDS, FAR_CAR, FAR_BUS].map((k) => [k, vehicleShape(k)]),  ...Object.values(BUS_SHAPES).map((k) => [k, vehicleShape(k)]), ...Object.entries(AIRSIDE_SHAPES).map(([k, name]) => [k, vehicleShape(name)])]) {
		const n = Math.max(1, traffic.vehicles.filter((c) => fleetOf(c) === kind || fleetOf(c, 0) === kind).length + (Object.values(BUS_SHAPES).includes(kind) || kind === FAR_BUS ? REAL_BUSES : 0))
		shape.setAttribute('fade', new THREE.InstancedBufferAttribute(new Float32Array(n), 1))
		shape.setAttribute('motion', new THREE.InstancedBufferAttribute(new Float32Array(4 * n), 4))
		shape.setAttribute('lamps', new THREE.InstancedBufferAttribute(new Float32Array(4 * n), 4))
		const mesh = new THREE.InstancedMesh(shape, liveFading, n)
		mesh.frustumCulled = false
		mesh.count = 0
		scene.add(mesh)
		fleets[kind] = mesh
	}
	// One contact shade for all the road traffic, whatever its kind: a box of each vehicle's length and width, in one
	// draw call (a shade a fleet would be a call a fleet; the shade is blurred, so the shape under it does not show).
	const trafficShade = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), plainContact, traffic.vehicles.length + REAL_BUSES)
	trafficShade.frustumCulled = false
	trafficShade.count = 0
	shadowScene.add(trafficShade)
	// By night every road vehicle shows a headlamp ahead and a tail lamp behind: two sets of points, moved with the traffic.
	const roadLamps = [['#fff1c8', 1], ['#ff3b30', -1]].map(([color, end]) => {
		const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array((traffic.vehicles.length + REAL_BUSES) * 3), 3))
		const points = new THREE.Points(g, new THREE.PointsMaterial({ map: glow, color, size: 6, sizeAttenuation: false, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }))
		points.frustumCulled = false
		points.visible = false
		points.userData.end = end
		scene.add(points)
		return points
	})
	// And their headlamps light the road ahead of them, as an aircraft's taxi lights do (`pools`): one draw, by night only.
	const roadPools = new THREE.InstancedMesh(poolGeometry, new THREE.MeshBasicMaterial({ map: glow, color: '#fff1cc', blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.22 }), traffic.vehicles.length + REAL_BUSES)
	roadPools.frustumCulled = false
	roadPools.count = 0
	roadPools.visible = false
	scene.add(roadPools)
	/** Half a road vehicle's length (m): where its lamps are. */
	const halfLength = (v) => ({ bus: 6, apronbus: 7, fuel: 3.7, tractor: 1.6 })[v.kind] ?? 2.2
	// Colours fixed per vehicle: cars from the parked cars' palette, cabs white, buses in a few fleet colours.
	// (A bus, close or far, carries its own colours: it is drawn white, so that nothing tints them.)
	const vehicleColour = (c) => (AIRSIDE_SHAPES[c.kind] || c.kind === 'bus' ? '#ffffff' : c.kind === 'cab' ? CAB_COLOUR : CAR_COLOURS[Math.floor(c.colour * CAR_COLOURS.length)])

	// The cloud deck over everything beyond the airport (not in the bake: the tiles are only the ground).
	const deckCentre = [(airport.box[0] + airport.box[2]) / 2, (airport.box[1] + airport.box[3]) / 2]
	const deck = new THREE.Mesh(
		new THREE.PlaneGeometry(CLOUD_SIZE_M, CLOUD_SIZE_M).rotateX(-Math.PI / 2),
		new THREE.ShaderMaterial({
			vertexShader: CLOUD_VERTEX, fragmentShader: CLOUD_FRAGMENT, transparent: true, depthWrite: false,
			uniforms: { uMask: { value: clearingMask(airport, deckCentre) }, uNoise: { value: cloudNoise() }, uDrift: { value: new THREE.Vector4() }, uTurn: { value: 0 }, uParted: { value: 1 }, uLit: { value: new THREE.Color() }, uShade: { value: new THREE.Color() } },
		}),
	)
	deck.position.set(deckCentre[0], CLOUD_M, -deckCentre[1])
	deck.renderOrder = 8
	deck.frustumCulled = false
	deck.visible = cloudy && !bake
	const still = matchMedia('(prefers-reduced-motion: reduce)')
	/** When the clouds began to part over the field (performance.now(), ms); undefined once they have, or if they never did. */
	let partingFrom
	scene.add(deck)

	// The aircraft's lamps, ground pools and spinning propeller discs, each one draw for all aircraft.
	const lamps = new THREE.Points(
		new THREE.BufferGeometry(),
		new THREE.ShaderMaterial({ vertexShader: LAMP_VERTEX, fragmentShader: LAMP_FRAGMENT, uniforms: { uGlow: { value: glow }, uPx: { value: 1 } }, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }),
	)
	lamps.frustumCulled = false
	lamps.renderOrder = 5
	scene.add(lamps)
	/** Makes room for `n` lamps: new buffers only when they must grow, as each replaced one is left on the GPU. */
	const lampsFit = (n) => {
		const have = lamps.geometry.attributes.size?.count ?? 0
		if (n <= have) return
		const cap = Math.max(256, 2 ** Math.ceil(Math.log2(n)))
		lamps.geometry.dispose()
		lamps.geometry = new THREE.BufferGeometry()
		for (const [name, size] of [['position', 3], ['lampColour', 3], ['size', 1]]) lamps.geometry.setAttribute(name, new THREE.BufferAttribute(new Float32Array(cap * size), size).setUsage(THREE.DynamicDrawUsage))
	}
	const lampColours = Object.fromEntries(Object.entries(LAMPS).map(([k, l]) => [k, new THREE.Color(l.colour)]))
	/** A growing list of instances of `geometry` drawn with `material`, refilled every frame. */
	const many = (geometry, material) => {
		const g = { cap: 0, mesh: undefined }
		g.fit = (n) => {
			if (n <= g.cap) return
			g.cap = Math.max(16, 2 ** Math.ceil(Math.log2(n)))
			g.mesh?.removeFromParent()
			g.mesh = new THREE.InstancedMesh(geometry, material, g.cap)
			g.mesh.frustumCulled = false
			scene.add(g.mesh)
			moved = true
		}
		g.fit(1)
		return g
	}
	const pools = many(poolGeometry, poolMaterial)
	const discs = many(discGeometry, discMaterial)

	// The shadow picture, and the quad that lays it on the ground.
	const shadowTarget = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false })
	const composite = new THREE.Mesh(
		new THREE.PlaneGeometry(2, 2),
		new THREE.ShaderMaterial({
			vertexShader: COMPOSITE_VERTEX, fragmentShader: COMPOSITE_FRAGMENT, transparent: true, depthTest: false, depthWrite: false,
			uniforms: { uShadow: { value: shadowTarget.texture }, uStep: { value: new THREE.Vector2() }, uStepContact: { value: new THREE.Vector2() }, uColour: { value: new THREE.Color(SHADOW_COLOUR) }, uShade: { value: 0 }, uContactShade: { value: 0 } },
		}),
	)
	composite.frustumCulled = false
	groundScene.add(composite)

	/** The road each turnaround vehicle takes to a stand, where the map has the service roads. */
	const serviceWay = serviceWays(airport.service, docks.map((d) => d.pivot))
	const tugGeometry = buildTug()
	const tugBeacon = beaconOf('tug')
	const kinds = new Map()
	/** Kinds still being built, a step at a time; those on screen now go first. */
	const queue = []
	let frameNo = 0
	/** The model of a type in a livery, shared by every aircraft of that kind; undefined until it is built. */
	const kindOf = (type, cat, paint) => {
		const key = `${type}|${cat}|${paint.name}|${paint.tail}|${paint.body}|${paint.art}`
		let k = kinds.get(key)
		if (k) k.wanted = frameNo
		else {
			k = { ready: false, n: 0, wanted: frameNo }
			k.steps = build(k, type, cat, paint)
			kinds.set(key, k)
			queue.push(k)
		}
		return k.ready ? k : undefined
	}
	/**
	 * A moving surface ready to turn: its hinge point, axis and the turn's sign that sends it the right way (a flap's
	 * trailing edge and a slat's leading edge down, a spoiler's trailing edge up), and its slide as a vector.
	 */
	const hinged = (p) => {
		const [h, h2] = p.hinge
		const axis = h2.clone().sub(h).normalize()
		const probe = new THREE.Vector3(p.kind === 'slat' ? 1 : -1, 0, 0)
		const dy = probe.clone().applyAxisAngle(axis, 0.2).y - probe.y
		const up = p.kind === 'spoiler'
		return { kind: p.kind, h, axis, sign: dy > 0 === up ? 1 : -1, slide: new THREE.Vector3(-p.slide, 0, 0) }
	}
	/** Builds kind `k` in steps of a few milliseconds each, so that no frame stalls (HANDOFF §7.3). */
	function* build(k, type, cat, paint) {
		const a = buildAircraft(type, cat, paint)
		yield
		const crews = buildService(a.shape)
		// (Each vehicle's extent in its own frame, taken before its geometry is merged into the aircraft's: its size on its way, and for the probe.)
		const crewBox = SERVICE.map((name) => crews[name]?.g && boxOf(crews[name].g))
		yield
		const blades = a.props.map((p) => propeller(p.r, p.n).blades.translate(p.x, p.z, -p.y))
		// The aircraft's own pieces come first in the geometry, so that from far out, where no vehicle shows, only they
		// are drawn (`own`: how many of its indices they are).
		const own = [a.fuselage, a.fin, a.body, a.gear, a.noseGear, a.reverser, ...a.panels.slice(0, PANELS).map((p) => p.g), ...blades].reduce((n, g) => n + (g ? (g.getIndex()?.count ?? g.getAttribute('position').count) : 0), 0)
		const geometry = assemble([
			[a.fuselage, PART.fuselage],
			[a.fin, PART.fuselage],
			[a.body, PART.body],
			[a.gear, PART.gear],
			[a.noseGear, PART.noseGear],
			[a.reverser, PART.reverser],
			...a.panels.slice(0, PANELS).map((p, i) => [p.g, PART.panel + i, p.colour]),
			...blades.map((g) => [g, PART.blades]),
			[tugGeometry, PART.tug],
			...SERVICE.map((name, v) => [crews[name]?.g, PART.crew + v]),
			...TWO_STATE.map((name, v) => [crews[name]?.moving, PART.travel + v]),
			[walkers(a.shape), PART.walkers],
		])
		yield
		renderer.initTexture(a.livery)
		Object.assign(k, { crewBox, crewAt: SERVICE.map((name) => crews[name]?.at), crewBeacon: SERVICE.map((name) => crews[name]?.beacon), crewMove: SERVICE.map((name) => crews[name]?.move), s: a.shape, props: a.props, lights: a.lights.map((l) => ({ kind: l.kind, at: new THREE.Vector3(l.at[0], l.at[2], -l.at[1]) })), panels: a.panels.slice(0, PANELS).map(hinged) })
		geometry.userData.own = own
		batch(geometry, a.livery, {}, k)
		k.ready = true
	}

	// Scratch values, reused every frame.
	const root = new THREE.Matrix4()
	const tilt = new THREE.Matrix4()
	const whole = new THREE.Matrix4()
	const m = new THREE.Matrix4()
	const m2 = new THREE.Matrix4()
	const boom = new THREE.Matrix4()
	const boomTurn = new THREE.Matrix4()
	/** The pace of each turnaround vehicle along its way (pace.js), by aircraft, vehicle and where the aircraft stands. */
	const drives = new Map()
	/** Where each aircraft with a turnaround stood, and when its turnaround began: { x, y, hdg, since }, by id. */
	const stoodAt = new Map()
	/**
	 * Each aircraft's turnaround leaving: { at: when it began (ms, performance clock), backed: how long backing out takes
	 * (s), order: vehicle to { turn: when it goes on (s after `at`), r0: how far along its way off it already was (s of its pace) } or, for one
	 * still coming in, { back: how far back along its way in it turns (s) } }, by id. How far each vehicle is held back on its way in ({ lag (s), rate }), by "id vehicle".
	 */
	const leaving = new Map()
	const holds = new Map()
	/** The aircraft drawn last frame: a vehicle is never first drawn on its way out, as if it had always been. */
	let drawnBefore = new Set()
	/** Every turnaround vehicle drawn last frame, and this frame so far: { own: its aircraft's id, rect, coming: on its way in, standing: at work }. */
	let crewLast = []
	let crewNow = []
	/** The depots a turnaround vehicle has set out from this frame: one at a time, as crewLast cannot yet show it. */
	let leftDepots = new Set()
	let bridgeFeet = []
	/** Whether a turnaround vehicle was last drawn driving away or held back (the picture is then moving). */
	let crewMoving = false
	/** What the last picture drew, for things(): its aircraft, its scale (px/m), where its marshallers stood, and when
	 * and where its road traffic was laid ({ ms, share, b: the ground box }, undefined with none). */
	let shownItems = []
	let shownScale = 0
	let marshalSpots = []
	/** The road vehicles drawn last, made-up and real: [{ v, at }]. */
	let trafficShown
	let thingsCache
	const toOwn = new THREE.Matrix4()
	/** A turnaround vehicle's ground as a rectangle (public/shared/footprint.js): extent `box`, at (x, z) facing `yaw` in the frame of the stand `stood`. */
	const crewRect = (box, stood, x, z, yaw) => {
		const hdg = stood.hdg - yaw / D
		const f = [Math.sin(hdg * D), Math.cos(hdg * D)]
		const [cx, cz] = [(box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2]
		const p = onAircraft(stood, x, z)
		return { o: [p[0] + f[0] * cx + f[1] * cz, p[1] + f[1] * cx - f[0] * cz], f, r: [f[1], -f[0]], a: (box.max.x - box.min.x) / 2, b: (box.max.z - box.min.z) / 2 }
	}
	/**
	 * How a turnaround vehicle on its way in (`drive`, `at` m along it, in the frame of the stand `stood`) is held back:
	 * it stops CREW_SHORT_M short of an aircraft's way (`ways`, as traffic.js giveWay has them; its own aircraft's left
	 * out), and CREW_GAP_M short of `others` (rectangles: its turnaround's vehicles that came before it), waits, then
	 * moves off with weight. `hold` ({ lag (s), rate }) is stepped over `dt` seconds.
	 */
	const waitFor = (drive, at, stood, box, own, hold = { lag: 0, rate: 1 }, dt, others = [], me = '') => {
		// Of two vehicles each in the other's way (`others` may say where one is going, `next`, and who it is, `key`), the
		// one first by name goes first.
		const here = crewRect(box, stood, ...along(drive, at), Math.atan2(-facing(drive, at, SERVICE_AHEAD_M)[1], facing(drive, at, SERVICE_AHEAD_M)[0]))
		const v = drive.speed[Math.min(drive.speed.length - 1, Math.round(at / drive.step))]
		const look = Math.max(v, 2) ** 2 / (2 * CREW_BRAKE_MS2) + CREW_SHORT_M + 8
		// Only what is within reach of where it can get to before it stops (m).
		const far = look + here.a + here.b + CREW_SHORT_M
		const close = (r) => Math.hypot(r.o[0] - here.o[0], r.o[1] - here.o[1]) < far + r.a + r.b
		others = others.filter((o) => close(o.rect ?? o) && (!o.next || o.key < me || !overlap([here], [o.next], -CREW_GAP_M))).map((o) => o.rect ?? o)
		const near = waysNow.filter((w) => w.id !== own && w.box[0] < here.o[0] + far && w.box[2] > here.o[0] - far && w.box[1] < here.o[1] + far && w.box[3] > here.o[1] - far).map((w) => ({ rects: w.rects.filter(close) })).filter((w) => w.rects.length)
		let room = Infinity
		let clear = false
		for (let d = 0; d <= look && (near.length || others.length) && at + d <= drive.length; d += 2) {
			const [x, z] = along(drive, at + d)
			const f = facing(drive, at + d, SERVICE_AHEAD_M)
			const me = [crewRect(box, stood, x, z, Math.atan2(-f[1], f[0]))]
			// (In an aircraft's way itself, it drives on out of it first; only near it, it stops where it is.)
			if (!near.some((w) => overlap(me, w.rects, -CREW_SHORT_M)) && !others.some((o) => overlap(me, [o], -CREW_GAP_M))) clear = true
			else if (clear || (!d && !near.some((w) => overlap(me, w.rects, 0)))) {
				room = Math.max(0, d - 2)
				break
			}
		}
		const want = room === Infinity ? 1 : Math.min(1, Math.sqrt(2 * CREW_BRAKE_MS2 * Math.max(0, room - 0.5)) / Math.max(v, 0.5))
		const step = (CREW_GAIN_MS2 / Math.max(v, 0.5)) * dt
		const rate = want < hold.rate ? Math.max(want, hold.rate - 3 * step) : Math.min(want, hold.rate + step)
		return { lag: hold.lag + (1 - rate) * dt, rate }
	}
	const m3 = new THREE.Matrix4()
	const q = new THREE.Quaternion()
	const v = new THREE.Vector3()
	const one = new THREE.Vector3()
	const up = new THREE.Vector3(0, 1, 0)
	const v3 = new THREE.Color()
	const castColour = new THREE.Color(CAST_COLOUR)
	const turn = new THREE.Euler(0, 0, 0, 'ZXY')
	const identity = new THREE.Matrix4()
	const tugAt = new THREE.Matrix4().makeTranslation(0.2, 0, 0) // the towbar's head just ahead of the nose wheel
	const S = new THREE.Matrix4()
	let W = 1
	let H = 1
	let dpr = 1
	let renders = 0
	let shownCount = 0

	// The probe (see createModels): what was placed this frame, in map metres. Aircraft are { cls: 'aircraft', id, x,
	// y, z, hdg, type, cat, phase }; the rest ground rectangles { cls, kind, id, own: the aircraft it belongs to, o: its
	// middle, f: the way it faces (unit), a: half its length, b: half its width, z0 to z1: the heights it fills (m),
	// spot: a turnaround vehicle standing at work on its spot }.
	const probed = []
	const walkerShape = probe && personShape('#ffd21f')
	/** Lays a rectangle of extent `bb` (a Box3 in the model frame: x forward, y up, z right) standing at map (x, y), facing hdg (degrees). */
	const lay = (bb, x, y, hdg, more) => {
		const f = [Math.sin(hdg * D), Math.cos(hdg * D)]
		const cx = (bb.min.x + bb.max.x) / 2
		const cz = (bb.min.z + bb.max.z) / 2
		probed.push({ o: [x + f[0] * cx + f[1] * cz, y + f[1] * cx - f[0] * cz], f, a: (bb.max.x - bb.min.x) / 2, b: (bb.max.z - bb.min.z) / 2, z0: bb.min.y, z1: bb.max.y, ...more })
	}
	/** A point x forward, z right (m) of an aircraft's nose wheel, in map metres. */
	const onAircraft = (it, x, z) => {
		const f = [Math.sin(it.hdg * D), Math.cos(it.hdg * D)]
		return [it.x + f[0] * x + f[1] * z, it.y + f[1] * x - f[0] * z]
	}
	/** A jet bridge's part as a rectangle: middle o, facing unit f, half length a, half width b, from height z0 to z1 (m). */
	const part = (cls, id, o, f, a, b, z0, z1) => probed.push({ cls, kind: cls, id, o, f, a, b, z0, z1 })
	/** The jet bridges' parts as bridgeUnit and buildWalkways make them: what stands on the ground ('bridge-ground') and what is held up at floor height ('bridge-high'). */
	const probeBridges = () => {
		const { floor, width: w, height: hgt } = BRIDGE
		docks.forEach((d, i) => {
			const reach = Math.hypot(d.cur[0] - d.pivot[0], d.cur[1] - d.pivot[1]) || 1
			const u = [(d.cur[0] - d.pivot[0]) / reach, (d.cur[1] - d.pivot[1]) / reach]
			const len = Math.max(1, reach - 1.6)
			const rise = d.sill - floor
			const face = d.face ?? u
			const at = (k) => [d.pivot[0] + u[0] * k, d.pivot[1] + u[1] * k]
			part('bridge-high', `bridge ${i} rotunda`, d.pivot, u, 2.2, 2.2, floor - 0.25, floor + hgt + 0.25)
			part('bridge-ground', `bridge ${i} post`, d.pivot, u, 0.45, 0.45, 0, floor)
			part('bridge-high', `bridge ${i} tunnel`, at(len / 2), u, len / 2, w / 2, floor, floor + hgt + 0.2)
			// The cab: 3.2 m deep with its hood 0.6 m beyond the door face, 3.6 m across.
			part('bridge-high', `bridge ${i} cab`, [d.cur[0] + face[0] * 0.3, d.cur[1] + face[1] * 0.3], face, 1.9, 1.8, floor + rise, floor + rise + hgt + 0.3)
			part('bridge-ground', `bridge ${i} wheels`, at(0.65 * len), u, 0.42, 1.26, 0, floor)
		})
		// Each bridge's link to the terminal (bridgeHeads), held up at walkway height.
		heads.forEach(({ s, e, f }, i) => part('bridge-high', `bridge ${i} link`, [(s[0] + e[0]) / 2, (s[1] + e[1]) / 2], f, Math.hypot(e[0] - s[0], e[1] - s[1]) / 2, (w + BRIDGE_HEAD.wider) / 2, floor - BRIDGE_HEAD.below, floor + hgt + BRIDGE_HEAD.above))
		splits.forEach((b, i) => {
			for (let j = 1; j < b.fixed.length; j++) {
				const [p, q] = [b.fixed[j - 1], b.fixed[j]]
				const l = Math.hypot(q[0] - p[0], q[1] - p[1])
				if (l < 0.5) continue
				const f = [(q[0] - p[0]) / l, (q[1] - p[1]) / l]
				part('bridge-high', `walkway ${i}.${j}`, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], f, l / 2, w / 2, floor, floor + hgt + 0.2)
				part('bridge-ground', `walkway ${i}.${j} leg`, q, f, 0.3, 0.3, 0, floor)
			}
		})
	}

	return {
		/** The clouds part over the field, as the intro lifts; at once where less motion is asked for. */
		partClouds() {
			if (deck.visible && !still.matches) partingFrom = performance.now()
		},
		resize(w, h, ratio) {
			W = w
			H = h
			dpr = ratio
			renderer.setPixelRatio(dpr)
			renderer.setSize(w, h, false)
			shadowTarget.setSize(Math.round(w * dpr), Math.round(h * dpr))
			last = ''
		},

		/**
		 * Draws `items` ({ id, x, y, z, hdg, pitch, roll, gear, type, cat, paint, lit, running, towed, blink }) as the
		 * view `view` shows them. `env` is { view, night: 0..1, sun: { el, az }, shadow: { k } }. Draws nothing new when
		 * nothing on screen would change.
		 */
		update(items, { view, night, sun: sunAt, shadow, ways = [], buses = [], roads }) {
			// The public roads' clock and the share of cars out, from the server (src/pacing.mjs) when it sends them;
			// else real time and the hour's share (traffic.js laneClock, outShare).
			traffic.clock = roads ? () => roads.tau : undefined
			traffic.rate = roads?.rate
			const shareAt = (ms) => roads?.share ?? outShare(ms)
			const s = view.scale
			waysNow = ways
			if (probe) probed.length = 0
			// Building new kinds, for at most BUILD_MS (but at least a step) a frame.
			frameNo++
			for (const it of items) kindOf(it.type, it.cat, it.paint)
			const t0 = performance.now()
			while (queue.length) {
				const i = Math.max(0, queue.findIndex((k) => k.wanted === frameNo))
				if (queue[i].steps.next().done) queue.splice(i, 1)
				if (performance.now() - t0 >= BUILD_MS) break
			}

			// What would be drawn, to a quarter of a pixel; when it is as last time, the last picture stands.
			const px = (x) => Math.round(x * s * 4)
			const lit = items.map((it) => lampsOn(it, night))
			// The jet bridges reach for the door of the aircraft parked on their stand, at a walking pace, and draw back
			// when it has gone.
			const tick = performance.now()
			const dtB = Math.min(1, (tick - bridgeClock) / 1000)
			bridgeClock = tick
			// Which bridge serves which aircraft: every parked jet drawn (seen to park, or parked by its plan alone) takes
			// the bridge whose rotunda is nearest its forward door, on its left and within reach; a widebody takes the two
			// nearest, the one further forward to the first door. Turboprops board by stairs at BLR.
			/** Where a bridge's cab stands at `it`'s door `door` (map metres), and the way to the aircraft's left. */
			const doorOf = (it, sh, door) => {
				const doors = AIRFRAMES[it.type]?.doors
				const along = door === 0 ? (doors?.[0] ?? 0.13 * sh.L) : (doors?.[1] ?? 0.3 * sh.L)
				const f = [Math.sin((it.hdg * Math.PI) / 180), Math.cos((it.hdg * Math.PI) / 180)]
				const left = [-f[1], f[0]]
				const k = sh.L / 2 - along - sh.noseX
				const out = sh.R + BRIDGE_STANDOFF_M
				return { c: [it.x + f[0] * k + left[0] * out, it.y + f[1] * k + left[1] * out], left, f }
			}
			served.clear()
			bridged.clear()
			{
				const pairs = []
				for (const it of items) {
					if (!it.serviced) continue
					const sh = shapeOf(it.type, it.cat)
					if (sh.prop) continue
					const { c, left, f } = doorOf(it, sh, 0)
					for (const d of docks) {
						const far = Math.hypot(c[0] - d.pivot[0], c[1] - d.pivot[1])
						if (far < BRIDGE_REACH_M && (d.pivot[0] - c[0]) * left[0] + (d.pivot[1] - c[1]) * left[1] > 0) {
							pairs.push({ far, d, it, wide: sh.wide, ahead: d.pivot[0] * f[0] + d.pivot[1] * f[1] })
							bridged.add(it.id)
						}
					}
				}
				pairs.sort((a, b) => a.far - b.far)
				const taken = new Map()
				for (const pair of pairs) {
					const mine = taken.get(pair.it) ?? []
					if (served.has(pair.d) || mine.length >= (pair.wide ? 2 : 1)) continue
					mine.push(pair)
					taken.set(pair.it, mine)
					served.set(pair.d, { it: pair.it, door: 0 })
				}
				for (const [it, mine] of taken) {
					if (mine.length === 2) served.get(mine[0].ahead < mine[1].ahead ? mine[0].d : mine[1].d).door = 1
				}
			}
			for (const d of docks) {
				let target = d.end
				let sill = BRIDGE.floor
				let face
				const got = served.get(d)
				if (got) {
					const sh = shapeOf(got.it.type, got.it.cat)
					const { c, left } = doorOf(got.it, sh, got.door)
					target = c
					sill = sh.zc - (sh.Rz ?? sh.R) * 0.55
					face = [-left[0], -left[1]]
				}
				const gap = Math.hypot(target[0] - d.cur[0], target[1] - d.cur[1])
				const move = Math.min(gap, BRIDGE_SPEED * dtB)
				if (gap > 1e-3) d.cur = [d.cur[0] + ((target[0] - d.cur[0]) / gap) * move, d.cur[1] + ((target[1] - d.cur[1]) / gap) * move]
				d.sill += Math.max(-BRIDGE_RISE * dtB, Math.min(BRIDGE_RISE * dtB, sill - d.sill))
				// The cab turns to face the fuselage once it is nearly there; otherwise it looks along the tunnel.
				d.face = face && gap < 2 ? face : undefined
			}
			// Road and airside traffic gives way to aircraft on the move (traffic.js), however much of it is drawn.
			const dtTraffic = (Date.now() - trafficClock) / 1000
			trafficClock = Date.now()
			const holding = giveWay(traffic, trafficClock / 1000, dtTraffic, shareAt(trafficClock), [...ways, ...crewLast.map((o) => ({ id: o.own, box: [o.rect.o[0] - o.rect.a, o.rect.o[1] - o.rect.a, o.rect.o[0] + o.rect.a, o.rect.o[1] + o.rect.a], rects: [o.rect], short: -CREW_GAP_M }))])
			// What of the jet bridges stands on the ground, for the turnarounds' vehicles to keep clear of: each post, and
			// the wheels 0.65 of the way along its tunnel (as probeBridges has them).
			bridgeFeet = docks.flatMap((d) => {
				const reach = Math.hypot(d.cur[0] - d.pivot[0], d.cur[1] - d.pivot[1]) || 1
				const u = [(d.cur[0] - d.pivot[0]) / reach, (d.cur[1] - d.pivot[1]) / reach]
				const k = 0.65 * Math.max(1, reach - 1.6)
				return [
					{ o: d.pivot, f: u, r: [u[1], -u[0]], a: 0.45, b: 0.45 },
					{ o: [d.pivot[0] + u[0] * k, d.pivot[1] + u[1] * k], f: u, r: [u[1], -u[0]], a: 0.42, b: 1.26 },
				]
			})
			// Turnarounds still arriving keep the picture moving; aircraft no longer parked forget their turnaround.
			for (const i of items) {
				if (i.serviced) continue
				parkedSince.delete(i.id)
				if (seenMoving.size > 2000) seenMoving.clear()
				seenMoving.add(i.id)
			}
			const arriving = [...parkedSince.values()].some((t) => tick - t < SERVICE_BUSY_MS) || crewMoving || holding ? Math.floor(tick / TRAFFIC_STEP_MS) : 0
			const bridgeKey = arriving + ':' + docks.map((d) => `${d.cur[0].toFixed(1)},${d.cur[1].toFixed(1)},${d.sill.toFixed(2)},${d.face ? 1 : 0}`).join(';')
			const now = performance.now()
			const step = deck.visible && !still.matches ? Math.floor(now / CLOUD_STEP_MS) : 0
			const parted = partingFrom === undefined ? 1 : Math.min(1, (now - partingFrom) / PART_MS)
			if (parted === 1) partingFrom = undefined
			// While traffic shows, the picture changes every TRAFFIC_STEP_MS.
			const moving = !bake && s >= TRAFFIC_FROM ? Math.floor(Date.now() / TRAFFIC_STEP_MS) : 0
			let key = `${gradeSet} ${px(view.cx)} ${px(view.cy)} ${s} ${view.up} ${W} ${H} ${dpr} ${night.toFixed(3)} ${sunAt.el.toFixed(1)} ${sunAt.az.toFixed(1)} ${shadow.k.toFixed(2)} ${queue.length} ${step} ${parted} ${moving} ${bridgeKey}`
			items.forEach((it, i) => (key += `|${it.id} ${px(it.x)} ${px(it.y)} ${px(it.z)} ${it.hdg.toFixed(1)} ${(it.pitch ?? 0).toFixed(1)} ${(it.roll ?? 0).toFixed(1)} ${(it.gear ?? 1).toFixed(2)} ${lit[i]} ${(it.flaps ?? 0).toFixed(2)} ${(it.spoilers ?? 0).toFixed(2)} ${+((it.reversers ?? 0) > 0.5)} ${(it.steer ?? 0).toFixed(1)} ${+!!it.running}${+!!it.towed}${+!!it.serviced}${+!!it.ghost} ${(it.gone ?? 0).toFixed(2)}`))
			if (key === last && !probe) return
			last = key
			shownItems = items
			shownScale = s
			thingsCache = undefined

			// Marshallers, at the stands their aircraft are taxiing in to (or have just stopped on).
			marshallers.count = 0
			marshalSpots = []
			if (s > 0.6 || probe)
				for (const st of marshalled) {
					const coming = items.find((i) => i.stand === st.ref && ((i.phase === 'taxi-in' && Math.hypot(i.x - st.pos[0], i.y - st.pos[1]) < MARSHAL_FROM_M) || (i.serviced && tick - (parkedSince.get(i.id) ?? -1e9) < MARSHAL_AFTER_MS)))
					if (!coming) continue
					const f = [Math.sin((st.hdg * Math.PI) / 180), Math.cos((st.hdg * Math.PI) / 180)]
					const p = [st.pos[0] + f[0] * MARSHAL_AHEAD_M, st.pos[1] + f[1] * MARSHAL_AHEAD_M]
					// Facing the aircraft, back along the stand's heading.
					const m = new THREE.Matrix4().makeTranslation(p[0], 0, -p[1]).multiply(new THREE.Matrix4().makeRotationY(((90 - st.hdg - 180) * Math.PI) / 180))
					marshallers.setMatrixAt(marshallers.count++, m)
					marshalSpots.push(p)
					if (probe) lay(boxOf(marshallers.geometry), p[0], p[1], st.hdg + 180, { cls: 'person', kind: 'marshaller', id: `marshaller ${st.ref}`, own: coming.id })
				}
			marshallers.instanceMatrix.needsUpdate = true
			marshallers.visible = marshallers.count > 0
			marshallers.userData.shade.count = marshallers.count
			marshallers.userData.shade.visible = marshallers.visible

			// Parked cars: their own kinds close up, the cheap saloon further out (see FAR_CAR).
			const parkedFar = s < CAR_KINDS_FROM
			for (const mesh of cars)
				if (mesh.userData.isFar !== parkedFar) {
					mesh.userData.isFar = parkedFar
					mesh.geometry = mesh.userData.shade.geometry = parkedFar ? mesh.userData.far : mesh.userData.near
				}
			// Road traffic, where the view can see it.
			for (const mesh of Object.values(fleets)) mesh.count = 0
			let lamped = 0 // road vehicles showing their lamps
			let shaded = 0 // and those with a contact shade under them
			trafficShown = undefined
			if (moving) {
				const nowMs = Date.now()
				const share = shareAt(nowMs)
				const b = view.bounds(120)
				// The made-up vehicles where they are now, and BMTC's real buses where app.js has placed them (each a `bus`
				// of the type the server gives it, in its own colours).
				const shown = []
				for (const v of traffic.vehicles) {
					const at = vehicleAt(traffic, v, nowMs / 1000, share)
					if (at && at.x >= b[0] && at.x <= b[2] && at.y >= b[1] && at.y <= b[3]) shown.push({ v, at })
				}
				for (const at of buses.slice(0, REAL_BUSES)) if (at.x >= b[0] && at.x <= b[2] && at.y >= b[1] && at.y <= b[3]) shown.push({ v: { kind: 'bus', type: at.type, colour: 0, real: at.id }, at })
				trafficShown = shown
				const m = new THREE.Matrix4()
				const q = new THREE.Quaternion()
				const yAxis = new THREE.Vector3(0, 1, 0)
				const c = new THREE.Color()
				const one = new THREE.Vector3(1, 1, 1)
				const box = new THREE.Vector3()
				trafficClockUniform.value = (nowMs / 1000) % 1000
				const clamp = (x, most) => Math.max(-most, Math.min(most, x))
				for (const { v, at } of shown) {
					const fleet = fleetOf(v, s)
					const mesh = fleets[fleet]
					m.compose(new THREE.Vector3(at.x, 0, -at.y), q.setFromAxisAngle(yAxis, ((90 - at.hdg) * Math.PI) / 180), one)
					mesh.geometry.attributes.fade.setX(mesh.count, at.fade)
					// Wheels, body and lamps (only the shapes with parts use them: VEHICLE_MOTION). A real bus has its motion from app.js.
					const go = v.real ? at : motionAt(traffic, v, at)
					mesh.geometry.attributes.motion.setXYZW(mesh.count, go.s, clamp(-Math.atan((WHEELBASE[fleet] ?? 2.5) * go.bend), STEER_MAX), clamp(-go.bend * go.v * go.v * LEAN_PER, LEAN_MAX), clamp(go.a * DIP_PER, DIP_MAX))
					mesh.geometry.attributes.lamps.setXYZW(mesh.count, go.braking ? 1 : 0, go.signal, go.door ?? 0, v.kind === 'cab' ? 1 : 0)
					mesh.setMatrixAt(mesh.count, m)
					mesh.setColorAt(mesh.count++, c.setStyle(vehicleColour(v)))
					if (at.fade === 1) trafficShade.setMatrixAt(shaded++, m.scale(box.set(2 * halfLength(v), 1.2, halfLength(v) > 5 ? 2.6 : 1.8)))
					if (night > ROAD_LAMPS_FROM && at.fade === 1) {
						const k = halfLength(v)
						const f = [Math.sin((at.hdg * Math.PI) / 180) * k, Math.cos((at.hdg * Math.PI) / 180) * k]
						for (const lamps of roadLamps) lamps.geometry.attributes.position.setXYZ(lamped, at.x + f[0] * lamps.userData.end, 0.8, -(at.y + f[1] * lamps.userData.end))
						// The pool: a car's 9 by 5 m, a bus's 14 by 7 m, its near edge just ahead of the bumper.
						const big = k > 5
						const ahead = (k + (big ? 7 : 4.5)) / k
						roadPools.setMatrixAt(lamped, m.compose(new THREE.Vector3(at.x + f[0] * ahead, 0.05, -(at.y + f[1] * ahead)), q, box.set(big ? 14 : 9, 1, big ? 7 : 5)))
						lamped++
					}
				}
			}
			roadPools.count = lamped
			roadPools.visible = lamped > 0
			roadPools.instanceMatrix.needsUpdate = true
			for (const lamps of roadLamps) {
				lamps.visible = lamped > 0
				lamps.geometry.setDrawRange(0, lamped)
				lamps.geometry.attributes.position.needsUpdate = true
				lamps.material.size = Math.max(4, Math.min(16, 1.8 * s))
			}
			for (const mesh of Object.values(fleets)) {
				mesh.geometry.attributes.fade.needsUpdate = true
				mesh.geometry.attributes.motion.needsUpdate = true
				mesh.geometry.attributes.lamps.needsUpdate = true
				mesh.instanceMatrix.needsUpdate = true
				if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
				mesh.visible = mesh.count > 0
			}
			// The probe has every vehicle out, wherever the view is.
			if (probe) {
				const share = shareAt(Date.now())
				traffic.vehicles.forEach((v, i) => {
					const at = vehicleAt(traffic, v, Date.now() / 1000, share)
					if (at) lay(boxOf(fleets[fleetOf(v)].geometry), at.x, at.y, at.hdg, { cls: AIRSIDE_SHAPES[v.kind] ? 'airside' : 'road', kind: v.kind, id: `${v.kind} ${i}` })
				})
				probeBridges()
			}
			trafficShade.count = shaded
			trafficShade.visible = shaded > 0
			trafficShade.instanceMatrix.needsUpdate = true

			// The clouds drift, change shape, part on opening, and darken with the night.
			const cloud = deck.material.uniforms
			const cloudS = still.matches ? 0 : now / 1000
			cloud.uDrift.value.set(...CLOUD_DRIFT.flat().map((v) => v * cloudS))
			cloud.uTurn.value = (1 - Math.cos((cloudS / CLOUD_TURN_S) * Math.PI * 2)) / 2
			cloud.uParted.value = 1 - (1 - parted) ** 2
			cloud.uLit.value.set(CLOUD_LIT[0]).lerp(new THREE.Color(CLOUD_LIT[1]), night * 0.85)
			cloud.uShade.value.set(CLOUD_SHADE[0]).lerp(new THREE.Color(CLOUD_SHADE[1]), night * 0.85)

			// The camera
			const r = new THREE.Vector3(view.r[0], 0, -view.r[1])
			const u = new THREE.Vector3(view.u[0], 0, -view.u[1])
			const target = r.clone().multiplyScalar(view.cx).add(u.clone().multiplyScalar(view.cy))
			const camUp = u.clone().add(new THREE.Vector3(0, 1, 0)).multiplyScalar(TILT)
			const forward = u.clone().sub(new THREE.Vector3(0, 1, 0)).multiplyScalar(TILT)
			camera.left = -W / 2 / s
			camera.right = W / 2 / s
			camera.top = H / 2 / s
			camera.bottom = -H / 2 / s
			camera.position.copy(target).addScaledVector(forward, -20_000)
			camera.up.copy(camUp)
			camera.lookAt(target)
			camera.updateProjectionMatrix()

			// The light: the sun by day; by night a dim blue sky and the apron floodlights.
			const el = Math.max(sunAt.el, 8) * D
			const toSun = new THREE.Vector3(Math.sin(sunAt.az * D) * Math.cos(el), Math.sin(el), -Math.cos(sunAt.az * D) * Math.cos(el))
			sun.position.copy(toSun)
			// (three.js divides by π: these give about 0.95 in full light, 0.8 in half light and 0.7 in shade.)
			// With the scene grade the models keep the day's light and take the ground's night tint instead (one light for
			// ground and models); `dim` is how much of the old night lighting is left.
			const g = gradeSet ?? GRADE_DAY + (GRADE_NIGHT - GRADE_DAY) * night
			if (g !== grade.value) {
				grade.value = g
				tones.image.data.set(TONES[0].map((a, i) => Math.round(a + (TONES[1][i] - a) * g)))
				tones.needsUpdate = true
			}
			// The outlines and shadows are the scene's at any strength but none.
			const on = gradeSet === 0 ? 0 : 1
			line.value = OUTLINE_LOOK * on
			const dim = night * (1 - g)
			nightTint.value.w = night > 0.05 ? NIGHT_STRENGTH * night * g : 0
			sun.intensity = 1.9 * (1 - dim) + 0.35 * dim
			sun.color.set(dim > 0.5 ? '#9fb3d9' : '#fff6e8')
			ambient.intensity = 1.05 * (1 - dim) + 0.75 * dim
			ambient.color.set(dim > 0.5 ? '#7d8fb8' : '#ffffff')
			// The light on a shaded face (the fill's darkest tone), for the outlines.
			shadeLight.value.copy(ambient.color).multiplyScalar(ambient.intensity / Math.PI).add(v3.copy(sun.color).multiplyScalar(((sun.intensity / Math.PI) * tones.image.data[0]) / 255))
			// The shadow falls along the sun's rays onto the ground; at night, faintly straight down (a contact shadow).
			const l = shadow.k > 0.05 ? toSun : up
			light.value.set(l.x / l.y, l.z / l.y)
			// The cast shadow is the bake's (its colour, its strength × the sun's) and the contact shade does what the
			// faint straight-down shadow did at night.
			const shade = on ? CAST_SHADE * shadow.k : shadow.k > 0.05 ? 0.12 + 0.2 * shadow.k : 0.12
			const blur = Math.min(SHADOW_BLUR_PX[1], Math.max(SHADOW_BLUR_PX[0], SHADOW_BLUR_M * s)) * dpr
			const wide = Math.min(SHADOW_BLUR_PX[1] * 2, Math.max(SHADOW_BLUR_PX[0], CONTACT_BLUR_M * s)) * dpr
			const cu = composite.material.uniforms
			cu.uStep.value.set(blur / shadowTarget.width, blur / shadowTarget.height)
			cu.uStepContact.value.set(wide / shadowTarget.width, wide / shadowTarget.height)
			cu.uShade.value = shade
			cu.uContactShade.value = CONTACT_SHADE * on
			cu.uColour.value.set(on ? castColour : SHADOW_COLOUR)

			bridges.mesh.visible = bridges.edge.visible = bridges.touch.visible = !bake && s > 0.12
			bridges.width.value = (outline * outlinePx(BRIDGE_M * s)) / s
			arms.width.value = bridges.width.value
			// Each moving bridge, its parts placed in the world (three.js axes: x east, y up, z south).
			{
				const m = new THREE.Matrix4()
				const t = new THREE.Matrix4()
				docks.forEach((d, i) => {
					const u = [d.cur[0] - d.pivot[0], d.cur[1] - d.pivot[1]]
					const reach = Math.hypot(...u) || 1
					u[0] /= reach
					u[1] /= reach
					const len = Math.max(1, reach - 1.6)
					const yaw = Math.atan2(u[1], u[0])
					const rise = d.sill - BRIDGE.floor
					const P = new THREE.Vector3(d.pivot[0], 0, -d.pivot[1])
					arms.part(i, 0, m.makeTranslation(P.x, 0, P.z))
					m.makeTranslation(P.x, 0, P.z).multiply(t.makeRotationY(yaw)).multiply(t.makeTranslation(0, BRIDGE.floor, 0)).multiply(t.makeRotationZ(Math.atan2(rise, len))).multiply(t.makeTranslation(0, -BRIDGE.floor, 0)).multiply(t.makeScale(Math.hypot(len, rise), 1, 1))
					arms.part(i, 1, m)
					const cabYaw = d.face ? Math.atan2(d.face[1], d.face[0]) : yaw
					arms.part(i, 2, m.makeTranslation(d.cur[0], rise, -d.cur[1]).multiply(t.makeRotationY(cabYaw)))
					const sp = 0.65 * len
					arms.part(i, 3, m.makeTranslation(d.pivot[0] + u[0] * sp, 0, -(d.pivot[1] + u[1] * sp)).multiply(t.makeRotationY(yaw)))
				})
				arms.show(splits.length)
				arms.mesh.visible = arms.edge.visible = arms.touch.visible = !bake && s > 0.12 && splits.length > 0
			}
			edges.visible = !onTiles && s > 0.2
			mastMesh.visible = s > 0.25
			if (windows) {
				// Never quite opaque: the frames and the dark glass behind still show through the light.
				windowMaterial.opacity = Math.max(0, Math.min(WINDOW_MOST, (night - 0.2) / 0.5))
				windows.visible = windowMaterial.opacity > 0.01 && s > 0.15 && !bake
			}
			lampHeads.visible = night > 0.3
			lampHeads.material.size = Math.max(6, Math.min(26, 30 * s))
			// Far out they would read as a second set of runway lights.
			streetHeads.visible = night > 0.3 && s > STREET_HEADS_FROM
			streetHeads.material.size = Math.max(2.5, Math.min(7, 7 * s))
			// Left out of the bake's mask as the trees are: they stand where parking.js lays them out now, not where they
			// were painted, so compose.py takes them from the bake.
			for (const mesh of cars) {
				mesh.visible = mesh.userData.shade.visible = !onTiles && !masking && s > 0.3
				mesh.userData.shade.count = mesh.count
			}
			showBoundaries?.(s)
			bayLines.visible = !onTiles && !masking && s > 0.5
			// Painted lines are not lit by the scene's lights: they darken with the night by hand.
			bayLines.material.color.set(BAY_PAINT).multiplyScalar(1 - 0.7 * night)
			// Far out over the tiles, the tiles show the trees, houses and lamp posts. (The trees and posts beyond the
			// tiles' edge, a pixel or two each there and mostly under the clouds, are left out with them.)
			const far = onTiles && s < PROPS_FROM
			trees.on.visible = trees.off.visible = !far && !masking && s > 0.15
			lampPosts.on.visible = lampPosts.off.visible = !far && s > 0.3
			houses.on.visible = !far && s > 0.15
			houses.off.visible = s > 0.15
			lamps.material.uniforms.uPx.value = s * dpr

			// The aircraft, kind by kind.
			// Room for every aircraft of each kind first: making room starts a kind's instances afresh.
			const kindsNow = items.map((it) => kindOf(it.type, it.cat, it.paint))
			for (const k of kinds.values()) k.n = 0
			for (const k of kindsNow) if (k) k.n++
			for (const k of kinds.values()) if (k.ready) k.fit(k.n)
			for (const k of kinds.values()) k.n = 0
			let nLamps = 0
			let nPools = 0
			let nDiscs = 0
			pools.fit(items.length * 2)
			discs.fit(items.length * 4)
			lampsFit(items.length * (10 + 1 + CREWS))
			shownCount = 0
			let movingNow = false
			items.forEach((it, i) => {
				const kind = kindsNow[i]
				if (!kind) return
				shownCount++
				if (probe) probed.push({ cls: 'aircraft', id: it.id, x: it.x, y: it.y, z: it.z, hdg: it.hdg, type: it.type, cat: it.cat, phase: it.phase })
				const sh = kind.s
				const n = kind.n++
				// From far out an aircraft would be a couple of pixels long: it is never drawn shorter than this.
				const k = Math.max(1, 15 / (sh.L * s))
				kind.width.value = (outline * outlinePx(sh.L * s * k)) / s
				root.compose(v.set(it.x, it.z, -it.y), q.setFromAxisAngle(up, (90 - it.hdg) * D), one.setScalar(k))
				kind.mesh.setMatrixAt(n, root)
				// The body tilts about its main wheels.
				tilt.makeTranslation(sh.mainX - sh.noseX, 0, 0).multiply(m.makeRotationFromEuler(turn.set((it.roll ?? 0) * D, 0, (it.pitch ?? 0) * D))).multiply(m2.makeTranslation(-sh.mainX, 0, 0))
				kind.part(n, PART.fuselage, tilt)
				kind.part(n, PART.body, tilt)
				// Wheels fold up into the body.
				const g = it.gear ?? 1
				kind.part(n, PART.gear, g > 0.04 ? m.copy(tilt).multiply(m2.makeTranslation(0, (1 - g) * sh.zc * 0.55, 0)).multiply(m2.makeScale(1, Math.max(0.05, g), 1)) : undefined)
				kind.part(n, PART.blades, it.running ? undefined : tilt)
				// The nose wheel steers about its own leg (positive to the right), and folds up with the rest.
				kind.part(n, PART.noseGear, g > 0.04 ? m.copy(tilt).multiply(m2.makeTranslation(0, (1 - g) * sh.zc * 0.55, 0)).multiply(m2.makeScale(1, Math.max(0.05, g), 1)).multiply(m2.makeTranslation(sh.noseX, 0, 0)).multiply(m3.makeRotationY(-(it.steer ?? 0) * D)).multiply(m2.makeTranslation(-sh.noseX, 0, 0)) : undefined)
				kind.part(n, PART.reverser, (it.reversers ?? 0) > 0.5 ? tilt : undefined)
				kind.panels.forEach((p, j) => {
					const out = p.kind === 'flap' ? (it.flaps ?? 0) : p.kind === 'slat' ? Math.min(1, (it.flaps ?? 0) * SLATS_PER_FLAP) : (it.spoilers ?? 0)
					if (out < 0.01) return kind.part(n, PART.panel + j, undefined)
					// Slide, then turn about the slid hinge: tilt · T(h + d) · R · T(−h).
					v.copy(p.slide).multiplyScalar(out).add(p.h)
					m.copy(tilt).multiply(m2.makeTranslation(v.x, v.y, v.z)).multiply(m3.makeRotationAxis(p.axis, p.sign * out * PANEL_DEG[p.kind] * D)).multiply(m2.makeTranslation(-p.h.x, -p.h.y, -p.h.z))
					kind.part(n, PART.panel + j, m)
				})
				for (let j = kind.panels.length; j < PANELS; j++) kind.part(n, PART.panel + j, undefined)
				kind.part(n, PART.tug, it.towed && (s > 0.25 || probe) ? tugAt : undefined)
				if (probe && it.towed) lay(boxOf(tugGeometry), ...onAircraft(it, 0.2, 0), it.hdg, { cls: 'pushtug', kind: 'pushtug', id: `${it.id} pushtug`, own: it.id })
				/**
				 * A ground vehicle's amber beacon by night: `at` in the vehicle's frame, `mat` where the vehicle is. Steady, not
				 * flashing, so that a parked aircraft's vehicles ask for no new frames (docs/SMOOTHNESS.md §3.3).
				 */
				const amber = (at, mat) => {
					if (!at || night <= 0.3) return
					v.copy(at).applyMatrix4(mat).applyMatrix4(root)
					const a = lamps.geometry.attributes
					a.position.setXYZ(nLamps, v.x, v.y, v.z)
					a.lampColour.setXYZ(nLamps, lampColours.amber.r, lampColours.amber.g, lampColours.amber.b)
					a.size.setX(nLamps++, Math.max(LAMPS.amber.size, 5 / s))
				}
				if (it.towed && s > 0.25) amber(tugBeacon, tugAt)
				kind.part(n, PART.walkers, it.towed && (s > 0.6 || probe) ? identity : undefined)
				if (probe && it.towed) for (const side of [-1, 1]) lay(boxOf(walkerShape), ...onAircraft(it, sh.mainX - 0.12 * sh.L - sh.noseX, side * (sh.S / 2 + 2)), it.hdg, { cls: 'person', kind: 'walker', id: `${it.id} walker ${side}`, own: it.id })
				// The turnaround: each vehicle that comes to this aircraft drives in from the service road on its right, in turn,
				// after it has parked; an aircraft already parked when the page opened has them all in place. Before it leaves
				// they drive away again (below); one that starts to move before they have gone leaves them driving away from
				// where it stood: they are drawn in the frame of its stand (`stood`), not its own.
				// Stairs and a bus only for a jet no bridge can reach (any bridge, taken or not: which bridge takes which aircraft
				// changes as aircraft come and go), decided while it stands there: a turnaround does not change its mind.
				// A corrected stand starts a new turnaround. Timers and queues from the
				// former stand would put a moving convoy halfway down an unrelated road.
				const previous = stoodAt.get(it.id)
				if (it.serviced && previous && Math.hypot(it.x - previous.x, it.y - previous.y) > 20) {
					parkedSince.set(it.id, tick)
					leaving.delete(it.id)
					for (let c = 0; c < CREWS; c++) holds.delete(`${it.id} ${c}`)
				}
				if (it.serviced) stoodAt.set(it.id, { x: it.x, y: it.y, hdg: it.hdg, since: serviceStart(it.id, it.parkedAgo), remote: !kind.s.prop && !bridged.has(it.id) })
				const stood = stoodAt.get(it.id)
				const since = stood?.since
				let hash = 0
				for (const ch of String(it.id)) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0
				// The vehicles are parts of the aircraft's model: placed in its stand's frame, they are put back into its own.
				const moved = stood && (stood.x !== it.x || stood.y !== it.y || stood.hdg !== it.hdg)
				if (moved) toOwn.copy(root).invert().multiply(m3.compose(v.set(stood.x, it.z, -stood.y), q.setFromAxisAngle(up, (90 - stood.hdg) * D), one.setScalar(k)))
				// Each vehicle that has come: its way (paced), how long since it was due (s), and its place in the leaving.
				for (let c = 0; c < CREWS; c++) kind.part(n, PART.crew + c, undefined)
				for (let j = 0; j < TWO_STATE.length; j++) kind.part(n, PART.travel + j, undefined)
				const crew = []
				SERVICE.forEach((name, c) => {
					// Once pushback clearance begins, only vehicles already on
					// the departure list can still be at work or on their way back.
					const departure = leaving.get(it.id)
					if (departure && !departure.order.has(c)) return
					const spot = kind.crewAt[c]
					const comes = spot && since !== undefined && (s > 0.45 || probe) && (REMOTE_ONLY.includes(name) ? stood.remote : turnarounds || ((hash >>> (c * 4)) & 15) / 16 < SERVICE_CHANCE[c])
					const id = `${it.id} ${c}`
					const hold = holds.get(id)
					const due = comes ? (tick - since) / 1000 - SERVICE_DUE_S[c] - (hold?.lag ?? 0) : -1
					// Not yet come, or (its aircraft having moved off) not drawn there before.
					if (due < 0 || (!it.serviced && !leaving.has(it.id) && !drawnBefore.has(it.id))) return
					// Its way, in the stand's frame (x forward, z right, from the nose wheel): along the service road where one
					// serves the stand (map metres, turned into that frame), else in from the aircraft's right; then to its place.
					// Paced once and kept while the aircraft stays.
					const key = `${it.id} ${c} ${stood.x} ${stood.y} ${stood.hdg}`
					let drive = drives.get(key)
					if (!drive) {
						const way = serviceWay([stood.x, stood.y], c)
						const f = [Math.sin(stood.hdg * D), Math.cos(stood.hdg * D)]
						const pts = way ? way.map((q) => [(q[0] - stood.x) * f[0] + (q[1] - stood.y) * f[1], (q[0] - stood.x) * f[1] - (q[1] - stood.y) * f[0]]) : [[spot[0] + SERVICE_FROM[0], spot[1] + SERVICE_FROM[1]]]
						// Clear of the aircraft: out beyond the wing tip on the spot's side (round the nose first when it
						// comes from the other side), along to abeam the spot, then in. The wing's ground is as
						// public/shared/footprint.js has it: 0.3 L behind the nose wheel, 0.1 L either side of that.
						const sh = kind.s
						const side = spot[1] < 0 ? -1 : 1
						// At tightly spaced gates the neighbouring bridge wheels can occupy the
						// outside of the approach. Keep the route between the wing tip and the bridge.
						let lane = sh.S / 2 + SERVICE_CLEAR_M
						for (const foot of bridgeFeet) {
							const dx = foot.o[0] - stood.x, dy = foot.o[1] - stood.y
							const forward = dx * f[0] + dy * f[1]
							const across = side * (dx * f[1] - dy * f[0])
							if (forward < -sh.L || forward > SERVICE_ROUND_M || across < sh.S / 2) continue
							lane = Math.max(sh.S / 2 + WING_MARGIN_M, Math.min(lane, across - BRIDGE_TURN_M))
						}
						const end = pts.at(-1)
						const from = end[1] < 0 ? -1 : 1
						turnAtLane(pts, lane)
						const box = kind.crewBox[c]
						const wing = [-0.3 * sh.L - Math.max(1.5, 0.1 * sh.L), -0.3 * sh.L + Math.max(1.5, 0.1 * sh.L)]
						// (How far it reaches from its middle, any way round: the ground power unit's cable reaches 3.5 m.)
						const reach = Math.max(-box.min.x, box.max.x, -box.min.z, box.max.z)
						// The road may end inside that, in front of the nose: it goes straight out to it from there first, or
						// (ending beside the wing) from ahead of the wing.
						const stand = []
						if (Math.abs(end[1]) < lane) {
							const x = end[0] > wing[0] - reach && end[0] < wing[1] + reach ? wing[1] + reach + 2 : end[0]
							stand.push([x, end[1]], [x, from * lane])
						}
						if (from !== side) stand.push([SERVICE_ROUND_M, from * lane], [SERVICE_ROUND_M, side * lane])
						// It comes the last APPROACH_M to its spot straight, facing as it will stand there: alongside the fuselage
						// for most, square to it for a loader, the catering truck and the stairs. One that stands alongside comes in
						// from the lane ahead of the wing or behind it, never under it: a spot under the wing (the fuel
						// dispenser's) is come to from behind, so as to cross no more of the wing than it must.
						const yaw = spot[2] ?? 0
						let run = APPROACH_M
						if (Math.cos(yaw) > 0.5) {
							if (spot[0] + reach > wing[0] && spot[0] - reach < wing[1]) run = Math.max(run, spot[0] - wing[0] + reach + 1)
							else if (spot[0] > wing[1]) run = Math.max(2, Math.min(run, spot[0] - reach - wing[1] - 1))
						}
						const pre = [spot[0] - Math.cos(yaw) * run, spot[1] + Math.sin(yaw) * run]
						const under = Math.cos(yaw) > 0.5 && spot[0] + reach > wing[0] && spot[0] - reach < wing[1]
						stand.push([pre[0], side * lane], pre, [spot[0], spot[1]])
						if (drives.size > 600) drives.clear()
						// Its way off again: the same about the stand, backwards, then the road the other way, on the other side of it.
						// From under the wing it drives on forward out from under it instead, away from a pushback.
						// (Where that side passes a jet bridge's foot, as at stand 14, by the way it came, backwards.)
						const near = (line) => line?.some((q, i) => i && bridgeFeet.some((r) => {
							const p = line[i - 1]
							const d = [q[0] - p[0], q[1] - p[1]]
							const k = Math.max(0, Math.min(1, ((r.o[0] - p[0]) * d[0] + (r.o[1] - p[1]) * d[1]) / (d[0] * d[0] + d[1] * d[1] || 1)))
							return Math.hypot(p[0] + d[0] * k - r.o[0], p[1] + d[1] * k - r.o[1]) < r.a + r.b + reach
						}))
						let back = serviceWay([stood.x, stood.y], c, true)
						if (way && near(back) && !near(way)) back = way.slice().reverse()
						const ahead = wing[1] + reach + 2
						const about = under ? [[spot[0], spot[1]], [ahead, spot[1]], [ahead, side * lane], ...stand.slice().reverse().slice(3)] : stand.slice().reverse()
						const off = [...about, ...(back ? back.map((q) => [(q[0] - stood.x) * f[0] + (q[1] - stood.y) * f[1], (q[0] - stood.x) * f[1] - (q[1] - stood.y) * f[0]]) : [pts[0]])]
						const leave = pace(off, { cruise: SERVICE_MS })
						// `run`: its straight run in (m); `leave.run`: how long backing out of it takes (s); `leave.stand`: how long
						// it then takes to the road (s).
						const at = (m) => leave.time[Math.min(leave.time.length - 1, Math.round(m / leave.step))]
						let round = 0
						for (let i = 1; i < about.length; i++) round += Math.hypot(about[i][0] - about[i - 1][0], about[i][1] - about[i - 1][1])
						// (`leave.back`: how far it backs out, m.)
						leave.back = under ? 0 : run
						leave.run = at(leave.back)
						leave.stand = at(round) - leave.run
						drives.set(key, (drive = { ...pace([...pts, ...stand], { cruise: SERVICE_MS }), run, preX: pre[0], leave, depot: way?.[0].join() }))
					}
					// Not yet out while where it would come out is taken, or about to be: it comes out once that has moved on.
					if (due < 1 && !leaving.has(it.id)) {
						const g = facing(drive, 0, SERVICE_AHEAD_M)
						const start = crewRect(kind.crewBox[c], stood, ...along(drive, 0), Math.atan2(-g[1], g[0]))
						// The short access between a depot and the road is shared in
						// both directions. A returning vehicle clears it before the
						// next one sets out. Never recall a truck already on the road.
						const returning = (!hold || hold.queued) && drive.depot && crewLast.some((o) => o.returning === drive.depot)
						// (Nor in the same frame as another from the same depot: VT-IZD's belt loader and bus came out together at
						// one waiting place, each then waiting on the other on top of it for 11 s.)
						if (returning || (drive.depot && leftDepots.has(drive.depot) && !(hold && !hold.queued)) || crewLast.some((o) => !(o.own === it.id && o.c === c) && overlap([start], o.next ? [o.rect, o.next] : [o.rect], -CREW_GAP_M))) {
							holds.set(id, { ...hold, queued: true, lag: (hold?.lag ?? 0) + dtB, rate: 0 })
							return
						}
						if (drive.depot) leftDepots.add(drive.depot)
					}
					// The bus, its stay over, drives off (and is gone at the far end of its way).
					const stay = SERVICE_STAY_S[name] === undefined || due < drive.total ? -1 : due - drive.total - SERVICE_STAY_S[name]
					if (stay >= drive.leave.total && !leaving.get(it.id)?.order.has(c)) return
					crew.push({ name, c, id, hold, due, drive, stay })
				})
				// Leaving: when its pushback is near enough (or it has begun to move), each vehicle on its spot backs out its
				// straight run in, all at once, clear of the aircraft; then they go on along their ways off one after another,
				// each once the one before has reached the road, the furthest back first (a pushback comes that way), but the
				// one under the wing last: it drives out forwards, past where the others wait. One still coming in turns back where
				// it is. With warning enough, the last is gone PUSH_CLEAR_S before the pushback; with less (only the line, a
				// few seconds ahead, tells of most pushbacks) they go at once. One first drawn already on its way out is drawn
				// as far along as it would be.
				// (Behind the wing, the nearest to it first: a pushback brings the wing back over them, that one first.)
				const rear = -0.3 * kind.s.L - Math.max(1.5, 0.1 * kind.s.L)
				const turnOf = (v) => (!v.drive.leave.back ? Infinity : v.drive.preX < rear ? v.drive.preX - rear - 1e6 : v.drive.preX)
				const out = crew.filter((v) => v.due >= v.drive.total).sort((p, q) => turnOf(q) < -1e5 && turnOf(p) < -1e5 ? turnOf(q) - turnOf(p) : turnOf(p) - turnOf(q))
				const backed = Math.max(0, ...out.map((v) => (v.stay > 0 ? 0 : v.drive.leave.run)))
				// Each sets off when the one before it has reached the road (`turn`, s after the leaving began).
				// (The first goes on as soon as it has backed out: it is the one a pushback comes at.)
				let then = backed
				const turns = out.map((v, k) => {
					const t = k ? then : v.drive.leave.run
					if (v.stay <= 0) then = Math.max(then, t) + v.drive.leave.stand + LEAVE_GAP_S
					return t
				})
				const needs = Math.max(0, ...out.map((v, k) => turns[k] + v.drive.leave.total - v.drive.leave.run)) + PUSH_CLEAR_S
				if (crew.length && !leaving.has(it.id) && (!it.serviced || (it.pushIn !== undefined && it.pushIn < needs))) {
					const late = drawnBefore.has(it.id) || it.pushIn === undefined ? 0 : needs - it.pushIn
					const order = new Map(out.map((v, k) => [v.c, { turn: turns[k], r0: Math.max(0, v.stay), prev: out[k - 1]?.c }]))
					for (const v of crew) if (v.due < v.drive.total) order.set(v.c, { back: v.drive.total - v.due })
					leaving.set(it.id, { at: tick - late * 1000, backed, order })
				}
				const going = leaving.get(it.id)
				let still = false
				const rects = []
				// Where each is along its way in (`due`, s of its pace), or along its way off (`off`), or gone.
				const placed = crew.map((v) => {
					const { drive } = v
					const mine = going?.order.get(v.c)
					const a = going ? (tick - going.at) / 1000 - (v.hold?.out ?? 0) : 0
					let off = v.stay
					let back
					if (mine?.back !== undefined) back = mine.back + a
					else if (mine) {
						// (Its turn waits, too, for as long as the one before it has not yet reached the road, held up as it may be.)
						const before = going.order.get(mine.prev)
						if (a >= mine.turn && before && !before.done && crew.some((o) => o.c === mine.prev)) mine.turn = a
						const r = mine.r0 > 0 ? mine.r0 + a : a < drive.leave.run ? a : a < mine.turn ? drive.leave.run : drive.leave.run + a - mine.turn
						off = Math.max(off, r)
						mine.done = off >= drive.leave.run + drive.leave.stand
					}
					return { ...v, off, back, gone: back !== undefined ? back >= drive.total : off >= drive.leave.total }
				})
				for (const v of placed) {
					const { name, c, hold, due, drive, off, back } = v
					// A piece that moves (a belt loader's boom, a catering truck's body) is a part of its own: as it drives
					// until the vehicle has stood a moment, then to where it works. `at`: how long the vehicle has been on its
					// spot (s).
					const travel = TWO_STATE.indexOf(name)
					const show = (mat, at = 0) => {
						if (mat && moved) mat = m3.multiplyMatrices(toOwn, mat)
						kind.part(n, PART.crew + c, mat)
						if (travel >= 0) kind.part(n, PART.travel + travel, mat && boom.copy(mat).multiply(kind.crewMove[c]((at - RAISE_WAIT_S) / RAISE_S, boomTurn)))
						if (mat) amber(kind.crewBeacon[c], mat)
					}
					if (v.gone) {
						show(undefined)
						continue
					}
					still = true
					if (off > 0 || back !== undefined || (hold && hold.rate < 1)) movingNow = true
					const stand = kind.crewAt[c][2] ?? 0
					const turnTo = (way, k) => way + ((((stand - way) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI) * smooth(k)
					let x, z, yaw
					if (off > 0) {
						// Driving off: backing out its straight run as it stood, then turning onto its way.
						const p = drive.leave
						const at = reached(p, off)
						;[x, z] = along(p, at)
						const f = facing(p, at, SERVICE_AHEAD_M)
						yaw = turnTo(Math.atan2(-f[1], f[0]), 1 - Math.max(0, at - p.back) / SERVICE_TURN_M)
					} else {
						// Driving in (or turning back on its way in): facing along its way; over the last metres, straightening up
						// (the shorter way round) to how it stands at work.
						const at = reached(drive, back !== undefined ? drive.total - back : Math.max(0, due))
						;[x, z] = along(drive, at)
						const f = facing(drive, at, SERVICE_AHEAD_M)
						yaw = turnTo(Math.atan2(-f[1], f[0]) + (back !== undefined ? Math.PI : 0), 1 - (drive.length - at) / SERVICE_TURN_M)
					}
					m.makeTranslation(x, 0, z).multiply(m2.makeRotationY(yaw))
					show(m, due - drive.total)
					const rect = crewRect(kind.crewBox[c], stood, x, z, yaw)
					rects.push({ c, standing: due >= drive.total && off <= 0 && back === undefined, rect })
					// (And where it is going: 6 m on along its way, for those it meets to tell who goes first.)
					const path = off > 0 ? [drive.leave, reached(drive.leave, off) + 6] : [drive, back !== undefined ? reached(drive, drive.total - back) - 6 : reached(drive, Math.max(0, due)) + 6]
					const g = facing(path[0], path[1], SERVICE_AHEAD_M)
					const next = crewRect(kind.crewBox[c], stood, ...along(path[0], path[1]), Math.atan2(-g[1], g[0]))
					crewNow.push({ own: it.id, c, key: `${it.id} ${c}`, rect, next, returning: off > 0 || back !== undefined ? drive.depot : undefined, coming: off <= 0 && back === undefined && due < drive.total, standing: off <= 0 && back === undefined && due >= drive.total })
					if (probe) lay(kind.crewBox[c], ...onAircraft(stood, x, z), stood.hdg - yaw / D, { cls: 'crew', kind: name, id: `${it.id} ${name}`, own: it.id, spot: off <= 0 && back === undefined && due >= drive.total })
				}
				// On its way in, each waits short of any other aircraft's way, as road traffic does (traffic.js giveWay), behind
				// those of its turnaround that came before it, and for other turnarounds' vehicles.
				// And for a marshaller still standing out ahead of a nose (VT-IZD's ground power unit, come from a nearer depot,
				// drove through the marshaller at stand 72A).
				const others = !placed.length ? [] : [...crewLast.filter((o) => o.own !== it.id && Math.hypot(o.rect.o[0] - stood.x, o.rect.o[1] - stood.y) < 450), ...bridgeFeet.filter((r) => Math.hypot(r.o[0] - stood.x, r.o[1] - stood.y) < 450), ...marshalSpots.filter((q) => Math.hypot(q[0] - stood.x, q[1] - stood.y) < 450).map((q) => ({ o: q, f: [1, 0], r: [0, 1], a: MARSHAL_CLEAR_M, b: MARSHAL_CLEAR_M }))]
				// On its way off, each waits for other aircraft and for other turnarounds' vehicles.

				for (const v of placed) {
					if (v.gone) continue
					if (v.off > 0 && going?.order.get(v.c)) {
						// (Not for the jet bridges' feet, which may stand there for good: on its way off it would wait for ever.)
						const held = waitFor(v.drive.leave, reached(v.drive.leave, v.off), stood, kind.crewBox[v.c], it.id, { lag: v.hold?.out ?? 0, rate: v.hold?.outRate ?? 1 }, dtB, others.filter((o) => o.key), v.id)
						holds.set(v.id, { ...(v.hold ?? { lag: 0, rate: 1 }), out: held.lag, outRate: held.rate })
					}
					if (v.off > 0 || v.back !== undefined || v.due >= v.drive.total) continue
					// A delay changes progress along the route, never queue priority. If the
					// lead truck stops, a later truck must still wait behind it.
					// And behind one of its turnaround due after it that is ahead of it going its way: it may not drive into it
					// from behind (VT-YBM's ground power unit and bus came round the nose and along the lane beside it into its
					// baggage train, standing there to let them by; positions fixture, 30 Nov 04:29:50). Only one going its way,
					// which, looking only ahead, never waits for it: the two cannot wait on each other.
					const mine = rects.find((o) => o.c === v.c)?.rect
					const sameWay = (o) => {
						if (!mine || o.rect.f[0] * mine.f[0] + o.rect.f[1] * mine.f[1] <= 0.5) return false
						// (Ahead of it along both their ways, so never each ahead of the other.)
						const d = [o.rect.o[0] - mine.o[0], o.rect.o[1] - mine.o[1]]
						return d[0] * mine.f[0] + d[1] * mine.f[1] > 1 && d[0] * o.rect.f[0] + d[1] * o.rect.f[1] > 1
					}
					const ahead = [...rects.filter((o) => o.c !== v.c && (o.standing || SERVICE_DUE_S[o.c] < SERVICE_DUE_S[v.c] || sameWay(o))).map((o) => o.rect), ...others]
					holds.set(v.id, { ...v.hold, queued: false, ...waitFor(v.drive, reached(v.drive, Math.max(0, v.due)), stood, kind.crewBox[v.c], it.id, v.hold, dtB, ahead, v.id) })
				}
				// Gone from its stand with nothing of its turnaround left there: it is forgotten.
				if (!it.serviced && !still && stood) {
					stoodAt.delete(it.id)
					leaving.delete(it.id)
					for (let c = 0; c < CREWS; c++) holds.delete(`${it.id} ${c}`)
				}
				kind.own(n, Math.max(0, 1 - it.z / 900) * (it.ghost ? 0.5 : 1), it.gone ?? 0)

				whole.multiplyMatrices(root, tilt)
				if (it.running)
					for (const p of kind.props) discs.mesh.setMatrixAt(nDiscs++, m.copy(whole).multiply(m2.makeTranslation(p.x, p.z, -p.y)).multiply(m2.makeScale(p.r, p.r, p.r)))
				// Lamps
				for (const lamp of kind.lights) {
					if (!(lit[i] & LAMPS[lamp.kind].on)) continue
					v.copy(lamp.at).applyMatrix4(whole)
					const a = lamps.geometry.attributes
					a.position.setXYZ(nLamps, v.x, v.y, v.z)
					const c = lampColours[lamp.kind]
					a.lampColour.setXYZ(nLamps, c.r, c.g, c.b)
					a.size.setX(nLamps++, Math.max(LAMPS[lamp.kind].size * (night > 0.3 ? 1 : 0.6), (night > 0.3 ? 7 : 4) / s))
				}
				for (const big of [true, false]) {
					if (!(night > 0.3 && it.z < 120 && (big ? it.lit?.landing : it.lit?.taxi))) continue
					pools.mesh.setMatrixAt(nPools++, m.copy(root).multiply(m2.makeTranslation(big ? 70 : 30, -it.z / k + 0.1, 0)).multiply(m2.makeScale(big ? 70 : 34, 1, big ? 40 : 20)))
				}
			})
			crewMoving = movingNow
			crewLast = crewNow
			crewNow = []
			leftDepots = new Set()
			drawnBefore = new Set(items.map((it) => it.id))
			if (stoodAt.size > 600) stoodAt.clear()
			for (const k of kinds.values()) if (k.ready) {
				// Below the scale at which the first vehicle (the tug) shows, the vehicles' triangles are not sent at all.
				k.geometry.setDrawRange(0, s > VEHICLES_FROM ? Infinity : k.geometry.userData.own)
				k.show(k.n)
			}
			pools.mesh.count = nPools
			pools.mesh.instanceMatrix.needsUpdate = true
			discs.mesh.count = nDiscs
			discs.mesh.instanceMatrix.needsUpdate = true
			for (const a of Object.values(lamps.geometry.attributes)) a.needsUpdate = true
			lamps.geometry.setDrawRange(0, nLamps)
			lamps.visible = nLamps > 0

			if (probe) probe.frame = probed
			if (probe && !probe.render) return
			if (moved) {
				for (const sc of [scene, shadowScene, groundScene]) sc.updateMatrixWorld(true)
				moved = false
			}
			sun.updateMatrixWorld()
			sun.target.updateMatrixWorld()
			renderer.info.reset()
			renderer.setRenderTarget(shadowTarget)
			renderer.clear()
			renderer.render(shadowScene, camera)
			renderer.setRenderTarget(null)
			renderer.autoClear = false
			renderer.clear()
			renderer.render(groundScene, camera)
			renderer.render(scene, camera)
			renderer.autoClear = true
			renders++
		},

		/**
		 * Fixes how much of the scene grade the live models take (docs/BLEND.md §3.1), for comparing: 0 none, as they
		 * were; 1 full. With nothing, GRADE_DAY by day running to GRADE_NIGHT by night.
		 */
		grade(k) {
			gradeSet = k === undefined ? undefined : Math.max(0, Math.min(1, k))
			last = ''
		},

		/** Whether baked tiles show under this layer: the static models are then in the tiles, not drawn here. */
		tiled(on) {
			if (on === onTiles) return
			onTiles = on
			dress()
		},

		/**
		 * Whether the shadows are laid on the ground. Off for the bake's mask, which is of what stands on the ground and
		 * was painted by the image model: so the trees and the parked cars and their bays are left out of it too (they
		 * stand where the canopy map and parking.js put them now, not where they were painted: tools/bake/compose.py
		 * takes them from the bake).
		 */
		shadows(on) {
			composite.visible = on
			masking = !on
			last = ''
		},

		/**
		 * Tells the layer where the baked tiles reach: `on(x, y)` is whether they show the ground at map metres x, y.
		 * The trees, houses and lamp posts are made then, those the tiles show apart from the rest. Call it once.
		 */
		baked(on) {
			placeProps(on)
			dress()
		},

		/** What the layer holds and draws, for looking at from the console: kinds built, aircraft shown, draw calls. */
		probe,
		/**
		 * What else the last picture showed, for a click to name (public/shared/cards.js THINGS): [{ kind, from, x, y, z0,
		 * z1, r }], each a post of radius r (m) standing at map (x, y) from height z0 to z1 (m). Worked out when asked, once a
		 * picture: it asks for no frame.
		 */
		things() {
			if (thingsCache) return thingsCache
			const s = shownScale
			const out = []
			const thing = (kind, [x, y], z1, r, more) => out.push({ kind, x, y, z0: 0, z1, r, ...more })
			for (const c of crewLast) thing(SERVICE[c.c], c.rect.o, 3, Math.max(c.rect.a, c.rect.b), { from: 'turnaround' })
			for (const it of shownItems) {
				if (!it.towed) continue
				const sh = shapeOf(it.type, it.cat)
				if (s > 0.25) {
					const bb = boxOf(tugGeometry)
					thing('pushtug', onAircraft(it, 0.2 + (bb.min.x + bb.max.x) / 2, (bb.min.z + bb.max.z) / 2), bb.max.y, Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) / 2)
				}
				if (s > 0.6) for (const side of [-1, 1]) thing('walker', onAircraft(it, sh.mainX - 0.12 * sh.L - sh.noseX, side * (sh.S / 2 + 2)), 1.8, 1)
			}
			for (const p of marshalSpots) thing('marshaller', p, 1.8, 1)
			for (const { v, at } of trafficShown ?? []) if (at.fade > 0.5) thing(v.kind, [at.x, at.y], halfLength(v) > 5 ? 3.2 : 1.6, halfLength(v), { from: 'traffic' })
			for (const { spots } of fire ? [fire] : []) for (const { at } of spots) thing('firetender', at, 3.4, 5)
			// The jet bridges: a post every 4 m along each tunnel and fixed walkway, at floor height.
			if (s > 0.12) {
				const along = (p, q) => {
					const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / 4))
					for (let i = 0; i <= n; i++) thing('bridge', [p[0] + ((q[0] - p[0]) * i) / n, p[1] + ((q[1] - p[1]) * i) / n], BRIDGE.floor + BRIDGE.height, BRIDGE.width / 2 + 1, { z0: BRIDGE.floor })
				}
				for (const d of docks) along(d.pivot, d.cur)
				for (const b of splits) for (let j = 1; j < b.fixed.length; j++) along(b.fixed[j - 1], b.fixed[j])
			}
			return (thingsCache = out)
		},
		stats: () => ({ docked: docks.filter((d) => d.face).length, reaching: docks.filter((d) => Math.hypot(d.cur[0] - d.end[0], d.cur[1] - d.end[1]) > 0.5).length, kinds: [...kinds.values()].filter((k) => k.ready).length, building: queue.length, scenery: [trees, lampPosts, houses].reduce((n, g) => n + g.on.children.length + g.off.children.length, 0), shown: shownCount, calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, renders }),
	}
}

export { shapeOf }
