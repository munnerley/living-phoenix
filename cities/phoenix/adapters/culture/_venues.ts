/**
 * Stadiums, theaters, halls and museums. Each place is the building of that name in OpenStreetMap (© OpenStreetMap contributors,
 * ODbL), read from this map's own data on 28 December 2026, or one of this map's own building models. Those marked † are not named there and stand at their street
 * address, as the US Census Bureau's address finder places it. Seat counts are left out, because no open source for them was checked.
 * Columns: key, name, kind, lat, lon, other names a calendar may use.
 */
type Row = [key: string, name: string, kind: string, lat: number, lon: number, aliases?: string];
const ROWS: Row[] = [
  ['chase-field', 'Chase Field', 'stadium', 33.44533, -112.06676],
  ['mortgage-matchup', 'Mortgage Matchup Center', 'arena', 33.44601, -112.07124, 'footprint center'],
  ['state-farm', 'State Farm Stadium', 'stadium', 33.52704, -112.26171],
  ['desert-diamond', 'Desert Diamond Arena', 'arena', 33.53203, -112.26044],
  ['mountain-america', 'Mountain America Stadium', 'stadium', 33.42631, -111.93265, 'sun devil stadium|san tan ford club'],
  ['desert-financial', 'Desert Financial Arena', 'arena', 33.42451, -111.93101],
  ['mullett', 'Mullett Arena', 'arena', 33.42663, -111.92849],
  ['phoenix-municipal', 'Phoenix Municipal Stadium', 'stadium', 33.44927, -111.95422],
  ['farrington', 'Alberta B. Farrington Softball Stadium', 'stadium', 33.4254, -111.9234, 'alberta b farrington stadium|farrington stadium'],
  ['whiteman', 'Whiteman Tennis Center', 'sports center', 33.42507, -111.92714],
  ['mona-plummer', 'Mona Plummer Aquatic Center', 'sports center', 33.42391, -111.93418, 'mona plummer aquatic complex'],
  ['phoenix-rising', 'Phoenix Rising Soccer Stadium', 'stadium', 33.44514, -112.0018, 'phoenix rising stadium'],
  ['coliseum', 'Arizona Veterans Memorial Coliseum', 'arena', 33.46962, -112.09668, 'veterans memorial coliseum'],
  ['gcu-arena', 'GCU Arena', 'arena', 33.51015, -112.12892, 'global credit union arena'],
  ['gcu-stadium', 'GCU Stadium', 'stadium', 33.51206, -112.13133],
  ['brazell', 'Brazell Stadium', 'stadium', 33.51232, -112.13271, 'brazell field'],
  ['phoenix-raceway', 'Phoenix Raceway', 'racetrack', 33.37363, -112.32129],
  ['peoria-stadium', 'Peoria Stadium', 'stadium', 33.63218, -112.23322, 'peoria sports complex'],
  ['scottsdale-stadium', 'Scottsdale Stadium', 'stadium', 33.48861, -111.9202],
  ['surprise-stadium', 'Surprise Stadium', 'stadium', 33.62813, -112.37828],
  ['hohokam', 'Hohokam Stadium', 'stadium', 33.43859, -111.83008],
  ['tempe-diablo', 'Tempe Diablo Stadium', 'stadium', 33.40101, -111.97106],
  ['salt-river-fields', 'Salt River Fields at Talking Stick', 'stadium', 33.54539, -111.88526, 'salt river fields'],
  ['sloan-park', 'Sloan Park', 'stadium', 33.43139, -111.88164],
  ['goodyear-ballpark', 'Goodyear Ballpark', 'stadium', 33.42846, -112.3903],
  ['talking-stick-amp', 'Talking Stick Resort Amphitheatre', 'amphitheater', 33.47153, -112.23287, 'talking stick resort amphitheater'],
  ['mesa-amp', 'Mesa Amphitheatre', 'amphitheater', 33.42096, -111.83006, 'mesa amphitheater'],
  ['arizona-financial', 'Arizona Financial Theatre', 'theater', 33.44893, -112.07963, 'arizona financial theater'],
  ['marquee', 'Marquee Theatre', 'music hall', 33.43697, -111.94399, 'marquee theater'],
  ['celebrity', 'Celebrity Theatre', 'theater', 33.4528, -112.01297, 'celebrity theater'], // †
  ['van-buren', 'The Van Buren', 'music hall', 33.45136, -112.07903], // †
  ['crescent', 'Crescent Ballroom', 'music club', 33.4516, -112.07649], // †
  ['nile', 'The Nile Theater', 'music club', 33.41454, -111.83451, 'nile theater'],
  ['nash', 'The Nash', 'music club', 33.45886, -112.07231, 'the nash jazz club'],
  ['trunk-space', 'The Trunk Space', 'arts center', 33.46082, -112.0701, 'trunk space'],
  ['symphony-hall', 'Phoenix Symphony Hall', 'concert hall', 33.44889, -112.07059, 'symphony hall'],
  ['orpheum', 'Orpheum Theatre', 'theater', 33.44901, -112.07687, 'orpheum theater'],
  ['herberger', 'Herberger Theater Center', 'theater', 33.45092, -112.07077, 'herberger theater'],
  ['gammage', 'ASU Gammage', 'theater', 33.41626, -111.93806, 'grady gammage memorial auditorium|gammage auditorium'],
  ['asu-kerr', 'ASU Kerr', 'theater', 33.52587, -111.92591, 'asu kerr cultural center|kerr cultural center'], // †
  ['katzin', 'Katzin Concert Hall', 'concert hall', 33.41787, -111.93951],
  ['organ-hall', 'Organ Hall, ASU Music Building', 'concert hall', 33.41806, -111.93899, 'organ hall'],
  ['evelyn-smith', 'Evelyn Smith Music Theatre', 'theater', 33.41811, -111.93874, 'evelyn smith music theater'],
  ['galvin', 'Galvin Playhouse', 'theater', 33.4187, -111.9389, 'galvin playhouse theatre'],
  ['lyceum', 'Lyceum Theatre', 'theater', 33.42055, -111.9364, 'lyceum theater'],
  ['mesa-arts', 'Mesa Arts Center', 'arts center', 33.41416, -111.8303],
  ['tempe-arts', 'Tempe Center for the Arts', 'arts center', 33.43181, -111.94865],
  ['chandler-arts', 'Chandler Center for the Arts', 'arts center', 33.30741, -111.84246],
  ['scottsdale-arts', 'Scottsdale Center for the Performing Arts', 'arts center', 33.49188, -111.92239],
  ['phoenix-arts', 'Phoenix Center for the Arts', 'arts center', 33.46171, -112.06996],
  ['peoria-arts', 'Peoria Center for the Performing Arts', 'arts center', 33.58131, -112.23934],
  ['madison-arts', 'The Madison Center for the Arts', 'arts center', 33.51859, -112.04685, 'madison center for the arts'],
  ['higley-arts', 'Higley Center for the Performing Arts', 'arts center', 33.2932, -111.70096],
  ['queen-creek-arts', 'Queen Creek Performing Arts Center', 'arts center', 33.24647, -111.60492],
  ['arizona-opera', 'Arizona Opera Center', 'theater', 33.46739, -112.07412],
  ['arizona-broadway', 'Arizona Broadway Theatre', 'theater', 33.63417, -112.22492, 'arizona broadway theater'],
  ['hale', 'Hale Centre Theatre', 'theater', 33.35515, -111.79063, 'hale theater'],
  ['fountain-hills', 'Fountain Hills Theater', 'theater', 33.59112, -111.70613],
  ['ravenscroft', 'Ravenscroft', 'concert hall', 33.64058, -111.89894, 'ravenscroft hall'],
  ['puppet', 'Great Arizona Puppet Theater', 'theater', 33.46047, -112.07808],
  ['valley-youth', 'Valley Youth Theatre', 'theater', 33.45432, -112.07218, 'valley youth theater'],
  ['don-bluth', 'Don Bluth Front Row Theatre', 'theater', 33.56831, -111.88772],
  ['tempe-improv', 'Tempe Improv', 'comedy club', 33.42247, -111.9251],
  ['house-of-comedy', 'Rick Bronson’s House of Comedy', 'comedy club', 33.67624, -111.96582],
  ['convention-center', 'Phoenix Convention Center', 'convention center', 33.44843, -112.0694],
  ['heard', 'Heard Museum', 'museum', 33.4716, -112.0722],
  ['phoenix-art', 'Phoenix Art Museum', 'museum', 33.46675, -112.07211],
  ['mim', 'Musical Instrument Museum', 'museum', 33.66751, -111.97833],
  ['science-center', 'Arizona Science Center', 'museum', 33.44867, -112.06664],
  ['childrens-museum', 'Children’s Museum of Phoenix', 'museum', 33.45056, -112.06418],
  ['natural-history', 'Arizona Museum of Natural History', 'museum', 33.41669, -111.83366],
  ['western-spirit', 'Western Spirit: Scottsdale’s Museum of the West', 'museum', 33.49236, -111.92878, 'museum of the west'],
  ['smoca', 'Scottsdale Museum of Contemporary Art', 'museum', 33.4917, -111.92302],
  ['sedav-vaaki', 'S’edav Va’aki Museum', 'museum', 33.44573, -111.98475],
  ['hall-of-flame', 'Hall of Flame Fire Museum', 'museum', 33.44764, -111.95332],
  ['heritage-center', 'Arizona Heritage Center', 'museum', 33.44295, -111.9338],
  ['tempe-history', 'Tempe History Museum', 'museum', 33.39229, -111.92736],
  ['asu-art', 'ASU Art Museum', 'museum', 33.41867, -111.93811, 'arizona state university art museum|nelson fine arts center'],
  ['harry-wood', 'Harry Wood Gallery, ASU Art Building', 'gallery', 33.4205, -111.93734, 'harry wood gallery'],
  ['grant-street', 'ASU Grant Street Studios', 'gallery', 33.44087, -112.06629, 'grant street studios|step gallery|northlight gallery'], // †
  ['idea-museum', 'i.d.e.a. Museum', 'museum', 33.41662, -111.83613, 'idea museum'],
  ['chandler-museum', 'Chandler Museum', 'museum', 33.29779, -111.90232],
  ['rosson-house', 'Rosson House Museum', 'museum', 33.4502, -112.06598],
  ['petroglyphs', 'Deer Valley Petroglyph Preserve', 'museum', 33.67534, -112.1526],
  ['botanical', 'Desert Botanical Garden', 'garden', 33.46127, -111.94509],
  ['zoo', 'Phoenix Zoo', 'zoo', 33.44962, -111.94637],
];
export interface Venue { key: string; name: string; kind: string; lat: number; lon: number }
export const VENUES: Venue[] = ROWS.map(([key, name, kind, lat, lon]) => ({ key, name, kind, lat, lon }));

/** Text as it is compared: lower case, no accents or punctuation. */
export const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f'’.]/g, '').replace(/&amp;|&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const NAMES = ROWS.flatMap(([key, name, , , , more]) => [name, ...(more?.split('|') ?? [])].map((n) => [norm(n), key] as const)).sort((a, b) => b[0].length - a[0].length);
/** The venue a location line names; undefined when it names none. The longest name wins, and nothing is guessed from an address. */
export function matchVenue(text: string): Venue | undefined {
  const t = ` ${norm(text)} `, hit = NAMES.find(([n]) => t.includes(` ${n} `)); return hit && VENUES.find((v) => v.key === hit[1]);
}
