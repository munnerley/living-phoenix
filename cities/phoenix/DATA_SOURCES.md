# Data sources

Generated 2026-12-26 00:06 UTC by `npm run registry` from the registry files and a running server. Do not edit by hand; edit the registry.

**32 sources investigated.** 12 integrated with no credentials, 3 integrated but waiting for a key, 17 baked into the city, 0 verified but not integrated, 0 restricted by terms or access, 0 unavailable, 0 rejected. At generation time 12 adapters were healthy and 0 were failing.

Classes: *live*, *near-real-time*, *scheduled*, *historical*, *static*, *simulated*. "Age" is how old the newest observation was when we last heard from the source. Full fields (endpoints, limits, licenses, caveats) are in the registry files and in the app under data sources.

## Waiting for a key

| Source | What it adds | To activate |
|---|---|---|
| Birds | JSON | EBIRD_API_KEY |
| AIS Stream | AIS position and static messages over websocket | AISSTREAM_API_KEY (free at aisstream.io) |
| AISHub data exchange | Latest vessel positions JSON | AISHUB_USERNAME (run and share an AIS receiver) |

## Integrated (12)

| Source | Provider | Class | State | Age | Response | License | Known limitations |
|---|---|---|---|---|---|---|---|
| [Live aircraft positions (adsb.fi, fallback adsb.lol)](https://github.com/adsbfi/opendata) | adsb.fi / adsb.lol | live | ok | 1 s | 202 ms | adsb.fi: personal, non-commercial use, must cite and link a… | PIA, LADD, military, government, police, medical and unowned rotorcraft are withheld. Private aircraft carry a salted id and no registratio… |
| [Earthquakes](https://earthquake.usgs.gov/fdsnws/event/1/) | USGS | live | ok | 26 min | 0.29 s | US Government work, public domain | Small events can appear hours later, after review. |
| [Wildlife seen in the last 48 h](https://api.inaturalist.org/v2/docs/) | iNaturalist | near-real-time | ok | 7 min | 0.69 to 1.2 s | per observation, mostly CC BY-NC | People excluded by taxon. Positions rounded to 100 m, obscured ones to 0.1 degree and kept obscured. No observer names; photos only when CC… |
| [Asteroid close approaches](https://ssd-api.jpl.nasa.gov/doc/cad.html) | NASA JPL CNEOS | scheduled | ok | 24 h | 0.36 to 0.64 s | US Government work, public domain | Sizes are a range inferred from brightness. |
| [Moon, planets, meteor showers, eclipses](https://www.imo.net/) | Computed (Meeus; JPL approximate elemen… | scheduled | ok | 0 s | – | own computation | Moon 0.02 degree, planets a few arcminutes; planet magnitudes rough. |
| [Satellites overhead and ISS/Tiangong/Hubble passes](https://celestrak.org/NORAD/documentation/gp-data-formats.php) | CelesTrak + local SGP4 | live | ok | 0 s | 0.46 to 3.8 s | free, credit CelesTrak (as commonly published by the provid… | Basis is estimated. Near-Earth orbits only. Elements refreshed every 6 h (limit 1 per 2 h). Reboosts shift passes by seconds to minutes unt… |
| [Valley Metro buses and light rail](https://www.phoenixopendata.com/dataset/general-transit-feed-specification) | Valley Metro, published by the City of … | live | ok | 17 s | 2755 ms | Creative Commons Attribution (feed); Open Data Commons Attr… | The address carries an access key that the City of Phoenix prints in its public listing; it is not a private one. The listing says the feed… |
| [Open Waters AIS](https://openwaters.io/api/ais/) | Open Waters | live | ok | – | 191 ms | Free personal use, beta, no SLA. Volunteer-receiver data CC… | Depends on volunteer receivers near the harbor; one station supplies most positions. Aids to navigation and base stations are dropped. Boat… |
| [Salt and Verde River gauges](https://api.waterdata.usgs.gov/ogcapi/v0/) | USGS Water Data | near-real-time | ok | 28 min | 0.5 s; newest reading a… | US Government work, public domain | Provisional data. No gauge measures the Salt River between the mouth of the Verde and Granite Reef Dam, so no flow is given there. The rive… |
| [Current weather at the city's centre](https://open-meteo.com/en/docs) | Open-Meteo | near-real-time | ok | 13 min | – | CC BY 4.0, non-commercial free tier | A weather model, not a station: readings are marked estimated. A city with its own weather service replaces this feed with one of the same … |
| [Weather watches and warnings](https://www.weather.gov/documentation/services-web-api) | National Weather Service | live | ok | 7 h | 442 ms | US Government work, public domain | Civil and AMBER messages are left out. Alerts issued for a whole zone have no position on the map. |
| [Wind and temperature by the Salt and Verde rivers](https://open-meteo.com/en/docs) | Open-Meteo | near-real-time | ok | 13 min | – | CC BY 4.0, non-commercial free tier | A weather model, not a station: readings are marked estimated. In a canyon the wind on the water can differ. |

## Baked into the city (17)

| Source | Provider | License | Result | Limitations |
|---|---|---|---|---|
| [Aerial photographs of Arizona, 2025 (NAIP)](https://www.usgs.gov/centers/eros/science/usgs-eros-archive-aerial-photography-national-agriculture-imagery-program-naip) | US Department of Agriculture, National … | US Government imagery, public domain, credit aske… | 6,409 photographs read | Used for the colors of ground and roofs and to tell plants from other things. The photographs themselves are not shown. |
| [ASU Tempe arboretum trees](https://services5.arcgis.com/aYs2RC3pluEvAuE3/arcgis/rest/services/Arboretum_Trees_view/FeatureServer) | Arizona State University | None stated; shown with credit | 204 trees | A selection, not every tree on the campus. |
| [City, town and community limits around Phoenix](https://tigerweb.geo.census.gov/) | US Census Bureau, TIGERweb | US Government work, public domain | 50 places besides Phoenix inside the bounds | Clipped to the map and simplified to about 9 m. |
| [Existing vegetation type (LANDFIRE 2025)](https://landfire.gov/vegetation/evt) | LANDFIRE: USDA Forest Service and US De… | US Government work, public domain | 14 plant communities used; the palo verde and cactus one holds 80% of 1,961 recorded saguaro sites on a third of the land | It says what community grows in a place, not which plant stands where. Trees found in open desert are given a kind from it by cha… |
| [Laser survey of Maricopa and Pinal counties, 2020 (3DEP)](https://registry.opendata.aws/usgs-lidar/) | US Geological Survey, 3D Elevation Prog… | US Government work, public domain | 5,119 of 5,681 building tiles measured; with the photographs, 10.1 million trees found | As the ground stood in 2020: newer buildings keep their recorded heights and most newer trees are missing. Tall masts can be take… |
| [Mesa Community College arboretum](https://services8.arcgis.com/wC3b2kVIeYEJXmOZ/arcgis/rest/services/Arboretum_Map_Data/FeatureServer) | Mesa Community College | None stated; shown with credit | 1,144 plants | One campus. |
| [Mesa tree inventory](https://services2.arcgis.com/1gVyYKfYgW5Nxb1V/arcgis/rest/services/Mesa_AZ_iTree_Inventory_WFL1/FeatureServer) | City of Mesa with West Coast Arborists,… | Public, for general reference; any use must cite … | 33,311 trees | It has no usable heights, so they are estimated from the trunk. Trees on private land are not in it. |
| [Models of 15 famous buildings](https://github.com/munnerley/living-phoenix) | Phoenix Valley 15, supplied for this ma… | not stated in the files | 15 of 15 placed and fitted to the laser survey | Simplified models with approximate details, drawn up close only; from afar the buildings keep the shape the laser survey gave the… |
| [Models of bridges, stations and rocks](https://github.com/munnerley/living-phoenix) | Phoenix Infrastructure, supplied for th… | not stated in the files | all placed; decks at the height of the laser survey | Representative models, not surveys of the real structures: positions, lengths and deck heights are the real ones, details are not… |
| [Models of interchanges and street crossings](https://github.com/munnerley/living-phoenix) | Phoenix Junctions, supplied for this ma… | not stated in the files | 18 of 18 drawn on the real roads | The models are layout studies, so the ramps, lanes, crosswalks and stops are the real ones from OpenStreetMap and the aerial phot… |
| [Models of the ASU Tempe campus](https://github.com/munnerley/living-phoenix) | ASU Tempe, supplied for this map by Dan… | not stated in the files | 155 of 155 placed: 41 models moved, turned and sized to the real building, and 114 buildings given the real outline and surveyed … | Simplified models with approximate details, turned and sized to the real buildings and drawn up close only. Mullett Arena, its Lo… |
| [OpenStreetMap (Geofabrik Arizona extract)](https://download.geofabrik.de/north-america/us/arizona.html) | OpenStreetMap contributors / Geofabrik | ODbL 1.0, attribution required | 308 MB extract read | Lane counts and street widths are inferred where nobody has mapped them. |
| [Overture Maps buildings](https://docs.overturemaps.org/guides/buildings/) | Overture Maps Foundation | ODbL 1.0, attribution required | 1,740,351 footprints, 1,645,611 of them (95%) with a height; 91% come from OpenStreetMap, the rest from Microsoft and Esri | Heights come from the 2020 laser survey where it reaches; elsewhere they are used as Overture records them, unchecked, and the mi… |
| [Phoenix park and street trees (Tree_Keeper)](https://www.arcgis.com/home/item.html?id=973ecb3323fb4d50a4ea13de1efc02a7) | Not stated. It reads like a City of Pho… | None stated: permission or the City's own copy is… | 106,399 records | No official copy is published: the City's open data and map services have none, and the one the Arizona Urban Tree Map linked to … |
| [Tempe tree inventory](https://tempegov.maps.arcgis.com/home/item.html?id=591453dd2c0d47e3b933fec672959276) | City of Tempe with West Coast Arborists… | Creative Commons Attribution 4.0; must cite the C… | 27,741 records, 27,700 of them trees | As surveyed by July 2024. Trees on private land are not in it. Each is drawn as one of seven kinds, chosen by genus. |
| [Terrain Tiles (Terrarium)](https://registry.opendata.aws/terrain-tiles/) | Mapzen / AWS Open Data | Open, attribution required: 3DEP, SRTM and GMTED2… | zoom 13 read into a 10 m grid; ground from 205 m to 2,172 m above sea level | Smooths narrow ridges and washes; buildings and bridges are not in it. |
| [Urban villages of Phoenix](https://egishub-phoenix.hub.arcgis.com/datasets/b0c538c2007d4da98aabbe2a25207035_0) | City of Phoenix | Creative Commons Attribution | 15 villages, 15 of them inside the bounds | Clipped to the map and simplified to about 9 m. The village of Paradise Valley is labelled "Paradise Valley Village", to tell it … |
