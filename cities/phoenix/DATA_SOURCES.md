# Data sources

Generated 2026-12-23 20:45 UTC by `npm run registry` from the registry files and a running server. Do not edit by hand; edit the registry.

**19 sources investigated.** 11 integrated with no credentials, 3 integrated but waiting for a key, 5 baked into the city, 0 verified but not integrated, 0 restricted by terms or access, 0 unavailable, 0 rejected. At generation time 5 adapters were healthy and 0 were failing.

Classes: *live*, *near-real-time*, *scheduled*, *historical*, *static*, *simulated*. "Age" is how old the newest observation was when we last heard from the source. Full fields (endpoints, limits, licenses, caveats) are in the registry files and in the app under data sources.

## Waiting for a key

| Source | What it adds | To activate |
|---|---|---|
| Birds | JSON | EBIRD_API_KEY |
| AIS Stream | AIS position and static messages over websocket | AISSTREAM_API_KEY (free at aisstream.io) |
| AISHub data exchange | Latest vessel positions JSON | AISHUB_USERNAME (run and share an AIS receiver) |

## Integrated (11)

| Source | Provider | Class | State | Age | Response | License | Known limitations |
|---|---|---|---|---|---|---|---|
| [Live aircraft positions (adsb.fi, fallback adsb.lol)](https://github.com/adsbfi/opendata) | adsb.fi / adsb.lol | live | starting | – | ~0.2 s HTTP, position a… | adsb.fi: personal, non-commercial use, must cite and link a… | PIA, LADD, military, government, police, medical and unowned rotorcraft are withheld. Private aircraft carry a salted id and no registratio… |
| [Earthquakes](https://earthquake.usgs.gov/fdsnws/event/1/) | USGS | live | ok | 19 min | 0.29 s | US Government work, public domain | Small events can appear hours later, after review. |
| [Wildlife seen in the last 48 h](https://api.inaturalist.org/v2/docs/) | iNaturalist | near-real-time | ok | 6 min | 0.69 to 1.2 s | per observation, mostly CC BY-NC | People excluded by taxon. Positions rounded to 100 m, obscured ones to 0.1 degree and kept obscured. No observer names; photos only when CC… |
| [Asteroid close approaches](https://ssd-api.jpl.nasa.gov/doc/cad.html) | NASA JPL CNEOS | scheduled | ok | 20 h | 0.36 to 0.64 s | US Government work, public domain | Sizes are a range inferred from brightness. |
| [Moon, planets, meteor showers, eclipses](https://www.imo.net/) | Computed (Meeus; JPL approximate elemen… | scheduled | starting | – | – | own computation | Moon 0.02 degree, planets a few arcminutes; planet magnitudes rough. |
| [Satellites overhead and ISS/Tiangong/Hubble passes](https://celestrak.org/NORAD/documentation/gp-data-formats.php) | CelesTrak + local SGP4 | live | starting | – | 0.46 to 3.8 s | free, credit CelesTrak (as commonly published by the provid… | Basis is estimated. Near-Earth orbits only. Elements refreshed every 6 h (limit 1 per 2 h). Reboosts shift passes by seconds to minutes unt… |
| [Valley Metro buses and light rail](https://www.phoenixopendata.com/dataset/general-transit-feed-specification) | Valley Metro, published by the City of … | live | starting | – | newest position 14 s ol… | Creative Commons Attribution (feed); Open Data Commons Attr… | The address carries an access key that the City of Phoenix prints in its public listing; it is not a private one. The listing says the feed… |
| [Open Waters AIS](https://openwaters.io/api/ais/) | Open Waters | live | – | – | median 40 s, 90% under … | Free personal use, beta, no SLA. Volunteer-receiver data CC… | Depends on volunteer receivers near the harbor; one station supplies most positions. Aids to navigation and base stations are dropped. Boat… |
| [Salt River gauge](https://api.waterdata.usgs.gov/ogcapi/v0/) | USGS Water Data | near-real-time | ok | 11 min | 0.3 s; newest reading a… | US Government work, public domain | Provisional data. The river is dry or nearly so for much of the year. |
| [Current weather at the city's centre](https://open-meteo.com/en/docs) | Open-Meteo | near-real-time | ok | 12 min | – | CC BY 4.0, non-commercial free tier | A weather model, not a station: readings are marked estimated. A city with its own weather service replaces this feed with one of the same … |
| [Weather watches and warnings](https://www.weather.gov/documentation/services-web-api) | National Weather Service | live | starting | – | 1.1 s | US Government work, public domain | Civil and AMBER messages are left out. Alerts issued for a whole zone have no position on the map. |

## Baked into the city (5)

| Source | Provider | License | Result | Limitations |
|---|---|---|---|---|
| [City, town and community limits around Phoenix](https://tigerweb.geo.census.gov/) | US Census Bureau, TIGERweb | US Government work, public domain | 50 places besides Phoenix inside the bounds | Clipped to the map and simplified to about 9 m. |
| [Existing vegetation type (LANDFIRE 2025)](https://landfire.gov/vegetation/evt) | LANDFIRE: USDA Forest Service and US De… | US Government work, public domain | 14 plant communities used; the palo verde and cactus one holds 80% of 1,961 recorded saguaro sites on a third of the land | It says what community grows in a place, not where each plant stands: desert plants are scattered at random in proportions chosen… |
| [Mesa tree inventory](https://services2.arcgis.com/1gVyYKfYgW5Nxb1V/arcgis/rest/services/Mesa_AZ_iTree_Inventory_WFL1/FeatureServer) | City of Mesa with West Coast Arborists,… | Public, for general reference; any use must cite … | 33,311 trees | It has no usable heights, so they are estimated from the trunk. Trees on private land are not in it. |
| [Tempe tree inventory](https://tempegov.maps.arcgis.com/home/item.html?id=591453dd2c0d47e3b933fec672959276) | City of Tempe with West Coast Arborists… | Creative Commons Attribution 4.0; must cite the C… | 27,741 records, 27,700 of them trees | As surveyed by July 2024. Trees on private land are not in it. Each is drawn as one of seven kinds, chosen by genus. |
| [Urban villages of Phoenix](https://egishub-phoenix.hub.arcgis.com/datasets/b0c538c2007d4da98aabbe2a25207035_0) | City of Phoenix | Creative Commons Attribution | 15 villages, 15 of them inside the bounds | Clipped to the map and simplified to about 9 m. The village of Paradise Valley is labelled "Paradise Valley Village", to tell it … |
