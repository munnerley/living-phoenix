# Start a city

A city is one folder, `cities/<id>/`. The engine around it draws the place, runs the feeds and serves the page, and it does
not name any city. This guide takes you from coordinates to your own streets with live aircraft, ships and weather in an
afternoon, and then to the local feeds that make it yours.

Boston is the reference: `cities/boston/` uses every part described here. Seattle (`cities/seattle/`) is the small example,
built by following this page: 590,000 buildings, about 350 buses and trains, 50 aircraft and the ships on Puget Sound, from two
JSON files and one 25-line feed. It is an example to read, not a finished city.

## 1. Make the folder

You need Node 22.12 or newer, git, and [uv](https://docs.astral.sh/uv/) for the bake. Everything runs on Linux and macOS. On
Windows, work inside [WSL](https://learn.microsoft.com/windows/wsl/install): the bake and the start script are shell scripts.

[Fork the repository](https://github.com/RealMithrandir/living-boston/fork) on GitHub, so your city has a home of its own, then:

```sh
git clone https://github.com/YOUR-NAME/living-boston && cd living-boston
npm install
npm run new-city -- lisbon "Lisbon" 38.72 -9.14 17
```

The arguments are a folder name, the city's name, the latitude and longitude of its centre, and half the width of the area
in kilometres (14 if left out; up to 60). It writes two files:

- **`city.json`**: the place. Centre, bounds, time zone, the nearest airport with its runway ends, an opening view, and words.
- **`bake.json`**: what to build the map from, with the OpenStreetMap extract for your region already looked up.

You can rename your fork (to `living-lisbon`, say) in its settings. GitHub switches Actions off in a new fork: open its Actions
tab and enable them, and every push is checked the way this repository's are, your city included.

Then check what it guessed:

- **Bounds.** Widen them to take in the harbor, the airport or a neighbouring town. The centre must stay inside. After a change,
  delete `.geo/<id>` (keep `osm/region.osm.pbf`, the largest download) before baking, since the rest is cut to the old bounds.
- **`bake.json` "osm".** The address of an OpenStreetMap extract that covers the place. The command picks the smallest one in
  [Geofabrik](https://download.geofabrik.de/)'s list that holds your centre, and says so if your bounds reach past it, as they can
  near a border. If you widen the bounds, check the extract still contains them.
- **`airport.geoidM`.** The geoid height at the airport, in metres. Left at 0, aircraft are drawn a few tens of metres too high or low.
- **`sea`.** `[south, west, north, east]` of the water you want ships on. Left out, the bounds are used.
- **`seasons`.** How leaves and grass follow the year. Left out, trees leaf in spring, turn in October and stand bare in winter, on
  a calendar tuned on Boston. `"south"` is the same calendar six months on, for a temperate city south of the equator.
  `"evergreen"` keeps trees in leaf and grass green all year, for a place without a leafless winter.
- **`ground`.** What open country looks like. Left out, scrub and nature reserves are green. `"desert"` makes them sand and bare
  rock with low shrubs, and leaves lawns, golf courses and woods green. Parks over a square kilometre count as open country. Run `npm run bake` again after setting it: the colours
  change at once, but the shrubs that replace trees are in the tiles.
- **`coast`.** Set it to `false` for a place inland, and the welcome message and About leave out ferries and the tide.
- **`bake.json` "trees".** Real trees, by kind: palms, conifers, shade trees, saguaros and other desert plants. `"inventories"` lists
  tree surveys a city publishes as ArcGIS point layers, with the names of their species and size fields. `"vegetation"` is a raster of
  plant communities (LANDFIRE covers the United States) and `"plants"` says what grows in each of its classes. Every part is optional;
  [`tools/bake/fetch_trees.py`](../tools/bake/fetch_trees.py) describes them. Read each survey's terms, and give it a source record.
  The download is kept in `.geo/<id>/trees`: delete that folder to fetch it again after a change here.
- **`bake.json` "aerial".** Roofs and fields in the colours an aerial photograph shows. It names an ArcGIS image service with red, green, blue
  and infrared bands. Fetch the photographs first, for the whole map or for boxes of 1 km tiles; they take about 4 MB per tile:
  [`tools/bake/fetch_aerial.py`](../tools/bake/fetch_aerial.py). Where there are none, the map looks as it does without them.
  Read the service's terms, and give it a source record.
- **`bake.json` "lidar".** Measured heights: a public USGS laser survey, by its address in the `usgs-lidar-public` bucket (the list
  is at github.com/hobuinc/usgs-lidar). [`tools/bake/fetch_lidar.py`](../tools/bake/fetch_lidar.py), as `fetch_lidar.py
  .geo/<city>/lidar "x0,y0,x1,y1"` keeps two height maps for each tile, about 4 MB; a second run into `.geo/<city>/lidar-fine` with
  depth 11 sharpens the tiles that hold landmarks. The bake then measures every roof the survey saw: its height, whether it is flat
  or pitched, and how it steps up. A building put up since keeps its recorded height.
- **`bake.json` "measured".** The buildings whose whole surface is taken from the survey, by name, or by a point (`"at": [lat,
  lon]`) where the maps leave them unnamed. For stadiums, domes and towers with a shape of their own.
- **Every tree.** With `"lidar"` and `"aerial"` both fetched, [`find_trees.py`](../tools/bake/find_trees.py), as `find_trees.py
  .geo/<city> "x0,y0,x1,y1"` finds every tree from above, with its height and the breadth of its crown. Trees in the `"trees"`
  inventories give their crown its species; the rest are judged by a model that learns from those, and it prints how often it is
  right on trees it was not shown. City inventories teach it nothing of open desert, so where `"plants"` maps a plant community, a
  judged tree in wild ground that does not belong to it becomes one that does. Needs `laspy[lazrs]`, `scikit-learn` and `scikit-image`.
  The bake then asks the photo and the survey about each tree ([`crowns.py`](../tools/bake/crowns.py)): how green and how bright it is
  beside others of its kind, how full its crown stays toward the top, and whether it is a power line, which the laser takes for a row of
  tall thin trees. What each kind looks like up close is in [`treemodels.ts`](../web/src/engine/treemodels.ts).
  Trees are kept to the size their kind grows to: a shrub under a tall neighbour does not take the neighbour's height.
- **`landmarks.json`.** Famous buildings from 3D models of your own, in place of what the bake makes of their footprints. List each
  with its place, turn and size, as [`landmarks.py`](../tools/bake/landmarks.py) describes, and run `CITY=<id> python
  tools/bake/landmarks.py <folder of .glb files>` to pack them into `landmarks/`. Fit the model to the surveyed roof rather than
  trusting its own size; `landmarks.py` can also bend its plan to the real outline, turn lettering back round on a mirrored model
  and set a sunken floor, digging the terrain out to it. The model is drawn up close; from afar the building keeps the shape the survey gave it. A model whose file
  has parts that move can have a state: give it `"state": {"open": "Open the roof", "close": "Close the roof"}` and its card gets
  that button. Use only models you may publish.
  Where a model is a plain box and the real building is not, give its entry a `"dress"`, as [`dress.py`](../tools/bake/dress.py)
  describes, and run `CITY=<id> python tools/bake/dress.py .geo/<id> <folder of .glb files>`: the walls then follow the mapped outline
  and rise to each roof the survey measured, in the model's colours, with its kind of windows, fins and eaves.
- **`stands.json`.** Where planes stand at the gates of the airport, and the lines of its boarding bridges: `CITY=<id> python tools/bake/gates.py
  stands <region.osm.pbf>` writes it from OpenStreetMap. The bake then builds the bridges, and a plane parked there is drawn on its stand and shows its gate.
- **`"airfields"` in `city.json`.** The hours of each airfield and what its runway lights do after them, from the FAA's records; `Airfield` in
  [`shared/airfields.ts`](../shared/airfields.ts) says how. Runways that are not in the list then have no lights. Without the list, all have.
- **`"buildings"` in `bake.json`.** Buildings that the maps leave out: `{"name", "ring": [[lat, lon], ...], "holes", "class", "height"}`.
  With a laser survey the height comes from there.
- **`"junctions": true` in `bake.json`.** Draws every place where streets meet as one: bare asphalt in the middle, kerbs that turn the
  corners, crosswalks as OpenStreetMap has them, stop lines, and arrows in the turning lanes
  ([`junctions.py`](../tools/bake/junctions.py)). For places that drive on the right.
- **`"traffic"` in `bake.json` and in `city.json`.** Shows on each road as many cars as it really carries, in place of the same for every street
  of a kind. In `bake.json` it names an ArcGIS layer of traffic counts, vehicles a day in both directions together: `{ "counts": "https://.../FeatureServer/0",
  "field": "AADT", "route": "RouteId" }`. States publish one with their yearly HPMS report. In `city.json` it says how a day is spread over its hours:
  `{ "weekday": [24 parts that add up to 1], "weekend": [...], "days": [1.067, 0.832] }`, the last two being a weekday and a weekend day against the average one.
  The counts are laid along the roads by [`traffic.py`](../tools/bake/traffic.py), which also says what a road without a count gets. The names of its routes
  are read as Arizona writes them: `I`, `U` or `S` and a number for a state route, with a letter at the end for a ramp.
- **Names along the roads, route shields and live traffic.** The bake writes the line of every road and ramp to `w/` ([`roadlines.py`](../tools/bake/roadlines.py));
  `bake.py <data> <city folder> lines` writes only that, in a city already baked. Names and shields need nothing more. For live speeds on the same
  lines put a TomTom key for browsers in `.env` as `TOMTOM_BROWSER_KEY`, limited to your site's address, and read TomTom's terms first. To try it without a key
  run `npx tsx tools/sample-traffic.ts` and start the server with `TOMTOM_BROWSER_KEY=sample TOMTOM_BASE=http://localhost:8809`: the speeds are invented, and the page says so.
  If a rail line's own color could be taken for slow traffic, give it another for as long as the traffic is shown: `"trafficRail": { "B": "#c060ff" }` in `city.json`.
- **`"layers"` in `city.json`.** Which layers start on or off, by their id: `{ "traffic": false }` starts without the simulated cars.
- **`"without"` in `city.json`.** Layers that have no place in the city, by their id: `["sea", "buoys"]` takes boats and tides out of the Layers panel.
- **`"below"` and `"plain"` in `bake.json`.** Points `[lat, lon]`, each in an outline: under `"below"`, of a building that lies under the
  ground, which is then not drawn; under `"plain"`, of one whose model in `campuses.json` is wrong, which then stands as the maps and the survey have it.
- **`golf.json`.** The golf courses, one by one, with their names; [`golf.py`](../tools/bake/golf.py) writes it from a pack of models and puts the flags in
  `campuses/`. The greens, tees, bunkers and fairways are painted on the city's own ground from OpenStreetMap ([`osm_golf.py`](../tools/bake/osm_golf.py)), and
  the ground between them is read from the aerial photographs. A course marked `"closed"` stays bare; `"outline"` is for one the maps have no outline of.
- **`grounds.json`.** What a click on a park, preserve, garden or golf course tells: size, address, hours, facilities, website. [`grounds.py`](../tools/grounds.py)
  writes it from the map extract, and from the park lists of cities that publish one, each read as its entry in `LISTS` says.
- **`infrastructure.json`.** Bridges, interchanges, raised railways, stations, streets and rocks from models, as
  [`infrastructure.py`](../tools/bake/infrastructure.py) describes; the same command with that file packs them into `infrastructure/`.
  Here the model is bent to the place: decks take their height from the laser survey, and the real roads, tracks, trains and buses
  run on them. The ground around bridges and interchanges is fitted to the surveyed roads, every street bridge there takes its height from
  the survey, and the streets that meet a raised road come down from it on a bank, so that all roads join. An interchange with a `"look"`
  also gets its cuttings and banks from the survey, and so does all of a freeway that you follow under `"corridors"`, with every bridge
  over it. Where a street and the ramps that meet on it share one deck over a freeway, give the interchange a `"ground"`, so many metres
  around it: the ground there and that deck are then the survey's own. A place rebuilt since the survey, where an old bank still lies across
  the new lanes, goes under `"changed"`: the survey is not read there. Under `"mouths"` go the places where it dives into a tunnel ([`mouths.py`](../tools/bake/mouths.py)): the ground there is
  drawn in finer steps, and the roads end at a wall with an opening. Street crossings, under `"crossings"`, are laid out by
  [`crossings.py`](../tools/bake/crossings.py) from kerbs, lanes and crosswalks you read off an aerial photograph.
  `bake.py <data> <city folder> infrastructure` bakes only the squares these touch, in a city already baked; with `ground` after that,
  only their ground (`all ground` for the whole city, leaving its buildings as they are, and its trees but for those that would stand in a lane).
- **`units`.** How numbers and times are written. Left out (`"us"`): °F, mph, feet, knots and a 12-hour clock with the month
  first. `"metric"`: °C, km/h, metres and a 24-hour clock with the day first ("Thursday 10 December, 10:31"). The words stay English.

Every field is described in [`shared/city.ts`](../shared/city.ts), and the server says plainly what is wrong with the file when it starts.

## 2. Bake the map

```sh
echo "CITY=lisbon" >> .env      # or put CITY=lisbon in front of each command
npm run bake
```

This needs [uv](https://docs.astral.sh/uv/), 1 to 2 GB of disk and about 4 GB of memory, and takes 5 to 15 minutes. It builds
buildings, terrain, water, streets, trees and street lamps from OpenStreetMap, Overture Maps and open elevation tiles, into
`web/public/city/`. Where a building's height is not recorded it is estimated from the kind of building, so towers that
OpenStreetMap and Overture have no height for come out too short. Seattle's 35 by 38 km took about ten minutes, most of it
reading the state's OpenStreetMap file.

If you already have another city's tiles there (Boston's, from `tools/get-city.sh`), the bake stops and tells you. Move them, or
set `TILES_DIR` to another folder.

Three optional files make the bake better. Add them when you want to, and bake again:

| File | What it adds |
|---|---|
| `bake.json` → `"gtfs": [addresses]` | Transit lines drawn on the map, from each agency's static GTFS zip. Vehicles then follow them. |
| `bake.json` → `"landmarks": [[regex, style, tint]]` | Materials for named buildings. Styles: wood, brick, brownstone, stone, concrete, glass, industrial, civic, structure, modern. |
| `areas.geojson` | Named neighborhoods as polygons with a `name`. They label the map and mark where streets are lit and built up. `bake.json` → `"dense"` can limit that to some of them. Without the file, the 2.5 km about the centre is one area named after the city. |

A place with an official 3D model or LiDAR can have its own recipe instead, as `cities/<id>/bake.sh`; Boston's is the example.

## 3. Run it

```sh
npm run dev          # http://localhost:5173
```

With nothing but `city.json`, these feeds are already running, because they work anywhere:

| Feed | What you see |
|---|---|
| Aircraft | Planes around the city, with routes, and runway use at your airport |
| Ships | Vessels in your sea area |
| Weather | The sky, cloud, rain and snow follow a weather model for your centre |
| Sky | Sun, Moon, planets, satellites overhead, space station passes |
| Earthquakes | Within 400 km, and large ones anywhere |
| Wildlife | iNaturalist sightings from the last two days |

History is kept in `data/`. It belongs to one city: the server refuses to start on another city's history, and tells you to set `DATA_DIR`.

## 4. Add transit

If an agency publishes GTFS-realtime vehicle positions, it needs no code. Add it to `city.json`:

```json
"transit": [
  { "id": "kcm", "name": "King County Metro",
    "vehicles": "https://s3.amazonaws.com/kcm-alerts-realtime-prod/vehiclepositions.pb",
    "gtfs": "https://metro.kingcounty.gov/GTFS/google_transit.zip" }
]
```

`vehicles` is the positions feed and `gtfs` is the agency's static GTFS zip, used for route names, colours and kinds. The feed is
named `transit-kcm`, and needs a source record of that name (next section). If the agency publishes service alerts, give their address as `"alerts"`: they become a second feed, `transit-kcm-alerts`, with its own record. With `"trips"`, the address of its trip updates, the panel
of a selected vehicle shows its next stops, how far along it is and whether it is late. If the agency writes where a vehicle is going in the
field meant for its number, add `"labels": "destination"`. To draw light rail at its real length, list its routes under `"trains"`:
`{ "A": { "name": "Light rail", "cars": 2, "carM": 27.9 } }`. Put the same zip under `"gtfs"` in `bake.json` and
bake again, and trains run on their own lines. [The Mobility Database](https://mobilitydatabase.org/) lists feeds by place.

Check it against the real service before you start the server:

```sh
npm run probe -- '^transit-' 10
```

## 5. Add local feeds

Everything else that makes the place itself is a feed you write: one small file under `cities/<id>/adapters/`, picked up
automatically. [`cities/seattle/adapters/water/tide.ts`](../cities/seattle/adapters/water/tide.ts) is a whole one in 25 lines:
it reads the tide gauge on the waterfront, and the harbor in the scene rises and falls with it.

[ADAPTERS.md](ADAPTERS.md) has the contract and the rules. Three of them matter from the first day:

- **Every feed has a source record** in `cities/<id>/registry/*.json`: who publishes it, under what terms, how often, and what
  you saw when you tested it. `npm test` fails without one, and `npm run registry` writes your `DATA_SOURCES.md` from them.
- **Read the terms.** Record a source you may not use as `restricted` and move on. The default aircraft feed is for personal,
  non-commercial use, and the OpenStreetMap attribution has to stay visible.
- **Privacy is part of the design.** Nothing about a named person. No medical calls. Crime and fire only delayed and
  generalized. A feed that maps people to their homes does not belong in a living city.

A feed in your folder with the same name as an engine feed replaces it. Boston does this for the weather, with the station at
its airport in place of the model.

## 6. What the city notices

`cities/<id>/rules.ts` exports `RULES`: small functions that read across sources and say something true, such as a gale
warning that coincides with fallen-tree reports. A city without the file runs fine and notices nothing yet.
[Boston's](../cities/boston/rules.ts) is the example, and its tests are in `cities/boston/tests/`.

## 7. Words, pictures and tests

- **`city.json` → `places`, `labels`, `text`**: saved views, names on the water, the search hint, credits, and who runs it.
- **`boot.svg`**: the skyline drawn on the loading screen. Without it there is a plain horizon.
- **`static/media/`**: `poster.jpg`, `social.jpg` (1200×630, the link preview) and `preview.mp4`, shown where the 3D scene cannot run.
  `node tools/dev/social.mjs <still.png>` makes `social.jpg` from a screenshot, with your title and description on it.
- **Your own words.** `title` and `description` in `city.json` fill the page title, the search and link preview tags and the top of
  About, so write them for your place. `npm test` fails if two cities here share a description or one names another.
- **Your name and a signup**, both optional, in `city.json`:

  ```json
  "by": { "name": "Your Name", "url": "https://your.site" },
  "home": "https://your-city.example",
  "newsletter": { "action": "https://your.mail.service/subscribe", "label": "My newsletter: what it is about.", "tag": "living-your-city" }
  ```

  `by` shows as "by Your Name" under the title and in About. `newsletter` is a plain form in About and under the last stop of a
  tour: one field named `email`, a hidden `tag` if you give one, posted in a new tab. With `home` set, the form shows only at
  that address, so a copy of your folder published elsewhere does not carry your signup.
- **The credit.** Every city says "Part of Living World" under its title, linked to the globe at https://world.pja.fyi, and
  About adds "Built on Living Boston". Please keep it: it is how people find the other places. `"credit": false` in `city.json`
  takes it away.
- **`tests/`**: what must stay true of your city. `npm test` runs the engine's tests and yours.

## 8. Put it online

[DEPLOY.md](DEPLOY.md) is the same for every city. Set `CITY` and `COMPOSE_PROJECT_NAME` (for example `living-seattle`) in the
server's `.env`. `tools/pack-city.sh` packs your tiles into one file and pins its checksum in `cities/<id>/tiles.env`; publish the
file (a GitHub release works) and put its address there as `CITY_URL`, so others can fetch your tiles without baking.

Then add your city to [Living World](https://world.pja.fyi): send a pull request or open an issue on
[its list](https://github.com/RealMithrandir/living-world#add-a-city). You can show your own name and link there.

## 9. Layers beside the tiles (optional)

Six small layers can sit beside a city's tiles. The engine shows whichever exist, and none is required. Boston makes all
six in the last steps of its bake; copy and adapt its scripts.

| Layer | Files | What the engine does | Boston's script |
|---|---|---|---|
| Building records | `r/meta.json`, `r/<tx>_<ty>.json.gz` | Shows the record on a building's card | `cities/boston/bake/records.py` |
| Overlays | `o/meta.json`, `o/<id>.json.gz` | Adds a layer for each: lines and dots drawn over the city | `cities/boston/bake/overlays.py` |
| Maps of the past | `past/maps.json` | Lists them in the time panel and relays their tiles from their makers | `cities/boston/bake/pastmaps.py` |
| The city to come | `future/meta.json`, `future/mesh.bin.gz` | Shows approved and rising buildings from a switch in the time panel | `cities/boston/bake/future.py` |
| Tours | `tours/tours.json` | Lists them in the places panel; flies stop to stop with text, picture and narration | `cities/boston/bake/tours.py` (needs a free key) |
| Years | `years/meta.json`, `years/<kind>/<tx>_<ty>.bin.gz` | A slider in the time panel shows the city as it stood in a year | `cities/boston/bake/years.ts` (needs the records) |

The formats are described at the top of `web/src/live/records.ts`, `overlays.ts`, `pastmaps.ts`, `future.ts` and `tours.ts`. Each layer has its own
version, so it can be rebuilt and deployed without touching the tiles; `deploy/push.sh` sends what changed. The letters
`b f g l m t` are taken by the tiles themselves.

## Staying up to date

If your fork only adds `cities/<id>/`, it never conflicts with the engine:

```sh
git remote add upstream https://github.com/RealMithrandir/living-boston
git pull upstream main
```

A fix to a worldwide feed, or a new feature in the renderer, reaches your city on that pull. Two things can ask something of you,
and both are announced in the release notes: a new version of `city.json` (the `"v"` field, checked at startup), and a change
to the tile format, which means baking again.

## Sending changes back

Your city stays in your fork. What every city can use is welcome here as a pull request: a fix to the engine, a feed that works
anywhere, a setting in `city.json` that saves the next city an edit. [CONTRIBUTING.md](../CONTRIBUTING.md) has the short list of
what a pull request needs.

If you find you have to edit an engine file to make your city work, that is a gap in the engine. Open an issue, or send the
change, so the next city does not have to. Keeping such edits in small commits of their own, apart from your city's, makes them
easy to send and keeps `git pull upstream main` quiet.

## If you forked before 5 December 2026

Until then Boston was written into the engine, and a fork changed those files in place. They have moved, so a plain
`git pull upstream main` conflicts in every one you touched. It is easier to start from the new layout and carry your city over:

```sh
git remote add upstream https://github.com/RealMithrandir/living-boston
git fetch upstream
git checkout -b city upstream/main            # your old work stays on main
npm run new-city -- lisbon "Lisbon" 38.72 -9.14
```

Then bring over what is yours. `git show main:<path>` prints a file as your fork had it.

| What you changed | Where it goes now |
|---|---|
| `CENTER` and `BOUNDS` in `shared/model.ts`, the same numbers in `tools/bake/geo.py` | `cities/<id>/city.json` |
| Names, opening view, places and labels in `web/index.html` and `web/src/` | `city.json` (`title`, `view`, `places`, `labels`, `text`) |
| A local feed in `server/src/adapters/` | `cities/<id>/adapters/`, in the same subfolder. Imports of `'../../core/…'` become `'../../../../server/src/core/…'` |
| Its record in `registry/` | `cities/<id>/registry/` |
| Rules in `server/src/intel/rules.ts` | `cities/<id>/rules.ts`, exporting `RULES` |
| Your own bake steps in `tools/bake.sh` | `cities/<id>/bake.sh`, or none: the worldwide bake may now do the job |
| `deploy/city.env` | `cities/<id>/tiles.env` |
| Pictures in `web/static/media/` | `cities/<id>/static/media/` |

Three more things changed:

- **Worldwide feeds need no copy.** Aircraft, ships, weather, satellites, earthquakes and wildlife read your `city.json`. If you
  only changed their coordinates, drop your version. Transit that publishes GTFS-realtime is an entry in `city.json` (step 4).
- **The time helpers were renamed.** `bostonTime`, `bostonDate` and `bostonOffsetMs` are `localTime`, `localDate` and `localOffsetMs`,
  and follow the `tz` in `city.json`.
- **Tiles now say which city they are.** Tiles baked before the split do not, and are taken for Boston's, so the server and
  the bake refuse them under another name. Bake again into an empty folder, or mark the ones you have as yours:

  ```sh
  node -e 'const fs=require("fs"),f="web/public/city/meta.json",m=JSON.parse(fs.readFileSync(f));m.city="lisbon";fs.writeFileSync(f,JSON.stringify(m))'
  ```

If you changed the engine itself (the renderer, the server core), this shows those changes since you last pulled:

```sh
git diff $(git merge-base main upstream/main) main -- web/src server/src/core shared
```

Apply the ones you still want, and send the ones every city could use as pull requests.

Check it with `CITY=<id> npm test` and `CITY=<id> npm run dev`, then make this branch your main.

**A server you already run** keeps its folder and its history if you deploy as before with two additions: `CITY=<id>` in `.env`,
and `DIR=/opt/living-boston deploy/push.sh …` (or wherever it is; the script now defaults to `/opt/living-<id>`). Leave
`COMPOSE_PROJECT_NAME` unset there, since a new name starts new containers and an empty history beside the old ones. The script
removes the files that moved.

## What is not generic yet

- **Features of your own.** A city can add feeds, rules, words and pictures, but not its own server routes or panels.
- **Country-wide feeds.** Weather alerts, tide predictions and river gauges are still inside Boston's folder, written for the United States.
- **Seasons of other kinds.** `seasons` in `city.json` gives Boston's calendar, the same six months on, or none. A place with a wet
  and a dry season, or leaves that turn at other dates, has no calendar of its own yet, and the time panel offers the Snow and
  Autumn previews everywhere.
- **English, and Boston's habits.** The interface is in English, temperatures in Fahrenheit, cars on the right.
- **Replayed transit.** Playback draws past vehicles on their lines using Boston's route names.
- **Some of Boston's vocabulary.** The model still has Silver Line and Amtrak as kinds of vehicle, and cards know the Green Line's branches.
