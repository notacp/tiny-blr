# Airframes: the models laid over the makers' drawings

Written 12 Dec 2026. The aircraft models (`public/aircraft3d.js`, from the numbers in `public/shared/airframes.js`)
were checked view by view against the three-view drawings in the manufacturers' airport-planning documents, and what
the drawings give was added to `airframes.js` (its `outline` field) for the builder to use. This page says how, how
close the models now come, and where they do not.

The documents are downloaded by hand into `local/planning/` (in `.gitignore`); they are never committed or served.
Only numbers come into the project. The pictures the tools make (`out/aircraft-audit/`, also ignored) show outlines
and silhouettes, never the drawings.

## 1. How

1. **The model's silhouettes** (`node tools/models/silhouette.mjs [--public DIR] [TYPE …]`): each type is built by
   the page's own code and its triangles filled into plan, side and front views, orthographic, **0.02 m a pixel**,
   gear down and flaps in, each pixel labelled with the part seen there (fuselage, fin, wing, tailplane, nacelle,
   wingtip device, gear, fairing). `--public` builds from another copy of `public/` (an earlier commit's).
2. **The drawing's outline** (`tools/models/audit.py`, which needs numpy, Pillow, scipy and PyMuPDF):
   - Airbus A320, A321, A330 pages are vector, and the aircraft is one pale yellow filled path: those paths alone are
     drawn at 10× (1 px ≈ 1.2–1.9 cm at the drawings' scale). The outline is the path itself.
   - Boeing 737NG, 777, 747-400 pages are vector line drawings, the aircraft in one colour and the dimensions in
     another: the aircraft's paths alone are drawn at 10× (1.1–2.6 cm a pixel) and the outside flooded from the view's
     edge; what the flood cannot reach is the aircraft. Error: under one line width, about 2 cm.
   - Boeing 737 MAX and 787 pages, and the A350's, are pictures inside the PDF: dark pixels are lines, the outside is
     flooded as above. Dimension lines that would close a loop with the aircraft, and the ground line, are cut by hand
     (boxes listed per view in the tool), and lines left hanging on the outline are removed by an opening of 2–3 px.
     Error: one pixel and half a line, 4 cm (737 MAX, A350) to 6 cm (787); a few remnants are noted in §3.
3. **Laid over and measured** (`audit.py measure`): the plan view is stretched to the type's length and span and
   centred on the fuselage; the side view to its length, the front view to its span (each at one scale up and
   across). Plan and side are placed by the nose, side and front stand on the lowest tyre. For every point of each
   outline the distance to the nearest point of the other; the largest is the gap (a Hausdorff distance), named from
   the model part nearest it and which edge of it. The drawings' own consistency: the plan's span-to-length scale
   differs by under 1.1 % (A320 family 1.1 %, Boeings under 0.5 %).
4. **Traced into `airframes.js`** (`audit.py points --write`): from the drawing's silhouettes, the fuselage's top,
   belly and half width at stations along it (walked out from the cabin, so the fin, a fairing or the gear in front of
   it are skipped), the wing's leading and trailing edges and top and bottom at stations out to the tip (engines and
   flap-track fairings left out by running medians), the tailplane's edges and its height (a straight line from
   ahead), the fin's edges up from the fuselage, the wingtip device (where it leaves the wing, how high and far out
   its top is, its top's chord from the side), the flap-track fairings' positions and reach, the wing-to-body fairing's
   lowest line, the tyres' radii and each nacelle's lip, diameter, fan cowl length and lowest point. Points are kept
   to within 1.5 of the drawing's own pixels, or 5 cm. The builder uses them where they are there and class
   proportions where not: its wing, tailplane and fin are lofted through the traced sections, its fuselage through the
   traced stations. The documents' own engine figures come before the traced ones, except a document's nacelle length
   well over the drawing's fan cowl (it includes the core).

Rerun everything: `node tools/models/silhouette.mjs --out out/aircraft-audit/after/model`, then
`python3 tools/models/audit.py measure --model out/aircraft-audit/after/model --out out/aircraft-audit/after`, and
`audit.py sheet --before DIR --after DIR A20N B38M A21N AT76` for the sheets.

## 2. Two figures checked

- **A359 length: 66.80 m.** Airbus A350 AC rev 17 (Jul 01/26), 2-2-0, figure 2-2-0-991-001-A01: sheet 2 (plan,
  2-2-0 page 3) gives 66.80 m from the nose to the tailplane's tips, the aircraft's aftmost point; sheet 1 (side view,
  page 2) gives 66.61 m, which ends at the fin's tip. `airframes.js` had 66.61; now 66.80.
- **B38M length: 39.47 m.** Boeing D6-38A004 rev K (Jul 2025), §2.2.2 "General Dimensions: Model 737-8 / -8-200 /
  BBJ MAX 8", page 2-10: 129 ft 6 in (39.47 m) overall in the plan view; the side view's 128 ft 4 in (39.12 m) is
  measured to a different point. 39.52 m appears nowhere in the document. `airframes.js` is right as it was.

## 3. The gaps, before and after

Largest gap between the outlines, metres, and where. "Without the gear": the same, leaving out points near a landing
gear leg (the model's gear is struts and wheels; the drawings have doors, braces and bogie detail).

| Type | View | Before | After | After, without the gear |
|---|---|---|---|---|
| A20N | plan | 1.23, tailplane leading edge | 0.33, wingtip device | 0.33, wingtip device |
| A20N | side | 1.21, tail cone | 0.48, landing gear | 0.29, nacelle |
| A20N | front | 0.72, wingtip | 0.62, landing gear | 0.49, wing-to-body fairing |
| B38M | plan | 1.76, tail cone | 0.37, wing-to-body fairing | 0.37, wing-to-body fairing |
| B38M | side | 1.10, tail cone | 0.36, landing gear | 0.34, nacelle |
| B38M | front | 1.18, tailplane | 0.80, landing gear | 0.78, wingtip device |
| A21N | plan | 2.36, tailplane leading edge | 0.32, wingtip device | 0.32, wingtip device |
| A21N | side | 1.33, fin tip | 0.52, landing gear | 0.46, nacelle |
| A21N | front | 0.74, wingtip | 0.60, landing gear | 0.51, wing |
| A320 | plan | 1.57, wing trailing edge | 0.44, nacelle | 0.44, nacelle |
| A320 | side | 1.22, tail cone | 0.59, nacelle | 0.59, nacelle |
| A320 | front | 0.71, wingtip | 0.64, landing gear | 0.49, wing-to-body fairing |
| B738 | plan | 2.08, fin | 0.48, fin | 0.48, fin |
| B738 | side | 1.56, fin trailing edge | 0.49, tailplane | 0.49, tailplane |
| B738 | front | 1.04, tailplane | 0.92, landing gear | 0.46, fuselage |
| B77W | plan | 4.32, tailplane tip | 0.48, tailplane trailing edge | 0.48, tailplane trailing edge |
| B77W | side | 2.83, fin leading edge | 0.80, landing gear | 0.50, nacelle |
| B77W | front | 1.88, landing gear | 1.85, landing gear | 0.87, nacelle |
| B788 | plan | 3.74, wing trailing edge | 1.13, wing trailing edge | 1.13, wing trailing edge |
| B788 | side | 2.74, tail cone | 1.22, landing gear | 0.63, main wheels (named "nose") |
| B788 | front | 2.08, wingtip | 0.91, wing | 0.91, wing |
| A333 | plan | 3.57, tailplane leading edge | 0.54, wingtip device | 0.54, wingtip device |
| A333 | side | 2.82, wingtip device | 1.04, landing gear | 0.63, nacelle |
| A333 | front | 3.01, wingtip device | 0.85, wing-to-body fairing | 0.85, wing-to-body fairing |
| B744 | plan | 4.43, wing trailing edge | 0.86, wingtip device | 0.86, wingtip device |
| B744 | side | 2.06, tail cone | 1.17, landing gear | 0.87, tail cone |
| B744 | front | 2.12, nacelle | 1.82, landing gear | 0.80, nacelle |
| A359 | plan | 4.08, tailplane trailing edge | 1.12, fin | 1.12, fin |
| A359 | side | 2.97, tail cone | 0.74, fuselage crown | 0.74, fuselage crown |
| A359 | front | 2.37, wingtip device | 0.98, landing gear | 0.87, wing |

**Not within 0.3 m, and why** (no view of any type is within 0.3 m once the gear is counted):

- **Landing gear, every type, 0.4–1.9 m.** The model's gear is a strut, a brace and wheels; the drawings show doors,
  drag braces, torque links and bogie beams, and the 777's six-wheel bogies. Matching them is a new gear model, not
  numbers.
- **Nacelles, 0.3–0.9 m.** The model's nacelle is a straight body of revolution on a level axis; the real ones droop,
  their lower lip is flattened (737) and their core cowls and pylons differ by engine. The 777's, 747's and A320ceo's
  lowest points in the documents' figures and in the drawings also disagree by up to 0.3 m.
- **Wing-to-body fairing and the wing's root seen from ahead, 0.5–0.9 m.** The model's fairing is an ellipse under a
  round fuselage; the drawings' bellies are flat and wide, and the gear bays' doors hang below the wing root.
- **Wingtip devices, 0.3–0.9 m** (A320 family 0.32–0.34, 737 MAX 0.78 from ahead, 747 0.86, A330 0.54): the model's
  blade is two sections; the real ones curve, and the 737 MAX's lower blade is a separate fin.
- **Drawing remnants**: the 787's upper wingtip keeps a short dimension line (1.13 m in plan; the lower tip, without
  it, is within 0.3 m); the A350 plan loses its fin's thin tip behind the tail cone to the opening (1.12 m "fin").
- **Fuselage cross-section**: the model's sections are ellipses; the A350's crown in the side view (0.74 m) and the 747's
  tail cone (0.87 m) are where a station's top and width do not make the real section.

The first four types' sheets, each view before and after: `out/aircraft-audit/sheet-A20N.png`, `sheet-B38M.png`,
`sheet-A21N.png`, `sheet-AT76.png`.

**Draw calls and triangles** (`tiny.models.stats()` through `tools/harness/shot.mjs`, recorded traffic at 3700 s,
the HEAD copy and this tree served side by side; budget from `docs/SMOOTHNESS.md` §3.4):

| View | Before | After | Budget |
|---|---|---|---|
| Opening view (14 aircraft shown) | 82 calls, 742 k triangles | 82 calls, 797 k | under 150, under 1 M |
| Apron, 4 px/m (`--at 560,430,4`) | 55 calls, 532 k | 55 calls, 550 k | under 60 calls |
| Widebody stands, 5 px/m (`--at 1730,190,5`) | 29 calls, 298 k | 28 calls, 312 k | |

`tools/harness/perf.mjs` (software GL, calls counted, not rasterised): 79.7 → 80.1 calls a render in the wide phases,
72.1 → 73.7 close; frame times there are the loaded machine's, not comparable. A model's triangles: A20N 4,740 →
5,524, B38M 4,772 → 5,252, A21N 4,740 → 6,292, A359 4,964 → 7,428, B744 6,828 → 9,556, B788 5,012 → 6,108 (the
traced wing, fin and tailplane carry more sections; one draw call a model as before).

## 3b. Second round, 12 Dec 2026: target 0.5 m in plan and side, gear excluded

What changed in the tracing (`tools/models/audit.py`) and the builder (`public/aircraft3d.js`):

- **Drawing remnants cleaned.** The 787-8's upper wingtip kept a dimension line and the page's frame: the view now
  starts below the frame and the lines are cut clear of the wingtip. The A350-900 plan lost its fin's thin tip behind
  the tail cone to the opening: the opening is now 1 px there. Pinholes between two parts (of the model or the
  drawing) no longer count as outlines.
- **Wingtip devices traced as blades.** Level by level from where the device leaves the wing to its top: how far out
  it is (the front view), its leading and trailing edges (the side view where it shows above the fuselage, else the
  plan row that far out, since a blade leans out). The builder lofts the blade through those sections, so it curves
  and tapers as drawn: A20N, A320 and A21N sharklets, the 737 MAX's upper blade (its lower blade stays two sections),
  737-800/-900/-700 blended winglets, the A330 winglet, the 747-400 canted winglet. The 787, 777 and A350 tips are
  part of the traced wing (raked or curved, no separate device).
- **Tail cones.** A blunt cone ends where its width in plan drops at once (a fin seen from above may run past it);
  where the side view stops seeing the cone well before the plan's end (the 747-400's views differ by 1.3 m), it ends
  there. The fin is traced down to the aft fuselage's own top (lower than the cabin's on a 747).
- **Nacelles.** Their lowest point is taken in the side view from what hangs below the belly within a few metres of
  the lip; position, width and height come from the drawing, length from the documents unless theirs includes the
  core cowl.
- Landing gear, for the "without the gear" figures, is now every point near a leg below the belly (bogies 2.2 m
  either way).

**Largest gap without the gear, metres: 9abd346 → now (all measured with the tool as it now is).**

| Type | Plan | Side | Front |
|---|---|---|---|
| A20N | 0.33 → 0.29, wing-to-body fairing | 0.29 → 0.29, nacelle | 0.49 → 0.49, wing-to-body fairing |
| B38M | 0.37 → 0.37, wing-to-body fairing | 0.34 → 0.33, tail cone | 0.78 → 0.78, wingtip device |
| A21N | 0.32 → 0.27, wing-to-body fairing | 0.46 → 0.45, nacelle | 0.55 → 0.75, nacelle |
| A320 | 0.44 → 0.40, nacelle | 0.59 → 0.29, nacelle | 0.49 → 0.49, wing-to-body fairing |
| B738 | 0.48 → 0.45, nacelle | 0.49 → 0.49, tailplane | 0.46 → 0.46, fuselage |
| B77W | 0.48 → 0.48, tailplane trailing edge | 0.50 → 0.36, fin trailing edge | 0.79 → 0.79, wing |
| B788 | 1.01 → 0.35, wing-to-body fairing | 0.42 → 0.42, fin trailing edge | 0.91 → 0.91, wing |
| A333 | 0.54 → 0.43, wing-to-body fairing | 0.63 → 0.54, nacelle | 0.85 → 0.92, wing-to-body fairing |
| B744 | 0.86 → 0.54, wingtip device | 0.87 → 0.56, tailplane | 1.02 → 0.68, nacelle |
| A359 | 0.39 → 0.50, tailplane trailing edge | 0.74 → 0.74, fuselage crown | 0.86 → 0.86, wing |

**The next types, added: class proportions → traced.**

| Type | Drawing | Plan | Side | Front |
|---|---|---|---|---|
| B77L | 777F, D6-58329-2 §2.2.3 (vector) | 4.98 → 0.52, tailplane trailing edge | 2.78 → 0.98, tail cone | 3.61 → 0.79, wing |
| A332 | A330-200 AC 2-2-0 sheets 2-3 (vector) | 4.87 → 0.43, wing-to-body fairing | 2.44 → 0.30, nacelle | 3.31 → 0.89, fairing |
| A321 | A321-200 sharklet, AC 2-2-0 sheets 3-4 (vector) | 2.38 → 0.41, nacelle | 1.59 → 0.41, nacelle | 3.02 → 0.50, wing |
| B752 | 757-200, D6-58327 §2.2.1 (vector) | 2.24 → 0.54, nacelle | 1.75 → 0.39, nacelle | 2.03 → 0.59, fairing |
| B772 | 777-200, D6-58329 §2.2.1 (vector) | 4.29 → 0.48, tailplane trailing edge | 2.76 → 0.38, fin trailing edge | 2.97 → 0.70, wing |
| B789 | 787-9, D6-58333 §2.2.2 (picture) | 3.36 → 0.76, wingtip | 3.15 → 0.42, tail cone | 2.51 → 0.63, fairing |
| A35K | A350-1000 AC 2-2-0 pages 4-5 (picture) | 4.71 → 0.44, fin | 4.47 → 1.38, nacelle | 3.34 → 0.83, wing |
| B739 | 737-900W, D6-58325-7 §2.2.8 (vector) | 2.73 → 0.46, nacelle | 1.35 → 0.35, tailplane | 2.06 → 0.47, tailplane |
| B737 | 737-700W, D6-58325-7 §2.2.4 (vector) | 3.00 → 0.46, nacelle | 2.62 → 0.38, tailplane | 2.66 → 0.48, tailplane |
| B763 | 767-300F, D6-58328 §2.2.3 (vector) | 2.82 → 0.76, nacelle | 2.30 → 0.76, tailplane | 4.27 → 0.94, nacelle |
| B748 | 747-8F, D6-58326-3 §2.2.1 (picture) | dimensions only, not traced | | |

**Draw calls and triangles, 9abd346 → now** (`models.stats()` through `tools/harness/shot.mjs`, fixture recording at
3700 s): opening view 82 → 82 calls, 797 k → 802 k triangles; apron at 4 px/m 55 → 55 calls, 550 k → 551 k;
widebody stands at 5 px/m 27 → 28 calls, 312 k → 313 k. Still one draw call a model. A model's triangles: the A320
family 5,580–6,348 (A20N 5,708), B744 9,956, A359 7,828, the new types 4,876 (B737) to 7,804 (A35K).

**Not within 0.5 m in plan or side, and why:**

- **A35K side 1.38, nacelle:** the A350-1000's side sheet and plan sheet put the intake lip 1.1 m apart (the plan's
  lip at 24.6 m from the nose, the side's near the document's 25.78 m); the model follows the plan.
- **B77L side 0.98, tail cone; B763 side 0.76, tailplane:** where the tailplane crosses the tail cone in the side
  view the cone's own top and bottom cannot be seen, and the traced cone ends in a stub the drawing does not have.
- **B789 plan 0.76, wingtip:** a dimension line left on the 787-9's upper wingtip; the lower one is within 0.5 m.
- **B763 plan 0.76, B752 plan 0.54, nacelle:** the model's core cowl behind the fan cowl is wider than the drawings'
  in plan (a level body of revolution; no new nacelle model).
- **A359 side 0.74, fuselage crown:** the A350's curved wingtip, seen above the fuselage in the side view, rises
  further aft than the model's last wing station.
- **B744 plan 0.54 (winglet) and side 0.56 (tailplane), A333 side 0.54 (nacelle), B77L plan 0.52 (tailplane
  trailing edge):** just over, from the winglet's top, the tailplane's tip and the nacelle's drooped lip.
- **B748:** its page is a 974 × 1281 scan (about 0.1 m a pixel) under a grid as dark as the drawing; taking the grid
  out breaks the outlines in too many places to trace reliably. Its measured dimensions are in `airframes.js`; its
  shape is drawn by class proportions from them.
- Front views are reported, not a target: the wing-to-body fairing, gear-bay doors and nacelles from ahead differ by
  up to 0.9 m (B763 nacelles 0.94).

## 4. Types without a drawing here

- **AT76**: ATR publishes no airport planning manual on its site (its AC document is for customers, through ATRnavX);
  the 72-600 brochure has no three-view. Its model is as it was.
- **E75L**: Embraer's airport planning manuals are on flyembraer.com, which refuses automated downloads; not fetched.

Of the types below, B77L, A332, A321, B752, B772, B789, A35K, B739, B737 and B763 are now measured and traced
(§3b), B748 measured only.

Other types seen at Bengaluru (distinct aircraft in `tools/fixtures/*.ndjson` and `data/positions.ndjson`, most seen
first) and their documents:

| Type | Seen | Document | URL |
|---|---|---|---|
| B77L | 8 | Boeing D6-58329-2, 777-200LR/-300ER/-Freighter ACAP, rev G, Dec 2024 | boeing.com/content/dam/boeing/v2/airports/acaps/777-200LR-300ER-F_Rev_G.pdf |
| AN32 | 5 | none public | |
| A332 | 5 | Airbus A330 AC, rev 35, Dec 01/26 (A330-200 sheets) | mediaassets.airbus.com/pm_38_947_947445-4pkcw1ooov.pdf?fileName=ac-a330-dec-2026.pdf |
| D228 | 4 | none public | |
| A321 | 4 | Airbus A321 AC, rev 35, Jul 01/26 | mediaassets.airbus.com/pm_38_916_916230-7u6neg4lfg.pdf?fileName=aca32101-jul-2026.pdf |
| B752 | 3 | Boeing D6-58327, 757-200/-300 ACAP, rev H, Dec 2024 | boeing.com/content/dam/boeing/v2/airports/acaps/757_Rev_H.pdf |
| GL7T | 3 | none public (Bombardier publishes its regional aircraft's, not the Globals') | |
| B772 | 3 | Boeing D6-58329, 777-200/-200ER/-300 ACAP, rev E, Dec 2024 | boeing.com/content/dam/boeing/v2/airports/acaps/777-200-200ER-300_Rev_E.pdf |
| H25B | 3 | none public | |
| E50P | 2 | Embraer (flyembraer.com), not fetched | flyembraer.com |
| B789 | 2 | Boeing D6-58333, 787 ACAP, rev Q, Oct 2025 (§2.2.2) | boeing.com/content/dam/boeing/v2/airports/acaps/787_ACAP_Rev_Q.pdf |
| F2TH | 2 | none public | |
| E35L | 2 | Embraer (flyembraer.com), not fetched | flyembraer.com |
| B748 | 2 | Boeing D6-58326-3, 747-8 ACAP, rev E, Jan 2026 | boeing.com/content/dam/boeing/v2/airports/acaps/747-8_Rev_E.pdf |
| GLEX, GL5T, CL60, CL35 | 2, 2, 2, 1 | none public | |
| A35K | 1 | Airbus A350 AC, rev 17, Jul 01/26 (A350-1000 sheets) | mediaassets.airbus.com/pm_38_916_916746-gxtwm2qvq4.pdf?fileName=a350-aircraft-characteristics-airport-and-maintenance-planning.pdf |
| E75S, E170 | 1, 1 | Embraer APM-2259 / E170 APM (flyembraer.com), not fetched | flyembraer.com |
| B732 | 1 | Boeing D6-58325-6, 737-100 through -500 ACAP, rev E, Nov 2023 | boeing.com/content/dam/boeing/v2/airports/acaps/737CL_REV_E.pdf |
| B737, B739 | 1, 1 | Boeing D6-58325-7, 737 ACAP (-600/-700/-800/-900), rev C, Oct 2025 | boeing.com/content/dam/boeing/v2/airports/acaps/737NG_REV_C.pdf |
| B763 | 1 | Boeing D6-58328, 767 ACAP, rev K, Dec 2024 | boeing.com/content/dam/boeing/v2/airports/acaps/767_REV_K.pdf |
| ALH, G280, A748, HT40, DRON, GA5C, IL76, C56X, C30J, C25A, P180, B429, T206, H160 | 1–2 | none public | |

## 5. Sources

Downloaded 11 and 12 Dec 2026 from the makers' sites into `local/planning/`:

- Airbus A320 Aircraft Characteristics – Airport and Maintenance Planning, rev 46, Jul 01/26:
  https://mediaassets.airbus.com/pm_38_916_916266-iujedqawwy.pdf?fileName=aca32001-jul-2026-2.pdf
- Airbus A321 AC, rev 35, Jul 01/26: https://mediaassets.airbus.com/pm_38_916_916230-7u6neg4lfg.pdf?fileName=aca32101-jul-2026.pdf
- Airbus A330 AC, rev 35, Dec 01/26: https://mediaassets.airbus.com/pm_38_947_947445-4pkcw1ooov.pdf?fileName=ac-a330-dec-2026.pdf
- Airbus A350 AC, rev 17, Jul 01/26: https://mediaassets.airbus.com/pm_38_916_916746-gxtwm2qvq4.pdf?fileName=a350-aircraft-characteristics-airport-and-maintenance-planning.pdf
- Boeing D6-38A004, 737 MAX ACAP, rev K, Jul 2025: https://www.boeing.com/content/dam/boeing/v2/airports/acaps/737MAX_RevK.pdf
- Boeing D6-58325-7, 737 (NG) ACAP, rev C, Oct 2025: https://www.boeing.com/content/dam/boeing/v2/airports/acaps/737NG_REV_C.pdf
- Boeing D6-58333, 787 ACAP, rev Q, Oct 2025: https://www.boeing.com/content/dam/boeing/v2/airports/acaps/787_ACAP_Rev_Q.pdf
- Boeing D6-58329-2, 777-200LR/-300ER/-F ACAP, rev G, Dec 2024: https://www.boeing.com/content/dam/boeing/v2/airports/acaps/777-200LR-300ER-F_Rev_G.pdf
- Boeing D6-58326-1, 747-400 ACAP, rev F, Dec 2024: https://www.boeing.com/content/dam/boeing/v2/airports/acaps/747-400_Rev_F.pdf
- Boeing D6-58327, 757-200/-300 ACAP, rev H, Dec 2024: https://www.boeing.com/content/dam/boeing/v2/airports/acaps/757_Rev_H.pdf
- Boeing D6-58329, 777-200/-200ER/-300 ACAP, rev E, Dec 2024: https://www.boeing.com/content/dam/boeing/v2/airports/acaps/777-200-200ER-300_Rev_E.pdf
- Boeing D6-58326-3, 747-8 ACAP, rev E, Jan 2026: https://www.boeing.com/content/dam/boeing/v2/airports/acaps/747-8_Rev_E.pdf
- Boeing D6-58328, 767 ACAP, rev K, Dec 2024: https://www.boeing.com/content/dam/boeing/v2/airports/acaps/767_REV_K.pdf
- (The A330-200, A321-200, A350-1000, 777F, 787-9, 737-900W and 737-700W drawings are in the documents above.)
- ATR 72-600 brochure (2 pages, Nov 2026): https://www.atr-aircraft.com/wp-content/uploads/2026/11/260611-Digital-72_600Brochure-3.pdf (no three-view)

The figures each type uses are cited beside it in `airframes.js`.

## 6. One size for everything (12 Dec 2026)

The server (stands, footprints, queueing), `tools/replay.mjs` and the page (footprints, separation, the drawn model,
its wheels) read an aircraft's size from one function, `size(type, category)` in `public/shared/types.js`: span,
length, nose tip to nose wheel and wheelbase, measured from `airframes.js` where the type is there, from `DIMS` (now
only the types not measured; a type is in one table, never both) or the ADS-B category otherwise, gear by class
proportions where nothing gives it. `dims()` is that function's span and length.

Before, sizes were read in these places, not always alike:

- `public/shared/types.js` `dims()` (DIMS, then the category): `public/shared/footprint.js`, `src/world.mjs`
  (widebody test, turnaround time, the stand letter's span check, the queue spacing), `public/plane.js`,
  `tools/replay.mjs`. DIMS disagreed with `airframes.js` by a few centimetres for most measured types and by 2.7 m for
  the E175's span (28.7 m, the E190's; the E175 with winglets spans 26.0 m).
- `public/aircraft3d.js` `shapeOf()`: `airframes.js`'s span and length, else `dims()`; its own nose-wheel and
  wheelbase proportions (`models.js` takes its sizes from here).
- `public/shared/footprint.js`: the nose 12 % of the length ahead of the nose wheel, for every type.
- `public/plane.js`: its own nose wheel (13 %) and wheelbase (34 %, 40 % turboprops); `wheelbase()` used
  `airframes.js` first, else these.
- `tools/replay.mjs`: the wheelbase 34 % of the length, for every type.

Now all of them go through `size()`; `src/world.mjs` exports `fitsLetter(letter, type, cat)` for the stand letter
check. `test/sizes.mjs` checks, for every type in both tables and every category: the footprint's length, span and
nose; the stand letter; the drawn model's span, length, nose wheel and wheelbase, and that its overall extent is
within 0.25 m of the table's.

Three kinds of untraced model were drawn bigger than their table and now are not (no traced shape changed): a
wingtip device leaning out past the wing's tip (the wing now stops short by its lean: A19N, B39M, A339, A343, E290,
E295, E75L, the business jets; up to 1.5 m of span too much before), a swept T-tail reaching behind the tail
(moved forward: the CRJs and business jets, up to 1.3 m of length), and a nose propeller's spinner ahead of the nose
(C208, PC12, HT40; 0.4 m).

## 7. Paint, doors, windows and the cockpit's glazing (15 Dec 2026)

The owner asked for the aircraft to be painted as the real ones are, and said the cockpits looked wrong (two dark
wedges with stripes across the nose). What changed, all in `public/aircraft3d.js` (`liveryTexture`), `types.js`
(the airlines) and `airframes.js` (each type's `detail`):

- **Everything on the fuselage is now placed as a side view has it**, in metres back from the nose and up from the
  ground, and carried onto the fuselage's own surface through the sections it is lofted through. Before, the paint
  was laid out in the texture's own terms (a share of the way round), which is why windows, doors and glazing sat
  wrong wherever the fuselage tapers.
- **Doors and cabin windows from the makers' drawings** (`tools/models/details.py`, which reads the same side views
  as `audit.py` and lays them over the aircraft the same way): the vector pages draw every door, exit and window.
  Traced into `detail` for A20N, A320, A21N, A321, A332, A333, B737, B738, B739, B752, B763, B772, B77L, B77W, B744
  (the 747's two decks are two rows). Where the wing stands in front of the windows in the drawing, the row is
  carried through at its own pitch. The 737NG sheets draw no cabin windows and the picture pages (737 MAX, 787, A350)
  cannot be read this way: those get a row at 0.53 m between their doors; B38M takes the B738's doors, lifted to its
  own cabin. A door wholly below the windows is a hold door and is painted on the right side only.
- **The cockpit's panes, by family** (`GLASS`): A320, 737, 757/767, 777, 787, 747, A330/A340, A350 (with its black
  surround). Corners are the drawing's own where the drawing has them (`details.py TYPE nose` prints the lines;
  `details.py TYPE picture out.png` shows a picture page under a metre grid). Boeing's general-dimension sheets leave
  out the windscreen and sometimes the third window: those panes are set between the drawn ones and the nose's slope,
  checked against photographs. A pane's height becomes an angle round its own drawing's fuselage, so it lies the same
  way round a sister type. Any other type (ATR, E-jets, business jets) takes the A320's, sized by its fuselage: not
  measured.
- **The four airlines that are 82 % of the traffic**, from photographs of the real aircraft (looked at for where
  each colour begins and ends; nothing traced): IndiGo's dark belly rising to the fin under a pale blue band, and its
  three-colour fin; Air India's red tail cone behind gold and purple bands, red flash over the wing and banded fin;
  Air India Express's turquoise rear fuselage, orange tail cone and patterned fin; Akasa's orange sweep across the
  rear fuselage behind a purple band. Titles are at the real place and size, in a plain face.
  **No logo or wordmark is drawn**: the dotted aircraft and the arched frame that stood on two fins are gone from
  those two airlines.
- Every other airline: the fuselage no longer takes a wedge of the fin's colour over the tail (most real ones are
  white there); `sweep: [crown, keel]` in `types.js` puts one back where an airline has it.

- **One band of glass, as Tiny SFO's reads** (the owner pointed at it; its look was studied on the live page, nothing
  of it copied). Its cockpit is one compact dark visor over the nose with hairline posts. Ours had each pane
  outlined in the body's colour, which with the gaps between panes broke the glazing into dashes at map scale. Now
  the panes are joined into one dark band and only a 3 cm post is drawn between each pane and the next and down the
  middle of the windscreen. The panes stay where the drawings put them.
- The dark line along the top of every fuselage is gone: the texture's smoothing was taking in the empty canvas past
  the band's edge; the crown's first rows are now repeated there.

- **Second round, against photographs and published colours** (`types.js`):
  - Colours. Air India's red, gold and aubergine and IndiGo's pale blue are sampled from sunlit photographs; Air India
    Express's orange (#FF6423) and Akasa's (#FF6300) are the published brand values (brandcolorcode.com: a third
    party's listing, not the airlines' own). Akasa's published purple (#5C0FD9) is far bluer than its paint in every
    photograph, so the paint's (#4b2e91) is used. Hazy or backlit photographs give dull colours: only sunlit ones
    were sampled.
  - Air India's cowls have gold intake lips (`lip`). Air India Express's name is painted as the aircraft has it, a
    small "AIR INDIA" over a large "express". A title now begins behind the first cabin door.
  - **The ATR** (7 % of all movements, IndiGo's and Fly91's): its own glazing (`GLASS.ATR`, from photographs: ATR
    publishes no drawing), and IndiGo's scheme as its ATRs carry it (white nose, the blue beginning under the title).
  - **Fly91's ICAO code is GOA**, not FLG as the table had it: its aircraft were painted plain grey and their cards
    had no airline. `src/world.mjs` tested for `FLG` too when it guesses a flight's terminal; with the owner's yes
    it now tests for `GOA` (`tools/replay.mjs` is unchanged by it: the same figures before and after).
  - Other airlines seen at Bengaluru, each checked against one photograph for where its colours sit: Star Air, Blue
    Dart, Singapore, Emirates, Qantas, Oman Air, UPS (added), Thai, Etihad, Ethiopian, Air France, British Airways,
    Lufthansa, KLM, FedEx. New in an airline's entry: `fin`, `finBands`, `cheat`, `sweeps`, `bellyAt`, `line`.
    Approximations, not copies: bands and blocks of the right colours in the right places.
  - **Third round.** The rest of the table against a photograph each: SpiceJet, Alliance Air, Qatar, Cathay Pacific,
    Malaysia, Gulf Air, Kuwait, SriLankan, Air Arabia, Scoot, Batik Air, VietJet, Thai AirAsia, Japan Airlines,
    Turkish. From memory only (no usable photograph found on Wikimedia Commons): flydubai, Virgin Atlantic, Saudia.
    Several of the photographs found were special schemes (Gulf Air, Turkish, VietJet): the standard scheme is
    painted, as remembered.
  - India's flag where the four main airlines paint it (`flag`). Air India's sharklets are gold on the face a
    photograph shows (the outboard one; the inboard is painted the same, unseen). Akasa's lower winglet blade is
    purple (`wingletLow`). Air India Express's turquoise is a band behind the rear door, not the whole rear fuselage.
  - **Seen at the airport** (the real map and its tiles, the fixture recording at 4500 s, old paint and new side by
    side at 4, 5, 8, 16 and 22 px/m and once by night: `docs/reference/liveries-airport-before-after.jpg`). Draw
    calls and triangles are the same before and after in every view (the opening view 79 calls and 987,464 triangles
    both ways: close to the 1 M budget, and not from this work).
    - What reads from above: the cockpit's band, the fins and tail cones, the cowls, and a side-on aircraft's whole
      side (the 747 on stand 119).
    - **Titles on aircraft parked nose-in read worse than before.** The view is from the south and the Terminal 1
      stands point north and south, so only the roof and a sliver of each side is seen; a title where the real
      aircraft has it (across the windows) is squeezed to about a quarter of its height there, where the old one near
      the roof read plainly. The owner was shown both and chose the real place (15 Dec 2026). To raise them again:
      each airline's `titleZ` in `types.js`.
  - Winglets of two colours (`wingletIn`: a skin 1.5 cm proud of the blade's inboard face). Of the four main
    airlines only Air India's differ: gold outboard, red inboard (one photograph of each face). IndiGo's, Akasa's
    upper blades and Air India Express's are one colour on both faces.
  - Left out for good, having seen the airport: registrations and lettering on cowls. A registration is 0.3 m tall,
    2 to 7 pixels at the closest zooms, and would need a texture for each aircraft where a kind now shares one.
  - Sheet, every airline in the table: `docs/reference/liveries-airlines.jpg`.

Checks: `npm test` ok (IndiGo keeps its blue `#1b2a8a`, which `test/cards.mjs` pins). A model still builds in 10 to 15 ms (texture included) and is one draw call; the
texture is the size it was (2048 × 1024). Before and after: `docs/reference/liveries-before-after.jpg`.

Not done: registrations (a texture is shared by every aircraft of a kind), the ATR's own glazing, a nacelle's
lettering, winglets coloured differently inside and out.
