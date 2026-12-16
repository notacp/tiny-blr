# Tiny BLR

A small live model of Kempegowda International Airport, Bengaluru: real flights landing, taxiing to their stands and
leaving again, on a map drawn from OpenStreetMap.

## Run it

    npm start

then open http://localhost:8787. There is nothing to install: it needs only Node 20 or newer.

The first start downloads the airfield from OpenStreetMap and keeps it in `data/airport.json`. The server asks its
sources only while a page is open, and restarts itself when its code changes.

## Where the data comes from

| What | Source | How often |
|---|---|---|
| Aircraft positions within 40 nm | adsb.fi, and adsb.lol (hears far more at BLR) within its daily quota (500, or 1,000 with a free key in .env as ADSB_LOL_KEY) | adsb.fi every 6 s; adsb.lol about every 10–30 s while the field is busy, 1.5–3 min while it is still |
| Where each callsign flies | Virtual Radar Server standing data (CC0), via vrs-standing-data.adsb.lol | once per callsign |
| Who each aircraft is (model, operator, year built) | Virtual Radar Server standing data (CC0), on GitHub | once per transponder prefix a week |
| Gates and the airport's milestones | the airport website's flight feed: **off**, see below | every 60 s |
| Weather | aviationweather.gov METAR for VOBL | every 10 min |
| BMTC's buses' positions | BMTC, as republished by reclaim.city (no licence stated), cut to the map's box | every 60 s (never closer than 30 s), while the page is open |
| Which buses are the airport service (Vayu Vajra) | BMTC's static GTFS via reclaim's India_GTFS, from Vonter/bmtc-gtfs (ODbL) | by hand: `node tools/data/bmtc-routes.mjs --fresh` |
| Map | OpenStreetMap | once a month |

### The airport feed

The airport's website shows, for every flight, its gate and the airport's own milestones (off block, airborne, landed,
on block). The gateway behind it answers only requests that come from the airport's own website: anything else gets
"Unknown Origin". Tiny BLR does not pretend to be that website, so the feed is off, and the model works from what
receivers hear: it times landings, take-offs and taxiing itself, and marks those times "seen".

The code for the feed is still here (`src/feeds.mjs`). If the airport agrees to let you use it, `AIRPORT_FEED=1 npm
start` turns it on, and gates, milestone-timed plans and aircraft that no receiver hears all come back.

## How it works

Position reports are sparse on the ground at Bengaluru, often a minute or two apart, so no aircraft is drawn from
reports alone.

- `src/osm.mjs` turns the OpenStreetMap extract into a map in local metres and a taxi graph: taxiways, runways and a
  lead-in to every stand.
- `src/world.mjs` keeps a track per aircraft. Between two ground reports the aircraft is taken along the taxiways that
  join them. After the last report it follows a plan: a landing rolls out and taxis to a stand, a departure taxis to
  the runway in use and takes off. Where the airport publishes a milestone (off block, airborne, landed, on block) the
  plan is timed by it. An aircraft no receiver hears at all is moved by its milestones alone.
- Each aircraft is drawn along one continuous line that the server lays (`src/world.mjs`, `src/paths.mjs`) and the
  page follows (`public/shared/line.js`). Every point of the line carries a velocity as well as a place, so the line
  can be cut at any moment without disturbing what came before. The page draws twelve seconds in the past, and the
  server never changes the part already drawn. When a report shows the plan was wrong, the line is re-laid from just
  ahead of what is on screen:
  - on the ground, along the taxiways and a little faster than usual if the aircraft is behind; held back on its own
    road if it has run ahead; eased across over half a minute if it is only a few metres out. It never slides over
    grass, never backs up under its own power (it turns about on a tight circle, or is pushed off a stand by a tug) and
    never turns back on itself while rolling;
  - in the air, with one smooth curve onto where it now is, over long enough that it neither races nor doubles back.
  Taxi speeds come from the shape of the way: about 10 m/s on straights, slower through bends so the sideways push
  stays gentle, gathering and shedding speed gradually, and creeping the last metres onto a stand.
- Where a taxiing aircraft is going is read from the stands and runway ends it keeps getting nearer to, and from the
  runway departures were last seen to use.
- The page adds how the aircraft carries itself (`motion.js`): on the ground the nose wheel follows the line and the
  body trails behind it, so it swings through turns instead of pivoting; in the air it banks into turns, holds its
  nose up on the approach, flares, rotates on take-off, and raises and lowers its wheels.
- 3D layer (`models.js`, `aircraft3d.js`, with three.js in `public/vendor/`, MIT licence): aircraft are real 3D
  models built in code from each type's span and length (fuselage, swept wings, winglets, engines with fan faces,
  propellers, T-tails, gear that folds away). They are drawn in a WebGL layer over the map, in exactly the map's 45°
  view. They are lit in three flat tones, outlined, and cast shadows away from the sun. Liveries are painted in code
  from the airline's colours and name (no logos). The buildings are 3D too, with roof plant, skylights and solar
  panels laid out procedurally. They hide whatever passes behind them. Also in 3D: jet bridges, apron floodlight
  masts, cars in the car parks, a tug during pushback, and ground vehicles round a parked aircraft (belt loader,
  baggage tug and carts, fuel and catering trucks, power unit). `?flat=1` draws the older flat aircraft instead.
- Flat drawing (`plane.js`, used with `?flat=1` or without WebGL): pitch and bank about the main wheels, wheels, winglets, engine fronts and propeller discs,
  airline engine colours, shadows cast away from the sun (buildings too), navigation lights, a beacon whenever the
  engines run, strobes on the runway and in the air, landing and taxi lights that light the ground at night, a tug
  during pushback, tyre smoke at touchdown and contrails behind high overflights.

Stands are not published. An arrival is planned onto a free stand by its likely terminal and corrected as it is heard.
With the airport feed on, the model also learns which stand each gate leads to by watching arrivals park
(`data/learned.json`).

## What it cannot see

- An aircraft parked with its transponder off is not on the map until the model has followed it onto a stand itself.
  Leave the server running and the aprons fill in.
- Stands are planned, not known: an arrival is sent to a free stand by its likely terminal, and corrected when it is
  next heard. The flight card says whether a position was heard or is being followed by plan.
- Times marked "seen" are when a receiver heard the event, good to about half a minute.
- Restarting the server forgets what it was following. An aircraft caught mid-taxi at that moment may be taken for a
  departure until it reaches the stands.

## Useful

- `npm test` runs the model on a made-up airfield.
- `data/server.log` says what each source is doing; `data/debug-live.json` is the latest picture sent to the page;
  `data/positions.ndjson` is a rolling record of what was heard.
- `?night=1` forces night, `?labels=1` labels every aircraft. Keys: `l` labels, `r` turn the view, `+`/`-` zoom,
  `f` follow the selected aircraft (also the Follow button on its card).
