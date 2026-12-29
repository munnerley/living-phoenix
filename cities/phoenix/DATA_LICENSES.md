# Data licenses and attribution for Living Phoenix

The [MIT license](../../LICENSE) covers the code in this repository. It does not cover the data or the 3D models. Every source keeps its own terms: this page
says what they ask for, and [DATA_SOURCES.md](DATA_SOURCES.md) lists every source with its limits.

## The map

The map is made from OpenStreetMap and Overture Maps data, so it falls under the [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
Keep this attribution with any copy:

- © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL): streets, rail, water, land use, runways, place names, and most building outlines
- © [Overture Maps Foundation](https://overturemaps.org/) (ODbL): building outlines, with some from Microsoft and Esri
- US Geological Survey, 3D Elevation Program (public domain): building heights, roof shapes and trees from the 2020 laser survey
- US Department of Agriculture, National Agriculture Imagery Program (public domain, credit asked for): ground and roof colors from the 2025 aerial photographs,
  read from [AZGeo](https://azgeo.az.gov/), the State of Arizona's map service
- [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) by Mapzen: ground heights, from 3DEP, SRTM and GMTED2010 data courtesy of the US Geological Survey
- City of Phoenix (CC BY): urban villages. US Census Bureau (public domain): city, town and community limits
- LANDFIRE, USDA Forest Service and US Department of the Interior (public domain): which desert plants grow where
- Arizona Department of Transportation, 2024 Highway Performance Monitoring System (no license stated, published "as is"): how many vehicles each road carries
- US Environmental Protection Agency (public domain): how traffic spreads over the hours of a day

Kinds of tree come from:

- City of Tempe with West Coast Arborists, Inc. (CC BY 4.0)
- City of Mesa with West Coast Arborists, Inc. (public, for general reference; the City of Mesa must be cited)
- Mesa Community College and Arizona State University (no terms stated; shown with credit)
- a public copy of a Phoenix park and street tree list (no terms or owner stated; see below)

## The 3D models

All of them are by [Next Lab](https://nextlab.asu.edu/) at Arizona State University, and were supplied for this map by [Dan Munnerley](https://munnerley.com).
[MODELS.md](MODELS.md) lists them.

| Models | License |
|---|---|
| Hospitals and schools (Valley Campuses), airfields and malls (Airfields and Malls), parks and churches (Parks and Churches), golf courses (Valley Golf, Valley Golf Expansion) | ODbL 1.0, as the packs state: made from OpenStreetMap and Overture Maps outlines |
| All the others | None stated in the files. Their positions come from OpenStreetMap and Overture Maps (ODbL) |

## Live feeds

| Source | Terms |
|---|---|
| Valley Metro, published by the City of Phoenix (buses, light rail, stop times, service alerts) | Creative Commons Attribution for the live positions, the stop times and the alerts, Open Data Commons Attribution for the schedule |
| [City of Phoenix](https://www.phoenixopendata.com/) (street closures and restrictions, parking meters, traffic counts, fire calls and the street map they are placed with, parks and city golf courses) | Creative Commons Attribution |
| [City of Tempe](https://data.tempe.gov/) (crashes, traffic counts, public art, parks) | CC BY 4.0. The photographs of the art are not shown |
| US Department of Energy, [Alternative Fuels Data Center](https://afdc.energy.gov/stations/) (charging stations) | US Government work, public domain; credit asked for |
| City of Mesa (street work and closures from mTrac, commercial building permits) | City of Mesa [open data license](https://data.mesaaz.gov/stories/s/2dcd-j2nx/): use, change and publication allowed, and the City of Mesa must be named as the source |
| [adsb.lol](https://adsb.lol/) (aircraft) | ODbL 1.0. The live site uses this one. Without `AIRCRAFT_PROVIDER=adsb.lol` a copy asks adsb.fi first, which is for personal, non-commercial use and must be cited and linked |
| [Virtual Radar Server standing data](https://github.com/vradarserver/standing-data) (airline routes) | CC0 1.0 |
| [OurAirports](https://ourairports.com/data/) (airports, runway ends) | Public domain |
| [City of Phoenix Aviation Department](https://www.phoenixopendata.com/dataset/aviation-flight-information) (which terminal an airline uses) | Open Data Commons Attribution |
| [Open-Meteo](https://open-meteo.com/) (current weather, wind by the rivers and over the map) | CC BY 4.0; the free service is for non-commercial use |
| National Weather Service (warnings, airport weather stations and the Salt River Project's, cloud cover), US Geological Survey (river gauges, earthquakes), NASA JPL (asteroids) | US Government work, public domain. River readings are provisional |
| [NOAA GOES satellites](https://registry.opendata.aws/noaa-goes/) (where the clouds are, lightning) | US Government work, public domain; read from NOAA's open data on AWS |
| [RainViewer](https://www.rainviewer.com/api.html) (rain on the weather radars) | Free for personal and educational use. The words "Weather data by RainViewer" with a link must be shown: they are in the credits, and the layer names it |
| [Iowa Environmental Mesonet](https://mesonet.agron.iastate.edu/disclaimer.php), Iowa State University (one recorded NOAA radar picture, shown only by an address with `?trial` in it) | Public domain; credit appreciated |
| [National Interagency Fire Center](https://data-nifc.opendata.arcgis.com/) (the outline of the 2024 Wildcat Fire, shown only by an address with `?trial` in it) | Public; see [SOURCE_ACCESS.md](SOURCE_ACCESS.md), entry 14 |
| [iNaturalist](https://www.inaturalist.org/) (wildlife) | Observations carry their observers' licenses. Facts and links are shown, and photos only under a Creative Commons license or CC0. A sighting’s own photo is credited by its license and a link to its iNaturalist page, which names its maker, so that no person’s name stands beside a place and time here. Where it may not be shown, iNaturalist’s picture of the species is, with its maker’s credit. Many of these licenses are for non-commercial use only: a commercial copy of this site must leave those photos out |
| [CelesTrak](https://celestrak.org/) (satellites) | Free, credit CelesTrak |
| [TomTom](https://docs.tomtom.com/legal/terms-and-conditions) (live traffic speeds, only where a copy has its own key) | TomTom's terms and conditions. © TomTom and © OpenStreetMap are shown on the map, and TomTom's full notice in About. Speeds go from TomTom straight to each visitor's browser, and none are stored or passed on. See below |

Stations are made from the Valley Metro timetable (Open Data Commons Attribution). Venues are placed from OpenStreetMap (ODbL), and five of them by their street address

Tower hours and runway lights are from the Federal Aviation Administration's airport records (US Government work, public domain). The stands at Sky Harbor's gates are from OpenStreetMap (ODbL). Shows and games are Ticketmaster's, read with a key under its API terms and not kept once they are over; without a key none are shown. Links to a venue's own page are only links: those pages are not read.
with the US Census Bureau's address finder (public domain).

The places along the Lower Salt River come from OpenStreetMap (ODbL), USDA aerial photographs, the Tonto National Forest's pages, and facts from the paddling guides
RiverBrain, Kayaking the Salt River and Simply Wander. Each place names its own sources when you click it. Nothing was taken from a GPS track.

## Sources whose terms are not stated

They are included because they are openly published and this is a small non-commercial experiment. Any of them will be removed if its publisher asks.

- **Phoenix park and street trees (Tree_Keeper):** it reads like a City of Phoenix inventory, but the copy was put online in 2020 by an account outside the City, with no
  terms. Permission, or the City's own copy, is still needed.
- **Arboretum lists** of Mesa Community College and Arizona State University.
- **Arizona State University's events calendar:** a public feed with no terms. Titles, times, places and links are shown, and no contact details.
- **Arizona DOT's traffic counts:** openly published with a disclaimer of warranty, but no license.
- **TomTom's live traffic:** its terms are stated, but written for apps that manage moving things. Ask TomTom whether a public map like this one is covered before
  switching it on for visitors.
- **AZGeo's photograph service:** the photographs are public domain, but the service states no terms of its own.

Living Phoenix is an independent experiment, not affiliated with or endorsed by any data provider. Names and marks belong to their owners.
Not for navigation, safety or travel decisions.
