# Architecture

```
 public sources ──► adapters ──► store ──► SSE (1 Hz deltas) ──► browser
                       │           ├──► intelligence rules ──► observations
                       │           └──► SQLite: frames, events, env, health
 OSM · I3S · LiDAR ──► bake ──► 200 MB of compressed tiles ──► browser
```

## Engine and cities

The engine names no place. Everything about one city is in `cities/<id>/`, and `CITY` picks the folder (phoenix when unset).

```
 shared/ server/ web/ tools/     the engine
 registry/                       source records of the engine's own feeds
 cities/boston/
   city.json                     centre, bounds, time zone, airport, opening view, labels, words
   adapters/  registry/          the city's feeds and their source records
   rules.ts                      what the city notices across its sources
   bake.sh  bake/                its own bake recipe (a city without one is built from worldwide data)
   tiles.env                     the published tiles: file name, checksum, address
   boot.svg  static/  tests/     loading-screen skyline, pictures, and what must stay true of the city
```

`shared/city.ts` reads `city.json` once: the server from disk, the browser from a copy Vite inlines at build time. The loader
reads the city's feeds first and then the engine's, so a city can replace a worldwide feed with a better local one of the same
name. Starting a city: [docs/NEW_CITY.md](docs/NEW_CITY.md).

## Choices

| Question | Choice | Why |
|---|---|---|
| Renderer | Three.js, WebGL 2, hand-written shaders | The look is the product. MapLibre and deck.gl assume a map; we wanted one lighting model over everything. WebGPU would narrow reach for no visible gain here. |
| City data | Baked binary tiles, not vector tiles | Official building meshes, LiDAR heights and draped roads need offline work. PMTiles would still need a tessellator in the client. |
| Transport | Server-Sent Events | One-way, proxies well, reconnects simply. |
| Server | Plain Node HTTP, `better-sqlite3`, `ws` | Three runtime dependencies besides Three.js and tsx. |
| UI | No framework | About 400 lines of DOM. Every feed string goes through `textContent`. |

## Bake (`tools/bake` and `cities/boston/bake`, Python)

There are two recipes. Any place can be built from worldwide data (`tools/bake/world.sh`: OpenStreetMap, Overture, open elevation
tiles). Boston has its own (`cities/boston/bake.sh`), described here, which adds the City's 3D model and LiDAR.

1. `osm_extract` reads the OSM extract. `i3s_split` decodes Boston's official scene layer, welds, drops bottoms and duplicates.
2. `rasters` and `fill_dtm` mosaic LiDAR height-above-ground (2 m) and ground (10 m), filling gaps with Terrarium.
3. `bake` emits tiles, 18 processes, 5 minutes:
   - `g` ground 1 km: land cut to the true coast and terrain grid, land use, sidewalks, roads, rail; bridges follow LiDAR deck heights
   - `b` buildings, full meshes with names; `m` simplified; `l` 4 km far; `f` 4 km far ground; `t` trees (LiDAR canopy maxima) and street lamps
   - before any road is drawn, `lanes` lays the two halves of a divided road side by side from the point where they part, and lets a road that gains or
     loses lanes do so over 30 to 80 m; `lanes_test` checks it. The cars, the traffic lines in `w/` and the lamps go by the same lines and widths
   - `golf` paints the greens, tees, bunkers and fairways of the courses in `golf.json` on that ground, the lowest first, and keeps trees off the greens; their flags are packed
     with the models in `campuses/`; `golf_test` checks it
   - where streets meet, in cities whose `bake.json` asks for it, `junctions` ends the lane lines, turns the kerbs round the corners and paints
     the crosswalks, stop lines and turn arrows that `osm_crossings` found in the OSM extract; `junctions_test` checks it on made-up streets
4. `shore` (distance to land) and `shapes` (rail and bus lines with tunnels and viaducts).
5. `codec` rewrites every section as per-component deltas, zigzag and byte planes before gzip. That cuts the city by more than half,
   losslessly, and decodes in a worker in about 0.2 ms a tile.

Local frame: metres east and south of the city's centre (42.3554 N, 71.0605 W for Boston), y up. `shared/geo.ts` and `tools/bake/geo.py`
both take it from `cities/<id>/city.json`.
Vertices are `SNORM16×4` + `UNORM8×4`, 12 bytes. Normalized formats matter: non-normalized ones are converted on the CPU by D3D and
Metal drivers and cost a factor of ten. Normals come from screen-space derivatives.


**Overlays.** A city may also bake lines and dots that are neither buildings nor feeds (an old shoreline, a flood line, power
lines): `o/meta.json` and one `o/<id>.json` each. Every one becomes a layer, off until switched on, drawn over the city
(`web/src/live/overlays.ts`). Boston's are made by `cities/boston/bake/overlays.py`.

**Wikipedia.** A record may name a Wikidata item (`wk`), and `r/wiki.json` lists the ones the records name. For those and no others
the server fetches an article's opening words and its picture's credit (`/city/wiki/<id>.json`) or the picture (`/city/wiki/<id>.jpg`)
when a card is opened. Boston's list comes from `cities/boston/bake/fetch_wiki.py`.

**Tours.** A city may bake a list of guided tours, `tours/tours.json`: stops with a place, text, and the addresses of a recording
and a picture, which the server relays (`/city/tours/audio/...`, `/city/tours/img/...`). The places panel lists them and a bar at the
foot of the screen runs one (`web/src/live/tours.ts`). Boston's come from `cities/boston/bake/tours.py`, which needs a free National
Park Service key at bake time only.

**The city in a year.** A city may bake, for each vertex of its building tiles, the year its building was built: `years/meta.json`
and `years/<kind>/<tx>_<ty>.bin` (runs of count and year). The building shader throws away a vertex whose year is later than the
one shown (`uYear`), in the picture and in the shadows alike; a tile without years always shows. The tiles are not changed, and
nothing is fetched until the slider is used. Boston's come from `cities/boston/bake/years.ts`, which works out which building each
connected piece of a tile's mesh belongs to.

**The city to come.** A city may bake the buildings that are approved or rising as one mesh, `future/meta.json` and
`future/mesh.bin`. A switch in the time panel shows them, lit like the rest and marked with floor lines
(`web/src/live/future.ts`). Boston's come from `cities/boston/bake/future.py`.

**The ground in the past.** A city may list maps and air photographs of earlier years in `past/maps.json` (where each covers, its zoom
levels, its tile address, who to credit). Nothing else is copied: the server relays a tile on request (`/city/past/<id>/<z>/<x>/<y>`)
and lets it be cached for a month, and the page lays the tiles in view on the ground (`web/src/live/pastmaps.ts`).
Boston's list is made by `cities/boston/bake/pastmaps.py`.

**Building records.** A city may bake a second, small layer beside its tiles: `r/meta.json` and one `r/<tx>_<ty>.json` per building
tile, giving each building (by its place in the tile) the public record of the lot it stands on. The tiles are not changed, and the
layer has its own version, so it can be rebuilt and deployed alone. The card loads one file on a click (`web/src/live/records.ts`).
Boston's are made by `cities/boston/bake/fetch_records.py` and `records.py`, the last two steps of its bake; either can be run alone.
Set `CITY=boston` when you run one of Boston's scripts by hand.

## Renderer (`web/src/engine`)

- **tiles**: distance-based LOD. Far 4 km tiles stay until near tiles have loaded; a per-tile 16-bit mask discards covered cells
  (integer bit tests, since floating-point powers of two are not exact on every GPU). All far terrain and skyline is fetched in the background after the first
  view, so no flight outruns the ground. Mid and far building tiles carry the real, vertex-clustered form of every tower, so the
  skyline never collapses to boxes. LRU eviction under a byte budget.
- **ground**: one shader for all surfaces. Overlays use painter's order with no depth writes. Lane markings, a hierarchy of street
  light (arterials bright, side streets dim, park paths dark) and representative cars are procedural.
- **buildings**: facades, windows and occupancy by hour are procedural; the form is measured. Beyond window range a facade still
  shows its floors as bands, lit floor by floor at night. Named landmarks from the City's model get their known material
  (the gilded State House dome, the Hancock's mirror glass, white steeples, the CITGO sign).
- **water**: drawn after the land, so hidden water costs nothing. The city is rendered a second time, mirrored about the waterline
  at half resolution on alternate frames, and the water reflects it: once as a wave-broken mirror, and again as long columns that
  only true light sources throw toward the viewer. No shader features that depend on `flat` interpolation: Direct3D emulates them
  with geometry shaders.
- **sky**: solar and lunar ephemeris drive light; observed cloud, visibility, precipitation, snow depth, wind and tide bend it.
  City lights come up through sunset.
- **post**: HDR scene → AO → bloom → grade (AgX) at an internal resolution, then a contrast-adaptive sharpening pass resamples to
  the display's full resolution. The canvas always matches the display; a pixel budget per tier decides the internal size.
- **device**: four tiers set reach, density and the pixel budget. The frame loop sheds internal resolution in small steps before
  it ever drops a tier, and climbs back after a calm spell. Software rendering, missing WebGL 2 and repeated context loss get a film.
- The shadow map is fixed in the world and redrawn only when the view, the sun or the loaded city changes.

## Live client (`web/src/live`)

- **fleet**: each fix is projected onto its route; the displayed position chases the latest fix over one reporting interval, so motion is
  smooth and lags by about that much. Aircraft and vessels dead-reckon from reported velocity for at most 25 s.
  Nothing is extrapolated along a route beyond the last report. Underground trains are drawn translucent.
- **world**: glyphs with zoom thresholds and screen-space de-collision; venue light when an event is on.
- **Exaggeration:** models grow as you zoom out so they stay legible. Aircraft altitude is compressed above 250 m.

## Server (`server/src`)

- **Adapter** = `{ id, intervalMs, poll | stream }`, discovered from the file system. It gets a context, never the store.
- **Runner** schedules with jitter, backs off exponentially from at most a minute, honours `Retry-After`, uses conditional requests,
  tracks latency and newest observation, and marks quiet sources stale. A failing adapter cannot affect another.
- Sources slower than five minutes keep their last good result in SQLite, so a restart neither blanks the city nor re-polls everyone.
- **Streams**: each delta is deflated once with a full flush and the same bytes go to every viewer, so cost barely grows with the audience.
- **Guard**: per-visitor token buckets (IPv6 by /64), stream caps, a small gate around history and image work, body caches, header and
  request timeouts. History is served in aligned five-minute blocks that a CDN can cache. A watchdog thread restarts a stalled process.
- **Store** holds the normalized entity, event, env and observation maps, a grid spatial index, and coalesced per-field patches.
- **History**: a gzipped frame of every moving thing each 15 s (about 100 MB a day), events, env, observations. Limits in `.env`.
- **Intelligence** (`intel/engine.ts`, with each city's own `rules.ts`): rules run every 20 s and emit short sentences marked *observed*, *correlation* or *inferred*, with
  evidence ids. Baselines are running means kept in SQLite. No LLM is involved.
- **On demand**: departures for one station and camera or radar images are fetched through a shared cache. The image relay serves only
  URLs that live data currently references.

## What is not observed

Cars on streets (labeled simulated), window lights, street-lamp pools outside Boston, tree species, roof pitch of small houses outside
Boston, and lane counts where OSM has none. These are representative and never presented as data.

## Failure behaviour

Provider down: last good data stays, marked stale, then expires. Server down: the city keeps rendering, the status line says so, and the client reconnects
with backoff to a fresh snapshot. Slow client: dropped and resynchronized. SQLite unavailable: live view continues without history.
