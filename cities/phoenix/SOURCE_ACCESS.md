# Source access register for the Living Phoenix scope of work

What it would take to use each of the 40 entries in the [scope of work](SCOPE_OF_WORK.md): 28 sources and 12 official links. Every address was tried on
26 December 2026 with plain requests under a generic name, without a sign-in, a key or any personal details. Times are Phoenix time.

This is a planning record. Entries 05, 06, 10, 17, 24 and 28 are on the map. [DATA_SOURCES.md](DATA_SOURCES.md) lists what the map uses today, and
[DATA_LICENSES.md](DATA_LICENSES.md) gives the credits it owes. The terms are summarized by a reader, not a lawyer: open the page linked
in each entry before relying on them.

## Where things stand

| State | Sources | Entries |
| --- | --- | --- |
| Built | 6 | 05, 06, 10, 17, 24, 28 |
| Ready to build | 9 | 03, 04, 11, 13, 14, 16, 19, 20, 26 |
| Needs a key that Dan must request | 3 | 01, 23, 25 |
| Needs permission or clearer terms | 7 | 02, 07, 08, 09, 15, 21, 22 |
| Blocked | 3 | 12, 18, 27 |

Four things here differ from the scope:

- **Phoenix permits (27) are not current.** The service answers, but its newest permit is from June 2022.
- **Phoenix street restrictions (10) are cleared.** The city publishes them under Creative Commons Attribution.
- **Chandler (22) and ShapePHX (27) hold names or phone numbers**, like Mesa permits (28) and Glendale (21). Requests must name the wanted fields and never ask for all of them.
- **County reports (07, 08, 09) are free to use but come with a line against changing them.** One question to the Flood Control District settles all three.

## All 28 sources

| No. | Source | State | What blocks it |
| --- | --- | --- | --- |
| [01](#01) | AirNow | Needs a key | Dan to request a free key and agree to the guidelines |
| [02](#02) | ADOT events | Needs permission | Terms allow non-commercial public safety use only |
| [03](#03) | NWS HeatRisk | Ready | None. Experimental, so it may change without notice |
| [04](#04) | NOAA MRMS radar | Ready | None. A trial at phone size is done with a recorded frame |
| [05](#05) | Trip updates | Built | None. Fetched only while someone has a vehicle selected |
| [06](#06) | Service alerts | Built | None |
| [07](#07) | Rainfall totals | Needs permission | County wording on changes is unclear |
| [08](#08) | Wash and basin data | Needs permission | County wording on changes is unclear |
| [09](#09) | County weather | Needs permission | County wording on changes is unclear |
| [10](#10) | Phoenix street restrictions | Built | None |
| [11](#11) | Hourly forecast | Ready | None |
| [12](#12) | ADEQ dust forecasts | Blocked | Refuses automated requests; terms not found |
| [13](#13) | Fire locations | Ready | None. No current fires near the Valley to test with |
| [14](#14) | Fire perimeters | Ready | None. A trial at phone size is done with a 2024 fire |
| [15](#15) | Waze reports | Needs permission | Redistribution is limited to authorized partners |
| [16](#16) | NOAA smoke plumes | Ready | None |
| [17](#17) | Mesa mTrac | Built | None. Two fields must be left out |
| [18](#18) | AZMet | Blocked | A day behind, and its website is failing |
| [19](#19) | Forest Service orders | Ready | None, through the map service |
| [20](#20) | NOAA river forecasts | Ready | None |
| [21](#21) | Glendale street closures | Needs permission | No license found; the layer holds contact details |
| [22](#22) | Chandler street restrictions | Needs permission | License text not found; the layer holds contact details |
| [23](#23) | NASA FIRMS | Needs a key | Dan to request a free map key |
| [24](#24) | NWS stations | Built | None. Seven Salt River Project stations are on the map |
| [25](#25) | AZ511 devices | Needs a key | Dan to make an account; picture rights to be asked |
| [26](#26) | Airport weather | Built | None. Ten airports are on the map |
| [27](#27) | Phoenix ShapePHX permits | Blocked | The layer stopped in June 2022 |
| [28](#28) | Mesa building permits | Built | None. Four fields must be left out |

## The 12 official links

These open the agency's own page. None needs a key, and nothing from them is copied, so no credit or limit applies beyond naming the agency.
A page that refused the automated check may still open for a person; those were not opened in a browser.

| No. | Link | Address | Check on 26 Dec 2026 | What blocks it |
| --- | --- | --- | --- | --- |
| L1 | MAG heat relief | [Heat Relief Network](https://hrn.azmag.gov/); [statewide locator](https://azgeo-data-hub-agic.hub.arcgis.com/apps/c5bdf9ab90894e1baa5860c450dedb3b) | The MAG page refused the automated check (403). The statewide locator answered; its listing changed on 23 Nov 2026. | It is seasonal: check the sites and hours again before each summer. Showing sites on the map needs permission from MAG and the state health department. |
| L2 | County air map | [Maricopa County air quality](https://fcd.maricopa.gov/1643/Air-Quality-Status-and-Monitoring) | Answered. | None as a link. |
| L3 | Power outage maps | [SRP](https://myaccount.srpnet.com/power/MyAccount/Outages); [APS](https://www.aps.com/outage) | APS answered. SRP refused the automated check (403). | None as links. No open data was found for either. |
| L4 | State bulletins | [Arizona Emergency Information Network](https://ein.az.gov/) | Refused the automated check (403). | None as a link. |
| L5 | Drinking water notices | [ADEQ public notices](https://air.azdeq.gov/drinking-water-public-notices) | Refused the automated check (403). | None as a link. |
| L6 | Phoenix trail heat safety | [City of Phoenix](https://www.phoenix.gov/administration/departments/parks/activities-facilities/trails/heat-safety.html) | Answered. The scope gives a `web-prod` address; this public one serves the same page. | None. Use the public address. |
| L7 | Tempe and Scottsdale street restrictions | [Tempe](https://www.tempe.gov/government/transportation-and-sustainability/transportation/streets-signals-traffic/street-closures-restrictions); [Scottsdale](https://www.scottsdaleaz.gov/transportation/traffic-restrictions) | Scottsdale answered. Tempe refused the automated check (403). | None as links. |
| L8 | Surprise road projects | [City of Surprise](https://surpriseaz.gov/road-projects-traffic-restrictions) | Answered. | None as a link. |
| L9 | SRP releases and storage | [Daily water report](https://streamflow.watershedconnection.com/Dwr) | Answered. | None as a link. Reuse terms were not looked for. |
| L10 | Public-land fire restrictions | [wildlandfire.az.gov](https://wildlandfire.az.gov/fire-restrictions) | Refused the automated check (403). | None as a link. |
| L11 | FAA airport status | [Sky Harbor](https://www.fly.faa.gov/fly/flyfaa/flyfaaindex?ARPT=PHX&p=1); [national page](https://nasstatus.faa.gov/) | Both answered. | None as links. |
| L12 | Central Arizona Project operations | [CAP water operations](https://www.cap-az.com/cap-system/water-operations/) | Answered. | None as a link. |

## Each source in detail

<a id="01"></a>

### 01 AirNow

- **Address:** [Web services](https://docs.airnowapi.org/webservices)
- **Key:** Yes, free, tied to an account.
- **Terms and credit:** [AirNow Data Exchange Guidelines](https://docs.airnowapi.org/docs/DataUseGuidelines.pdf), August 2025. Credit the state, local or tribal agency first, then the EPA AirNow program. Say that the data is preliminary.
- **Changes allowed:** Values, forecasts and advisories must be passed on as received, with the official index and its colors.
- **Limits:** A fixed number of requests an hour for each key and service, shown in the documentation after sign-in. Observations change hourly, so keep each answer for an hour.
- **Last real sample:** None: nothing is returned without a key.
- **What blocks it:** The key. The guidelines also ask users to return a signed form and keep their contact details current.

<a id="02"></a>

### 02 ADOT events

- **Address:** [Feature service](https://services6.arcgis.com/clPWQMwZfdWn4MQZ/arcgis/rest/services/ADOT_Traffic_Events/FeatureServer), from the [AZGeo listing](https://azgeo-data-hub-agic.hub.arcgis.com/maps/bbbc856916104f7fb20cae59638c8bf0)
- **Key:** No.
- **Terms and credit:** Arizona 911 Program: non-commercial use for public safety and emergency response; no unauthorized redistribution; access can end at any time. Credit: ADOT.
- **Changes allowed:** Not stated. Redistribution is not allowed without permission.
- **Limits:** 2,000 records a request.
- **Last real sample:** 26 Dec 2026, 6:20 PM: 1,990 events in the map area, the newest changed at 6:19 PM.
- **What blocks it:** Written permission from the Arizona 911 Program, or the AZ511 events service (entry 25), which has its own key and terms.

<a id="03"></a>

### 03 NWS HeatRisk

- **Address:** [Image service](https://mapservices.weather.noaa.gov/experimental/rest/services/NWS_HeatRisk/ImageServer); [files](https://www.wpc.ncep.noaa.gov/heatrisk/data.html)
- **Key:** No.
- **Terms and credit:** Public domain. Do not claim it as our own, suggest the Weather Service endorses the map, or present altered content as official ([terms](https://www.weather.gov/disclaimer)). Credit: National Weather Service.
- **Changes allowed:** Resizing and reprojecting are fine. Keep the five official categories, their names and colors.
- **Limits:** None published. New files come a few times a day.
- **Last real sample:** 26 Dec 2026, 6:17 PM: seven days, from 27 December to 2 January. Downtown Phoenix is 0, little to no risk, on the first day.
- **What blocks it:** Nothing. Mark it as experimental.

<a id="04"></a>

### 04 NOAA MRMS radar

- **Address:** [Map service](https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity/MapServer) for the newest frame; [image service](https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity_time/ImageServer) with times
- **Key:** No.
- **Terms and credit:** Public domain. Do not claim it as our own, suggest the Weather Service endorses the map, or present altered content as official ([terms](https://www.weather.gov/disclaimer)). Credit: National Weather Service. The service asks for NOAA and the National Weather Service by name.
- **Changes allowed:** Cropping and reprojecting are fine. Do not invent frames between two real ones.
- **Limits:** None published. A new frame every five minutes. The description promises four hours of frames; two were listed.
- **Last real sample:** 26 Dec 2026: frames from 3:57 to 5:58 PM. The picture of the Valley was empty, as there was no rain.
- **What blocks it:** Nothing. The times come from the image service, not from the map service.

<a id="05"></a>

### 05 Trip updates

- **Address:** `realtime_trip_updates` in the [Transitland record](https://github.com/transitland/transitland-atlas/blob/main/feeds/transitdata.phoenix.gov.dmfr.json); [dataset](https://www.phoenixopendata.com/dataset/general-transit-feed-specification)
- **Key:** The address carries a key that the publisher itself makes public.
- **Terms and credit:** Creative Commons Attribution, on [Phoenix Open Data](https://www.phoenixopendata.com/). Credit: Valley Metro and the City of Phoenix.
- **Changes allowed:** Yes, with credit.
- **Limits:** None published. Poll no faster than the vehicle feed already does.
- **Last real sample:** 26 Dec 2026, 6:20 PM: 445 trips.
- **What blocks it:** Nothing. On the map since 28 December 2026, in the panel of a bus or train.

<a id="06"></a>

### 06 Service alerts

- **Address:** `realtime_alerts` in the same record as entry 05
- **Key:** As entry 05.
- **Terms and credit:** Creative Commons Attribution, on [Phoenix Open Data](https://www.phoenixopendata.com/). Credit: Valley Metro and the City of Phoenix.
- **Changes allowed:** Yes, with credit. Keep the wording of each alert.
- **Limits:** None published.
- **Last real sample:** 26 Dec 2026, 6:20 PM: 22 alerts.
- **What blocks it:** Nothing.

<a id="07"></a>

### 07 Rainfall totals

- **Address:** [Text report](https://alert.fcd.maricopa.gov/alert/Rain/prpt.txt); [station locator](https://www.fcd.maricopa.gov/750/Find-an-ALERT-Station)
- **Key:** No.
- **Terms and credit:** The Flood Control District says its data is in the public domain and free for the public to use, and also that it "may not be modified in form or content" ([disclaimer](https://www.vendors.maricopa.gov/753/Disclaimer)). Credit: Flood Control District of Maricopa County.
- **Changes allowed:** Unclear: see the terms.
- **Limits:** None published. The report is made again every few minutes.
- **Last real sample:** 26 Dec 2026, 6:14 PM: 15-minute to 72-hour totals for every gauge, all zero.
- **What blocks it:** Written word from the District that showing single readings from the report on a map, unchanged, is allowed. Gauge positions come from the locator, a separate file.

<a id="08"></a>

### 08 Wash and basin data

- **Address:** [Text report](https://alert.fcd.maricopa.gov/alert/Flow/eocdata.txt)
- **Key:** No.
- **Terms and credit:** The Flood Control District says its data is in the public domain and free for the public to use, and also that it "may not be modified in form or content" ([disclaimer](https://www.vendors.maricopa.gov/753/Disclaimer)). Credit: Flood Control District of Maricopa County.
- **Changes allowed:** Unclear: see the terms.
- **Limits:** None published.
- **Last real sample:** 26 Dec 2026, 6:00 PM. Most gauges read zero. Ellsworth Channel sent nothing, Dreamy Draw Dam last reported at noon, and dashes stand for a value that is not measured: the three cases that must look different.
- **What blocks it:** Written word from the District that showing single readings from the report on a map, unchanged, is allowed.

<a id="09"></a>

### 09 County weather

- **Address:** [Text report](https://alert.fcd.maricopa.gov/alert/Wx/wcurrent.txt)
- **Key:** No.
- **Terms and credit:** The Flood Control District says its data is in the public domain and free for the public to use, and also that it "may not be modified in form or content" ([disclaimer](https://www.vendors.maricopa.gov/753/Disclaimer)). Credit: Flood Control District of Maricopa County. The report calls itself preliminary and unedited.
- **Changes allowed:** Unclear: see the terms.
- **Limits:** None published. Most sensors report every 15 minutes; pressure and sun every 30.
- **Last real sample:** 26 Dec 2026, 6:17 PM: for example City of Glendale, 59 °F and 29% humidity.
- **What blocks it:** Written word from the District that showing single readings from the report on a map, unchanged, is allowed. The report names stations but gives no positions.

<a id="10"></a>

### 10 Phoenix street restrictions

- **Address:** [Map service](https://maps.phoenix.gov/pub/rest/services/Public/TrafficRestrictions/MapServer), layers 0 and 1
- **Key:** No.
- **Terms and credit:** Creative Commons Attribution, on [Phoenix Open Data](https://www.phoenixopendata.com/). Credit: City of Phoenix.
- **Changes allowed:** Yes, with credit.
- **Limits:** 2,000 records a request. Updated hourly.
- **Last real sample:** 26 Dec 2026: 998 restrictions along streets, some planned as far ahead as April 2027.
- **What blocks it:** Nothing. The scope had it as conditional; the license settles that.

<a id="11"></a>

### 11 Hourly forecast

- **Address:** `api.weather.gov/gridpoints/PSR/{x},{y}/forecast/hourly` ([documentation](https://www.weather.gov/documentation/services-web-api))
- **Key:** No. A User-Agent header is asked for.
- **Terms and credit:** Public domain. Do not claim it as our own, suggest the Weather Service endorses the map, or present altered content as official ([terms](https://www.weather.gov/disclaimer)). Credit: National Weather Service.
- **Changes allowed:** Units may be converted. Keep the hour each value is for.
- **Limits:** Not published. Keep each answer for as long as its headers say.
- **Last real sample:** 26 Dec 2026: 156 hours, updated at 3:57 PM; 65 °F for the hour from 5 PM.
- **What blocks it:** Nothing.

<a id="12"></a>

### 12 ADEQ dust forecasts

- **Address:** [Forecast folder](https://static.azdeq.gov/aqd/forecast/data/)
- **Key:** Not known.
- **Terms and credit:** Not found.
- **Changes allowed:** Not known.
- **Limits:** Not known.
- **Last real sample:** None. HTTP 403 with a bot check on 26 Dec 2026, twice.
- **What blocks it:** ADEQ would have to allow the server and state its terms. Link to the agency until then.

<a id="13"></a>

### 13 Fire locations

- **Address:** [Feature service](https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer)
- **Key:** No.
- **Terms and credit:** No reuse limit is stated; there is a no-warranty notice, and the data must not be used as a legal document. Credit: National Interagency Fire Center, with the agencies the listing names (Interior's Office of Wildland Fire, Forest Service, Park Service, Fish and Wildlife Service, Bureau of Indian Affairs, Bureau of Land Management, state foresters, US Fire Administration).
- **Changes allowed:** Yes. Keep wildfires, prescribed burns and complexes apart.
- **Limits:** 2,000 records a request.
- **Last real sample:** 26 Dec 2026, 5:56 PM: 174 incidents nationwide, none in the map area.
- **What blocks it:** Nothing.

<a id="14"></a>

### 14 Fire perimeters

- **Address:** [Feature service](https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer)
- **Key:** No.
- **Terms and credit:** No reuse limit is stated; there is a no-warranty notice, and the data must not be used as a legal document. Credit: National Interagency Fire Center, with the agencies the listing names (Interior's Office of Wildland Fire, Forest Service, Park Service, Fish and Wildlife Service, Bureau of Indian Affairs, Bureau of Land Management, state foresters, US Fire Administration).
- **Changes allowed:** Yes. Outlines may be simplified; say when each was mapped.
- **Limits:** 2,000 records a request. Ask for simplified outlines: the full Wildcat Fire has 2,577 points, and the trial uses 248 of them.
- **Last real sample:** 26 Dec 2026: none in the map area. The trial uses the final outline of the 2024 Wildcat Fire (2024-AZTNF-000559) from the all-years layer.
- **What blocks it:** Nothing.

<a id="15"></a>

### 15 Waze reports

- **Address:** [AZGeo listing](https://azgeo-data-hub-agic.hub.arcgis.com/maps/8277f30633284c3ab5fcf132e0abdece)
- **Key:** No for the service; its terms need a partner agreement.
- **Terms and credit:** Waze for Cities terms. Raw data may not be passed on outside authorized partners. Credit line: "Data provided by Waze through the Waze for Cities Program." The page of terms the listing points to no longer exists.
- **Changes allowed:** Not allowed without an agreement.
- **Limits:** Not known.
- **Last real sample:** Not taken, because of the terms. The service description answered on 26 Dec 2026.
- **What blocks it:** A partner agreement with Waze. Best left out: ADOT and city records cover most of it.

<a id="16"></a>

### 16 NOAA smoke plumes

- **Address:** [Hazard Mapping System](https://www.ospo.noaa.gov/products/land/hms.html); daily files in `satepsanone.nesdis.noaa.gov/pub/FIRE/web/HMS/Smoke_Polygons`
- **Key:** No.
- **Terms and credit:** US Government work, public domain. No separate terms were found. Credit: NOAA/NESDIS Satellite Analysis Branch.
- **Changes allowed:** Yes. Keep light, medium and heavy, and never turn them into an air quality index.
- **Limits:** None published. The day's file grows as analysts add to it.
- **Last real sample:** 26 Dec 2026: the day's file, updated 5:40 PM.
- **What blocks it:** Nothing.

<a id="17"></a>

### 17 Mesa mTrac

- **Address:** [Map service](https://gis.mesaaz.gov/s_mesaaz/rest/services/Transportation/mTrac/MapServer), layers 1–3 now, 5–7 later
- **Key:** No.
- **Terms and credit:** City of Mesa [open data license](https://data.mesaaz.gov/stories/s/2dcd-j2nx/): copying, publishing, changing and commercial use are all allowed. Credit: the City of Mesa must be named as the source on every product.
- **Changes allowed:** Yes, with credit.
- **Limits:** 1,000 records a request.
- **Last real sample:** 26 Dec 2026: 58 current street segments.
- **What blocks it:** Nothing. **Do not request** `Customer`, `Contractor` or `Comment`.

<a id="18"></a>

### 18 AZMet

- **Address:** `api.azmet.arizona.edu/v1/observations/hourly/{station}` ([guide](https://extension.arizona.edu/publication/programmatic-access-azmet-data-web-api))
- **Key:** No.
- **Terms and credit:** The disclaimer page answered 503. A search result says the data is a public service, free for lawful use, without warranty. Credit: Arizona Meteorological Network, University of Arizona.
- **Changes allowed:** Not known until the page can be read.
- **Limits:** Not published.
- **Last real sample:** 26 Dec 2026: the newest hour was 25 December, 8 PM. Phoenix Encanto, Phoenix Greenway and Desert Ridge are among the 35 stations.
- **What blocks it:** Current data, and terms that can be read. The website gave 503 on every try.

<a id="19"></a>

### 19 Forest Service orders

- **Address:** [Map service](https://apps.fs.usda.gov/fsgisx02/rest/services/r03/r03_ForestOrder_01/MapServer), layers 0 and 1. The feature service in the AZGeo listing is gone.
- **Key:** No.
- **Terms and credit:** No warranty, and not a legal document; it must not be used to decide legal boundaries or restrictions. Credit: USDA Forest Service, Southwestern Region.
- **Changes allowed:** Yes. Link each order to the official page, and call boundaries approximate.
- **Limits:** 2,000 records a request.
- **Last real sample:** 26 Dec 2026: 13 order areas on the Tonto National Forest touch the map, each with start, end and rescission dates.
- **What blocks it:** Nothing. Tell the AZGeo team that its listing points to a missing service.

<a id="20"></a>

### 20 NOAA river forecasts

- **Address:** `api.water.noaa.gov/nwps/v1/gauges` ([about](https://water.noaa.gov/about/api))
- **Key:** No.
- **Terms and credit:** Public domain. Do not claim it as our own, suggest the Weather Service endorses the map, or present altered content as official ([terms](https://www.weather.gov/disclaimer)). Credit: National Weather Service.
- **Changes allowed:** Units may be converted. Keep forecasts apart from readings.
- **Limits:** None published.
- **Last real sample:** 26 Dec 2026: 12 gauges in the map area. The forecast for the Salt River at 51st Avenue was issued at 9:03 AM.
- **What blocks it:** Nothing. The service writes a missing value as -999, which must never be shown as a number, and some gauges have no forecast.

<a id="21"></a>

### 21 Glendale street closures

- **Address:** [Map layer](https://gismaps.glendaleaz.com/gisserver/rest/services/Transportation/Road_Closures_Public/MapServer/0)
- **Key:** No.
- **Terms and credit:** No license is attached. The city calls its open data free to use, but its website is under copyright. Credit: City of Glendale.
- **Changes allowed:** Not stated.
- **Limits:** 2,000 records a request. Slow: 5.5 seconds an answer.
- **Last real sample:** 26 Dec 2026: 57 records, some planned for 28 to 31 December.
- **What blocks it:** A license from the city. **Do not request** `pocname`, `pocemail`, `pocphone`, `Creator`, `Editor`, `created_user` or `last_edited_user`: always name the wanted fields.

<a id="22"></a>

### 22 Chandler street restrictions

- **Address:** [Map service](https://gis.chandleraz.gov/portalserver/rest/services/TE/TrafficRestrictionsAll/MapServer), layer 0
- **Key:** No.
- **Terms and credit:** A second Chandler listing names a "City of Chandler Open Database License Agreement", without a link to its text. Credit: City of Chandler.
- **Changes allowed:** Not known until the text is found.
- **Limits:** 2,000 records a request.
- **Last real sample:** 26 Dec 2026: 165 records, the newest changed on 24 December.
- **What blocks it:** The license text. **Do not request** `FOREMAN`, `FOREMAN_CELL`, `INSPECTOR`, `CONTRACTOR`, `BARRICADE_CELL`, `CONSTRUCTIONMANAGER`, `JOBSITECONTACTNAME`, `JOBSITEPHONENO` or the user fields.

<a id="23"></a>

### 23 NASA FIRMS

- **Address:** [Area service](https://firms.modaps.eosdis.nasa.gov/api/area/)
- **Key:** Yes, free, by email address.
- **Terms and credit:** Open data. Acknowledge NASA FIRMS, and copy or link to its [disclaimer](https://nrt3.modaps.eosdis.nasa.gov/archive/FIRMS/README.pdf) when passing data on.
- **Changes allowed:** Yes. Call each point a detection, not a fire.
- **Limits:** 5,000 transactions in 10 minutes for each key; a large request counts as several.
- **Last real sample:** None: nothing is returned without a key.
- **What blocks it:** The key.

<a id="24"></a>

### 24 NWS stations

- **Address:** `api.weather.gov/stations/KPHX/observations/latest` ([documentation](https://www.weather.gov/documentation/services-web-api))
- **Key:** No. A User-Agent header is asked for.
- **Terms and credit:** Public domain. Do not claim it as our own, suggest the Weather Service endorses the map, or present altered content as official ([terms](https://www.weather.gov/disclaimer)). Credit: National Weather Service.
- **Changes allowed:** Units may be converted.
- **Limits:** Not published. The map asks every 10 minutes.
- **Last real sample:** 26 Dec 2026: 67 °F and clear at Sky Harbor, observed at 4:51 PM. The service runs behind: at 6:26 PM it still gave that report, while entry 26 already had the one from 5:51 PM.
- **What blocks it:** Nothing. Since 29 December 2026 the map takes the airports from entry 26, and from here the Salt River Project's stations. The service also lists about 200 of the county's flood gauges (see entry 09) and about 90 stations at people's homes, whose call signs name their owners: neither is used. NOAA's MADIS, where these readings come from, [asks to be told](https://madis.ncep.noaa.gov/madis_restrictions.shtml) when they are shown on a web page. It was told, and agreed by email on 29 December 2026: these seven stations may be shown on the public map, the credit the map gives is enough, and no other notice is needed. The answer covers these seven only.

<a id="25"></a>

### 25 AZ511 devices

- **Address:** [Developer page](https://www.az511.gov/developers/doc)
- **Key:** Yes, with a registered account.
- **Terms and credit:** The developer page states no license, and nothing about rights in camera pictures. Credit: ADOT, AZ511.
- **Changes allowed:** Not stated.
- **Limits:** 10 calls in 60 seconds.
- **Last real sample:** None: nothing is returned without a key.
- **What blocks it:** The key, and written word on showing camera pictures. Its events could stand in for entry 02.

<a id="26"></a>

### 26 Airport weather

- **Address:** `aviationweather.gov/api/data/metar` ([documentation](https://aviationweather.gov/data/api/))
- **Key:** No. A custom User-Agent is asked for.
- **Terms and credit:** Public domain. Do not claim it as our own, suggest the Weather Service endorses the map, or present altered content as official ([terms](https://www.weather.gov/disclaimer)). Credit: National Weather Service.
- **Changes allowed:** Units may be converted.
- **Limits:** 100 requests a minute and 400 entries a request. Browsers cannot call it directly, so it must go through the server.
- **Last real sample:** 26 Dec 2026: nine Valley airfields, eight with the 6 PM report and Goodyear with the 5 PM one.
- **What blocks it:** Nothing. On the map since 29 December 2026.

<a id="27"></a>

### 27 Phoenix ShapePHX permits

- **Address:** [Map service](https://mapportal.phoenix.gov/pds/rest/services/ShapePHX/ShapePHXPermitsPoints/MapServer)
- **Key:** No.
- **Terms and credit:** No license is attached, and the permits were not found on Phoenix Open Data. Credit: City of Phoenix, Planning and Development.
- **Changes allowed:** Not stated.
- **Limits:** 2,000 records a request.
- **Last real sample:** 26 Dec 2026: 3,734 permits, but the newest was issued on 29 June 2022 and none is from 2026. The description still says it is updated weekly.
- **What blocks it:** A current source. Ask the department where the weekly data went. **Do not request** `CONTACT` or `OWNER_NAME`.

<a id="28"></a>

### 28 Mesa building permits

- **Address:** [Dataset m2kk-w2hz](https://data.mesaaz.gov/Development-Services/Building-Permits-Commercial-Residential-and-Signs-/m2kk-w2hz)
- **Key:** No. A free app token raises the limit.
- **Terms and credit:** City of Mesa [open data license](https://data.mesaaz.gov/stories/s/2dcd-j2nx/): copying, publishing, changing and commercial use are all allowed. Credit: the City of Mesa must be named as the source on every product.
- **Changes allowed:** Yes, with credit.
- **Limits:** Shared limits without a token.
- **Last real sample:** 26 Dec 2026: updated at 12:58 PM; the newest permit was issued on 24 December.
- **What blocks it:** Nothing. **Do not request** `applicant`, `contractor_name`, `contractor_address` or the free text in `description_of_work`.
