# Living Phoenix scope of work

Arizona State University, Next Lab / Proposed release plan / Version 1.0

*Planning draft, December 26, 2026. This is a proposal: what it describes is not on the map unless the [README](../../README.md) says so.*

Give Phoenix-area residents a way to select a place in [Living Phoenix](https://phoenix.nextlab.bot/) and see what has changed, when it was last reported and who can confirm it. A rider waiting in Mesa should be able to check the next bus, see the nearest air reading and find an official cooling resource without losing their place on the map.

### Decision requested

Approve a two-week discovery and prototype period of **160 team hours**. At its close, review the working example, source permissions, operating cost and student capacity before committing to the remaining work. No purchase, release date or staffing assignment is assumed.

### Proposed delivery

| Phase | Resident question | Result |
| --- | --- | --- |
| 1. Breathe | What are conditions near me? | Air readings, heat risk and local forecasts. |
| 2. Monsoon | Where has the storm moved? | Radar timeline, local rain and wash reports. |
| 3. Move | Has my trip changed? | Stop predictions, disruptions and verified road restrictions. |
| 4. Explore | What has changed near the river or trails? | Fires, smoke, forest orders and water reports. |
| 5. Live | What services or projects are nearby? | Heat relief, utility notices and recent permit activity. |

### Scope and effort

The base plan spans **16 delivery weeks and 1,280 team hours**, followed by 24 hours of support over two weeks. It covers five map features, 19 candidate data integrations with no identified access fee, 12 official resource entries and a documented decision on nine additional candidates.

The 19 include feeds with keys or display conditions. A source can enter production only after verification. The sponsor must accept any substitution. Report approved alternatives separately from completed integrations.

The five phase briefs can be assigned separately. Source numbers match the December 26 Living Phoenix data catalogue. Phase order reflects delivery dependencies, while the numbers retain the original resident-value ranking.

## The resident experience

Build one location panel shared by all five phases. Preserve the miniature city as the starting point. Keep the first screen quiet until someone selects a place, a stop or a layer.

### From a map tap to a useful answer

| Interaction | Required response |
| --- | --- |
| Choose a place | Support a map tap, keyboard selection from a searchable place list, and optional device location. Keep manual selection available if location is refused. Show the chosen place and city. |
| Read the summary | Show up to three relevant items. Give current official notices first, then the selected topic and nearby observations. Keep a route alert attached to the affected route. |
| Inspect the evidence | Show the agency, observation or issue time, valid period, units, distance to the station when relevant and a link to the original source. Label a forecast, estimate or simulation in plain language. |
| Explore further | Switch topics without resetting the camera. Allow a second place for a side-by-side air or weather comparison. On phones, stack the two results and preserve their labels. |
| Return to the scene | Close the panel to restore focus and the earlier map position. Turning off a layer removes its symbols, legend and background animation. |

### Coverage and accessibility

Test downtown Phoenix, a Mesa transit stop, a Chandler corridor, a Glendale venue, Surprise, the Lower Salt River and a point outside coverage. In the West Valley, an empty street feed must say which city it covers. Do not imply every city publishes the same information.

Provide a text list equivalent to the map for new information. Target [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) for new controls and panels. Support keyboard navigation, visible focus, screen readers, reduced motion, 200% text zoom and a 360-pixel-wide view. Pair every color scale with text or symbols.

### Location and privacy

Ask for location only after a resident selects that option. Keep precise coordinates in browser memory, use regional data caches and send only required coarse queries. Exclude location history, names, contacts and free-text incident reports from logs and analytics. Clear the selection when the session ends.

### Shade study for the heat relief pilot

At two Valley Metro stops, compare the existing tree inventory and modeled building shadows with site photographs at a known time. Show the result as a design study. Document missing trees, seasonal differences and model age before considering a public shade layer. Shade-based routing remains outside this release.

## Discovery and technical foundation

Weeks 1–2 / 160 team hours / Technical lead with student developers and design lead

Start from the [Phoenix source registry](https://github.com/munnerley/living-phoenix/blob/755c2486a0a7f73b01f3923bfd8a759e2621b673/cities/phoenix/DATA_SOURCES.md) at commit 755c248. It lists 13 integrated entries, 22 built into the map and three awaiting credentials. Preserve existing layers and controls. Confirm the deployed version and create a staging branch from the agreed baseline.

### First working example

Carry one NWS observation through the existing server, map marker and accessible location panel. Demonstrate a successful reading, an old reading, a provider outage and recovery. Test one radar frame and one fire polygon on a phone before committing to animated overlays.

### Engineering requirements

| Component | Implementation and evidence |
| --- | --- |
| Source records | Follow the [adapter guide](https://github.com/munnerley/living-phoenix/blob/755c2486a0a7f73b01f3923bfd8a759e2621b673/docs/ADAPTERS.md). Put Phoenix-specific code in cities/phoenix/adapters and matching records in cities/phoenix/registry. Add shared code only if it works across cities. Regenerate the registry. |
| Data model | Use the existing [shared types](https://github.com/munnerley/living-phoenix/blob/755c2486a0a7f73b01f3923bfd8a759e2621b673/shared/model.ts) for entities, events and readings. Keep stable IDs, publisher time, fetch time, units, validity, source link, geometry and data basis. Display Phoenix local time. |
| New map geometry | Add a typed overlay for grids, lines and polygons when a point would mislead. Clip to the map extent, test coordinate transforms and simplify for zoom. Keep source geometry available for verification. |
| Server and cache | Use the [adapter runtime](https://github.com/munnerley/living-phoenix/blob/755c2486a0a7f73b01f3923bfd8a759e2621b673/server/src/core/adapter.ts) for polling and secrets. Share cached responses across users. Respect provider limits and retry instructions. Back off after errors. A missing key disables only that source. |
| Client and controls | Reuse the [river layer](https://github.com/munnerley/living-phoenix/blob/755c2486a0a7f73b01f3923bfd8a759e2621b673/web/src/live/river.ts) pattern for independent layer toggles. Load heavy frames on demand and release resources when hidden. Provide a separate shutdown switch for every feed. |

### Discovery exit criteria

Deliver the working example, annotated mobile design, baseline performance results and an access register for all 40 proposed entries. Record required credits, permitted transformations, credentials, quotas and actual sample dates. Review [AZGeo](https://azgeo-data-hub-agic.hub.arcgis.com/pages/open-data) listings against their upstream services. Confirm team capacity, monthly hosting ceiling and the revised estimate.

## Phase 1. Breathe

Weeks 3–5 / 240 team hours / Five base candidates, two conditional sources

A parent comparing a park in Tempe with one in Phoenix can see which monitor supplied each reading and how the forecast changes later in the day.

### What the team will build

Build a local conditions panel with a pollutant selector, observed weather, an hourly strip and a seven-day HeatRisk view. Retain the existing city estimate as a labeled fallback. Show station distance and coverage limits. Separate the selected day from current conditions.

| Catalogue ID and source | Required behavior |
| --- | --- |
| 01 [AirNow](https://docs.airnowapi.org/webservices) | Use the current station API and approved key. Display available PM2.5, PM10 and ozone data with the official AQI scale, preliminary label, reporting agency and time. Preserve [EPA wording and credits](https://docs.airnowapi.org/account/request/). |
| 03 [NWS HeatRisk](https://www.wpc.ncep.noaa.gov/heatrisk/data.html) | Use the published daily grid and legend for each available day. Show the valid date and retain the existing weather warnings alongside the forecast. |
| 09 [County weather](https://alert.fcd.maricopa.gov/alert/Wx/wcurrent.txt) | Locate reporting stations and show available wind, humidity and temperature. Check the [county conditions](https://www.vendors.maricopa.gov/753/Disclaimer) before adapting any report. |
| 11 [Hourly forecast](https://www.weather.gov/documentation/services-web-api) and 24 [NWS stations](https://www.weather.gov/documentation/services-web-api) | Resolve the forecast grid for each place and match observations by station ID. Label the hour, avoid duplicate stations and leave unavailable variables blank. |
| 12 [ADEQ](https://static.azdeq.gov/aqd/forecast/data/) and 18 [AZMet](https://extension.arizona.edu/publication/programmatic-access-azmet-data-web-api) Conditional | Inspect regional dust forecasts and additional weather sites. Confirm reuse, dates and gaps in coverage before proposing integration. |

### Official links and fallback

Offer L2, the [county air map](https://fcd.maricopa.gov/1643/Air-Quality-Status-and-Monitoring), for faster particulate updates. Make L1 [MAG heat relief](https://hrn.azmag.gov/) available immediately as an official link. Phase 5 adds service details where permitted. If AirNow access is delayed, retain the official link and report the feed as pending.

### Acceptance tests

**1.** Compare two station readings and a forecast with the same provider timestamps. Confirm pollutant, category, units, agency and valid date match.

**2.** Select a location without a nearby reporting station. Show the nearest available station and distance or an explicit coverage gap. Never assign a neighborhood value by interpolation.

**3.** Expire a forecast at local midnight and interrupt a sensor. The new date and stale state remain understandable in the text view.

## Phase 2. Monsoon

Weeks 6–7 / 160 team hours / Four base candidates

A resident can follow a storm moving across the Valley and compare radar with the measured rain at two gauges. Someone checking a wash can see exactly when its sensor last reported.

### What the team will build

Add a radar layer with play, pause, step, time stamp and return-to-latest controls. Target the latest hour where capture and retention are permitted. Keep the most recent frame available without animation. Start paused when reduced motion is enabled.

| Catalogue ID and source | Required behavior |
| --- | --- |
| 04 [NOAA MRMS radar](https://mapservices.weather.noaa.gov/eventdriven/rest/services/radar/radar_base_reflectivity/MapServer) | Use the five-minute product. Display the source legend and actual frame time. Mark a missing interval and avoid generating synthetic frames. Link to [NWS radar](https://radar.weather.gov/). |
| 07 [Rainfall totals](https://alert.fcd.maricopa.gov/alert/Rain/prpt.txt) | Join gauge IDs to the [county locator](https://www.fcd.maricopa.gov/750/Find-an-ALERT-Station). Offer the reported 15-minute, one-hour and 24-hour values. Preserve source precision, units and report time. |
| 08 [Wash and basin data](https://alert.fcd.maricopa.gov/alert/Flow/eocdata.txt) | Keep stage, flow, storage and capacity separate. Use the last transmission for each gauge. Zero, a missing field and a silent station must have different states. |
| 20 [NOAA river forecasts](https://water.noaa.gov/about/api) | Match official forecast locations to the four [existing USGS gauges](https://github.com/munnerley/living-phoenix/blob/755c2486a0a7f73b01f3923bfd8a759e2621b673/cities/phoenix/adapters/env/river.ts) only where the identifiers and reaches support it. Separate forecasts and observed discharge. |

### Official links and fallback

If the county’s terms do not permit a reformatted presentation, link to its original reports from station locations cleared for use. Record the decision and retain existing USGS flow. Avoid a continuous flood surface, crossing assessment or inferred discharge on an ungauged reach.

### Acceptance tests

**1.** Replay an authorized sequence containing a missing frame. The timeline shows the gap and returns to the newest available observation.

**2.** Check five gauges against source reports, including a zero and an absent field. Demonstrate that a new download cannot make an old observation appear current.

**3.** Verify radar alignment against three known locations. Hide radar and confirm playback stops. Existing river controls and official warning links still work.

## Phase 3. Move

Weeks 8–10 / 240 team hours / Four base candidates, six conditional sources

A rider arriving at a Mesa stop can distinguish a predicted bus from the timetable. A driver can see which side of an intersection is affected and when a restriction is due to end.

### What the team will build

Extend the existing [Valley Metro configuration](https://github.com/munnerley/living-phoenix/blob/755c2486a0a7f73b01f3923bfd8a759e2621b673/cities/phoenix/city.json) and vehicle layer. Build an accessible stop list and a stop panel showing the next three available departures per selected route and direction. Add a separate street restrictions layer with current and planned filters.

| Catalogue ID and source | Required behavior |
| --- | --- |
| 05 [Trip updates](https://mobilitydatabase.org/feeds/gtfs_rt/mdb-1720) and 06 [Service alerts](https://mobilitydatabase.org/feeds/gtfs_rt/mdb-1721) | Validate the current [feed identifiers](https://github.com/transitland/transitland-atlas/blob/main/feeds/transitdata.phoenix.gov.dmfr.json). Join service date, trip, stop sequence and route. Apply canceled trips, skipped stops, detours and active periods. Fall back to labeled schedule times. |
| 17 [Mesa mTrac](https://gis.mesaaz.gov/s_mesaaz/rest/services/Transportation/mTrac/MapServer) | Keep current and future geometry separate. Render points, line segments and areas. Preserve affected direction and hours where provided. Follow [Mesa terms](https://mesaaz.data.socrata.com/stories/s/Terms-of-Use-page/2dcd-j2nx/). |
| 26 [Airport weather](https://aviationweather.gov/data/api/) | Attach timestamped visibility and wind to reporting airfields. Deduplicate shared NWS stations. Keep flight-level status outside this feed. |
| 02 [ADOT events](https://azgeo-data-hub-agic.hub.arcgis.com/maps/bbbc856916104f7fb20cae59638c8bf0), 15 [Waze](https://azgeo-data-hub-agic.hub.arcgis.com/maps/8277f30633284c3ab5fcf132e0abdece), 25 [AZ511 devices](https://www.az511.gov/developers/doc) Conditional | Compare AZGeo timestamps with [AZ511](https://www.az511.gov/developers/doc). Verify fees, quotas, custom terms and image rights. Prefer agency records for closures. Keep crowdsourced reports labeled and separate. |
| 10 [Phoenix](https://maps.phoenix.gov/pub/rest/services/Public/TrafficRestrictions/MapServer), 21 [Glendale](https://gismaps.glendaleaz.com/gisserver/rest/services/Transportation/Road_Closures_Public/MapServer/0), 22 [Chandler](https://gis.chandleraz.gov/portalserver/rest/services/TE/TrafficRestrictionsAll/MapServer) Conditional | Validate city licenses and date fields. Compare overlapping corridors, directions and time windows before merging. Preserve each source link. |

### Official links and fallback

Provide L7 [Tempe](https://www.tempe.gov/government/transportation-and-sustainability/transportation/streets-signals-traffic/street-closures-restrictions) and [Scottsdale](https://www.scottsdaleaz.gov/transportation/traffic-restrictions), L8 [Surprise](https://surpriseaz.gov/road-projects-traffic-restrictions) and L11 [FAA airport status](https://www.fly.faa.gov/fly/flyfaa/flyfaaindex?ARPT=PHX&p=1). Show an official local link when a mapped feed is unavailable. A blank layer cannot establish a clear route.

### Acceptance tests

**1.** Test rail and bus trips, including service after midnight, a cancellation, a skipped stop and a late update. Match the source service day and direction.

**2.** Demonstrate a restriction changing from planned to current to expired. Duplicate reports retain provenance and a single active symbol.

**3.** Remove the prediction feed. Scheduled times remain labeled and the existing vehicle map continues to work.

## Phase 4. Explore

Weeks 11–13 / 240 team hours / Five base candidates

Someone planning a Lower Salt River visit can check a forest order, see the latest mapped fire boundary, inspect a gauge and open the agency responsible for that part of the river.

### What the team will build

Extend the river layer and add trailhead details with an optional fire and access view. Display separate symbols for a reported incident, a satellite detection and a mapped boundary. Keep modeled river recreation clearly labeled as illustrative.

| Catalogue ID and source | Required behavior |
| --- | --- |
| 13 [Fire locations](https://azgeo-data-hub-agic.hub.arcgis.com/maps/4181a117dc9e43db8598533e29972015) and 14 [Fire perimeters](https://azgeo-data-hub-agic.hub.arcgis.com/maps/d1c32af3212341869b3c810f1a215824) | Join current WFIGS records using incident identifiers. Distinguish wildfires, prescribed burns and complexes. Display report time and perimeter survey time separately. Retain a point when no boundary exists. |
| 16 [NOAA smoke plumes](https://www.ospo.noaa.gov/products/land/hms.html) | Show the overhead footprint and observation period with a separate legend. Offer a nearby AirNow reading. Do not translate smoke density into surface AQI. |
| 19 [Forest Service orders](https://azgeo-data-hub-agic.hub.arcgis.com/maps/25694029a1484f23b4a55ce377fe59d9) | Filter by managing jurisdiction, effective dates and rescissions. Link to the controlling order. Mark boundaries as approximate when appropriate. |
| 23 [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/mapserver/usfs/wfs-info/) | Use a free map key and credit the satellite product. Show acquisition time, satellite and available confidence. Label each point as a detection requiring corroboration. |

### Official links and fallback

Provide L9 [SRP releases and storage](https://streamflow.watershedconnection.com/Dwr), L10 [public-land restrictions](https://wildlandfire.az.gov/fire-restrictions) and L12 [CAP operations](https://www.cap-az.com/cap-system/water-operations/). Use [NIFC open data](https://data-nifc.opendata.arcgis.com/) for cross-checks. If official boundaries or orders are missing, show the available source and its coverage. Never issue an all-clear or infer evacuation boundaries.

### Acceptance tests

**1.** Use a recorded incident with a later perimeter update. Keep one incident identity and two timestamps. Verify an isolated satellite detection never creates a confirmed wildfire.

**2.** Check an expired order and a point outside Forest Service land. Display the correct jurisdiction or an explicit unknown state.

**3.** Confirm that a missing fire feed has no effect on gauges, river flow, air quality or existing weather warnings.

## Phase 5. Live

Weeks 14–15 / 160 team hours / One base candidate, one conditional source

A resident can find an official heat relief directory or utility contact with two taps from a selected location. A neighbor can inspect nearby development without seeing applicants’ personal details.

### What the team will build

Add separate tabs for local services and neighborhood development. Surface service links first during heat events. Make permits opt-in, group dense records by block and show date, jurisdiction, category and reported status only. Keep the historic 3D scene intact.

| Catalogue ID and source | Required behavior |
| --- | --- |
| 28 [Mesa building permits](https://data.mesaaz.gov/Development-Services/Building-Permits-Commercial-Residential-and-Signs-/m2kk-w2hz) | Use the public dataset and identify records with reliable location, status and dates. Default to the last 90 days. Omit records without trustworthy geometry from the map and report the omitted count. |
| 27 [Phoenix ShapePHX](https://mapportal.phoenix.gov/pds/rest/services/ShapePHX/ShapePHXPermitsPoints/MapServer) Conditional | Validate weekly updates and permission to display. Map comparable fields without conflating application, issuance, work underway or completion. |
| L1 Heat relief | Link to MAG and the [statewide AZGeo locator](https://azgeo-data-hub-agic.hub.arcgis.com/apps/c5bdf9ab90894e1baa5860c450dedb3b). Verify the new season, site type and holiday hours. Only present site data locally after a separate reuse check. Hours cannot show remaining capacity. |
| L3–L6 Public resources | Offer both [SRP](https://myaccount.srpnet.com/power/MyAccount/Outages) and [APS](https://www.aps.com/outage) outage maps, [state bulletins](https://ein.az.gov/), [drinking water notices](https://air.azdeq.gov/drinking-water-public-notices) and [Phoenix trail information](https://web-prod.phoenix.gov/administration/departments/parks/activities-facilities/trails/heat-safety.html). Ask users to confirm the provider or jurisdiction. Avoid guessing from a street address. |

### Official links and fallback

Maintain all 12 resource entries in one editable directory. Include agency, area, URL, seasonal status, last check and owner. Provide an agency homepage if a deep link fails. Leave external services on their official sites. Do not copy live outage maps or infer open cooling sites from a previous season.

### Acceptance tests

**1.** Demonstrate the off-season directory and an in-season entry with a holiday exception. An unverified listing cannot display “open now.”

**2.** Select a point near a municipal boundary. Offer utility choices and water-system guidance without assigning the household to an unverified service area.

**3.** Review the permit payload, popup and logs for names, phone numbers and contact addresses. Match a sample of ten records to publication dates and statuses.

## Delivery plan and responsibilities

The estimate assumes four student associates working 16 project hours each per week, a technical lead for 12 hours and a product and design lead for four. The students’ remaining four hours in a 20-hour week stay available for professional development. Roles are proposed and may be shared.

| Weeks | Milestone | Hours | Evidence for review |
| --- | --- | --- | --- |
| 1–2 | Discovery | 160 | Working observation, data register, cost ceiling and approved designs. |
| 3–5 | Breathe | 240 | Air and weather pilot with accessible place comparison. |
| 6–7 | Monsoon | 160 | Radar timeline, gauge checks and outage demonstration. |
| 8–10 | Move | 240 | Live arrival and disruption tests, Mesa restriction overlay. |
| 11–13 | Explore | 240 | Incident and perimeter matching, smoke and access checks. |
| 14–15 | Live | 160 | Resource directory, permits and cross-city usability report. |
| 16 | Release | 80 | Production build, rollback drill, training and release decision. |
| 17–18 | Support | 24 | Issue log, fixes, operations review and closeout. |
| Total | Base scope | 1,304 | Includes 1,280 delivery hours and 24 support hours. |

### Team commitments

Assign one associate each to data integration, GIS and map rendering, interface design and accessibility, and testing and operations. Rotate code review partners. The technical lead owns architecture, data checks and releases. The product lead coordinates residents, maintains the backlog and records decisions. The Next Lab sponsor approves scope, spend and release.

### Cost estimate and options

Use 1,024 associate hours, 208 technical lead hours and 72 product lead hours at approved loaded rates. The last two totals include 16 and eight support hours respectively. Add approved hosting, storage, bandwidth and participant costs. The estimate excludes waiting for permissions and academic breaks.

For all nine conditional integrations, reserve a preliminary **320–640 additional hours** if authorized, equivalent to four to eight team weeks. Price each change after discovery. The base plan funds investigation and fallbacks only. No paid subscription is assumed.

### Delivery risks

Review source access, term breaks and hosting costs every two weeks. Pair each student with a reviewer and require a working handover before rotations. If costs exceed the agreed ceiling, reduce optional radar history first and return any change to resident-facing features for approval.

## Testing and release criteria

Review a working staging build at the end of every phase. The technical lead signs off on data and reliability. The product lead records user findings, unresolved gaps and the decision to accept, revise or hold each feature.

### Proposed thresholds to confirm in discovery

| Test area | Required evidence for release |
| --- | --- |
| Source integrity | Compare ten records per enabled feed or every available record if fewer. Match identifier, timestamp, units, location, attribution and status. If a live feed is empty, verify against an authorized dated example and document the limitation. |
| Freshness | Start with a two-minute transit prediction limit, 15-minute radar limit and two-hour air limit. Test each boundary before and after expiry. Use provider validity for forecasts and orders. Configure other thresholds from actual reporting behavior. |
| Failure recovery | Replay empty, malformed, timed-out, rate-limited and expired responses. Only the affected layer may degrade. Keep an old reading visibly dated or hide it. A successful empty response differs from an outage. |
| Performance | On the same phone, network and scene, compare ten baseline and ten release runs. Target no more than 10% slower median initial interaction, a cached panel within one second and at least 30 frames per second during a 30-second normal pan. |
| Access and devices | Check iPhone Safari, Android Chrome and desktop Safari and Chrome. Log versions. Complete each new task by keyboard and with a screen reader using the list. Verify touch targets, labels, focus order and contrast. |
| Regression | Run the [project checks](https://github.com/munnerley/living-phoenix/blob/755c2486a0a7f73b01f3923bfd8a759e2621b673/package.json) for type safety, tests and build. Probe enabled adapters and regenerate the source registry. Confirm buses, rail, aircraft, river flow, weather warnings, camera controls and existing models still operate. |

### Resident review

Recruit ten volunteers across Phoenix and surrounding cities, including transit users, outdoor visitors and people using assistive technology. Give each person five tasks, one per phase. Use a staging demonstration with dated records if conditions are quiet. Obtain consent and retain only anonymized findings.

Target eight of ten unaided completions per task. Retest any task below target. Treat confusion about a stale warning, a safe crossing, an evacuation boundary or a facility being open as a release blocker regardless of completion rate.

## Operations, acceptance and handover

### Release package

Deliver a reviewed branch and tagged build, updated source registry and credits, configuration template without secrets, data and geometry documentation, reusable tests, mobile and desktop designs, resident findings, release notes and an operations guide. Include a recorded walkthrough and one live handover session.

The register must reconcile every catalogue ID. For each of the 19 base candidates, show an accepted integration or a sponsor-approved exception with an official alternative and review date. For each of the nine conditional candidates, record the barrier, proposed effort, decision and owner. Test all 12 directory entries.

### Operating responsibilities

| When | Owner and action |
| --- | --- |
| Before rollout | The technical lead runs a 48-hour staging check starting in week 15. Record last provider update, last successful fetch, failures, cache volume and bandwidth. Confirm a previous build can be restored in 30 minutes. |
| During release | Enable layers one at a time. The product lead checks a phone and desktop after each change. Pause release for a privacy leak, misleading condition, inaccessible core task or regression that prevents normal map use. |
| When data fails | Automatically mark the affected feed stale or unavailable. Notify the named maintainer after repeated failures. Disable misleading layers immediately. Restore only after validating a fresh response and the failure test. |
| After launch | During support, review health each working day. Thereafter the assigned maintainer checks feeds weekly and terms, link destinations and costs monthly. Check heat resources before each season and weekly while active. |

### Boundaries and sign-off

The scope excludes turn-by-turn routing, safety guarantees, emergency dispatch, push notifications, personal accounts, native apps, new citywide 3D modeling and continuous staffed monitoring. Confirm maintenance capacity after the two-week support period.

The sponsor authorizes production only after reviewing evidence, exceptions, the monthly cost ceiling and the named operating owner. Keep the release on staging if any critical issue remains. Record the decision, build identifier, date, approver and follow-up dates in the release log. Any expansion requires an estimate and written scope change.
