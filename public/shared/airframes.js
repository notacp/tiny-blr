// Measured airframes: the types seen most at Bengaluru, from the manufacturers' airport-planning documents. Metres,
// on the ground at ramp weight. Only what the documents give is here; the model builder fills the rest from class
// proportions (aircraft3d.js). Types not listed are built from span and length alone (types.js).
//
// Fields:
//   L length, S span, H height to the top of the fin; W and Hf the fuselage's width and height;
//   fin how far the fin rises above the top of the fuselage; tail the tailplane's span;
//   tip the wingtip: { kind: 'sharklet' | 'split' | 'blended' | 'canted' | 'curved' | 'raked' | 'none', h: height };
//   cockpit nose tip to the front of the windscreen (estimated from the drawings);
//   engines, one per side and position: y out from the centreline, lip the intake lip back from the nose,
//     d the nacelle's widest diameter, len its length, clear its height above the ground, ahead how far the lip is
//     ahead of the wing's leading edge at that station (estimated from the drawings);
//   wingRoot the wing's leading edge at the fuselage, back from the nose;
//   noseGear nose tip to nose gear, base nose gear to main gear (wheelbase), track main gear centrelines apart,
//     wheels per main leg; body the 747's body gear: { track, back: how far behind the wing gear };
//   prop { d, blades }; doors the left doors, back from the nose;
//   sweep quarter-chord sweep in degrees: published figures, not given in the planning documents.

export const AIRFRAMES = {
	// Airbus A321 AC, rev 35, Jul 2026: 2-2-0, 2-3-0, 2-7-0, 2-12-0. Engine figures for the PW1100G.
	A21N: {
		L: 44.51, S: 35.8, H: 11.97, W: 3.95, Hf: 4.14, fin: 5.87, tail: 12.45, tip: { kind: 'sharklet', h: 2.43 }, cockpit: 1.6,
		engines: [{ y: 5.75, lip: 15.4, d: 2.67, len: 3.65, clear: 0.46, ahead: 3.4 }],
		noseGear: 5.07, base: 16.9, track: 7.59, wheels: 2, doors: [5.02, 13.84, 24.79, 36.58], sweep: 25,
	},
	// Boeing D6-38A004, 737 MAX ACAP, rev K, Jul 2025: 2.2.2, 2.3.2.
	B38M: {
		L: 39.47, S: 35.92, H: 12.45, W: 3.76, Hf: 4.01, fin: 6.94, tail: 14.35, tip: { kind: 'split', h: 2.92 },
		engines: [{ y: 4.82, lip: 13.0, clear: 0.43 }],
		noseGear: 4.09, base: 15.6, track: 5.72, wheels: 2, doors: [5.03, 16.71, 17.68, 31.88], sweep: 25,
	},
	// Airbus A320 AC, rev 46, Jul 2026: 2-2-0, 2-3-0, 2-7-0, 2-12-0, 7-2-0. Engine figures for the PW1100G.
	A20N: {
		L: 37.57, S: 35.8, H: 11.98, W: 3.95, Hf: 4.14, fin: 5.87, tail: 12.45, tip: { kind: 'sharklet', h: 2.43 }, cockpit: 1.6,
		engines: [{ y: 5.75, lip: 11.14, d: 2.67, len: 3.65, clear: 0.46, ahead: 3.4 }],
		noseGear: 5.07, base: 12.64, track: 7.59, wheels: 2, doors: [5.04, 14.43, 15.28, 29.53], sweep: 25,
	},
	// ATR 72-600 factsheet (ATR does not publish its airport planning manual).
	AT76: {
		L: 27.166, S: 27.05, H: 7.65, tip: { kind: 'none' },
		engines: [{ y: 4.05 }],
		base: 10.77, track: 4.1, prop: { d: 3.93, blades: 6 }, sweep: 3,
	},
	// Boeing D6-58333, 787 ACAP, rev Q, Oct 2025: 2.2.1, 2.3.1. Engine clearance for the GEnx.
	B788: {
		L: 56.72, S: 60.12, H: 16.92, W: 5.77, Hf: 5.94, fin: 9.06, tail: 19.81, tip: { kind: 'raked' },
		engines: [{ y: 9.73, lip: 17.76, clear: 0.74 }],
		noseGear: 5.41, base: 22.78, track: 9.8, wheels: 4, doors: [6.3, 15.32, 32.39, 43.56], sweep: 32.2,
	},
	// Airbus A350 AC, rev 17, Jul 2026: 2-2-0, 2-3-0, 2-7-0, 2-12-0.
	A359: {
		L: 66.61, S: 64.75, H: 17.26, W: 5.96, Hf: 6.09, fin: 9.42, tail: 18.79, tip: { kind: 'curved' }, cockpit: 1.7,
		engines: [{ y: 10.5, lip: 21.97, d: 3.94, len: 6.06, clear: 0.76, ahead: 5.9 }],
		noseGear: 4.63, base: 28.665, track: 10.6, wheels: 4, doors: [6.82, 18.86, 37.93, 52.55], sweep: 31.9,
	},
	// Airbus A320 AC, rev 46, Jul 2026 (sharklet sheets). Engine figures for the CFM56.
	A320: {
		L: 37.57, S: 35.8, H: 12.0, W: 3.95, Hf: 4.14, fin: 5.87, tail: 12.45, tip: { kind: 'sharklet', h: 2.43 }, cockpit: 1.6,
		engines: [{ y: 5.75, lip: 11.19, d: 2.07, len: 4.96, clear: 0.58 }],
		noseGear: 5.07, base: 12.64, track: 7.59, wheels: 2, doors: [5.04, 14.43, 15.28, 29.53], sweep: 25,
	},
	// Boeing D6-58329-2, 777-200LR/-300ER/F ACAP, rev G, Dec 2024: 2.2.2, 2.3.
	B77W: {
		L: 73.86, S: 64.8, H: 18.85, W: 6.2, Hf: 6.2, fin: 10.07, tail: 21.53, tip: { kind: 'raked' },
		engines: [{ y: 9.61, lip: 25.76, clear: 0.73 }], wingRoot: 26.89,
		noseGear: 5.89, base: 31.22, track: 10.97, wheels: 6, doors: [6.74, 17.07, 32.92, 46.46, 59.67], sweep: 31.6,
	},
	// Boeing D6-58325-7, 737NG ACAP, rev C, Oct 2025: 2.2.6 (737-800W), 2.3. The fuselage is the 737 MAX's section.
	B738: {
		L: 39.47, S: 35.79, H: 12.55, W: 3.76, fin: 7.06, tail: 14.35, tip: { kind: 'blended', h: 2.44 },
		engines: [{ y: 4.83, lip: 13.36, clear: 0.48 }],
		noseGear: 4.09, base: 15.6, track: 5.72, wheels: 2, doors: [5.03, 31.88], sweep: 25,
	},
	// Embraer APM-2259, E175 airport planning manual, rev 22, Nov 2024: 2.2, 2.3, 7.1. Winglet version.
	E75L: {
		L: 31.68, S: 26.0, H: 9.86, W: 3.01, Hf: 3.35, tail: 10.0, tip: { kind: 'blended' }, cockpit: 1.7,
		engines: [{ y: 4.05, lip: 10.58, clear: 0.47 }],
		noseGear: 4.13, base: 11.4, track: 5.2, wheels: 2, doors: [4.71, 23.04], sweep: 23.5,
	},
	// Boeing D6-58326-1, 747-400 ACAP, rev F, Dec 2024: 2.2.1, 2.3. Engine lips for the CF6-80C2.
	B744: {
		L: 70.67, S: 64.44, H: 19.51, W: 6.5, tail: 22.17, tip: { kind: 'canted', h: 1.6 },
		engines: [{ y: 11.68, lip: 23.01, clear: 0.71 }, { y: 21.0, lip: 32.16, clear: 1.32 }],
		noseGear: 7.75, base: 25.6, track: 11.0, wheels: 4, body: { track: 3.84, back: 3.07 }, doors: [9.5, 18.8, 30.61, 40.74, 55.14], sweep: 37.5,
	},
	// Airbus A330 AC, rev 34, Dec 2025: 2-2-0 (A330-300), 2-3-0, 2-12-0. Engine figures for the Trent 700.
	A333: {
		L: 63.67, S: 60.3, H: 16.94, W: 5.64, Hf: 5.64, fin: 8.3, tail: 19.4, tip: { kind: 'blended' },
		engines: [{ y: 9.37, lip: 21.28, d: 3.08, len: 7.32, clear: 0.69 }],
		noseGear: 6.67, base: 25.375, track: 10.684, wheels: 4, doors: [5.85, 17.74, 35.96, 50.96], sweep: 30,
	},
}
