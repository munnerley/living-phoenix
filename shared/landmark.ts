/** A named place people know by sight. A city keeps its own list; the names and positions live there, not here. */
export interface LandmarkSource { name: string; url?: string; /** what this source supports */ says: string }
export interface LandmarkPhoto { /** path of a picture kept with the city, under cities/<id>/static/; only ones we may publish */ file: string; credit: string; license: string; taken?: string }
export interface Landmark {
  id: string; name: string; /** other names in local use */ aliases: string[];
  kind: 'rapid' | 'island' | 'bend' | 'cliff' | 'tree' | 'access' | 'confluence';
  /** the position: "verified" when independent sources agree, "probable" when it fits what is published, "unverified" when nothing locates it (then it has no coordinates and is not to be drawn) */
  status: 'verified' | 'probable' | 'unverified';
  /** whether a published source uses the name */
  nameFound: boolean;
  lat: number | null; lon: number | null; /** how far off the position may be, in metres */ accuracyM: number | null;
  description: string; photos: LandmarkPhoto[]; sources: LandmarkSource[];
  /** the day the position was last checked, YYYY-MM-DD; null if it never was */ verified: string | null;
  /** something reported in the past that needs checking on the river now; never a safety rating */ history?: string;
  /** true where the public may not go */ private?: true;
  /** a custom 3D model to stand here one day */ model: { file: string; scale?: number; heading?: number } | null;
}
/** Where people park and where they reach the water are two places. shore is null where the spot is not confirmed. */
export interface RiverAccess { id: string; parking: { lat: number; lon: number }; shore: { lat: number; lon: number; accuracyM: number } | null; verified: string; note: string }
/** What an access point on the map carries of it: how far off its mark at the shore may be (null: the mark is the middle of the site), and where to park. */
export interface AccessInfo { shoreM: number | null; parking: { lat: number; lon: number }; note: string }
/** whether a landmark may be drawn */
export const canPlace = (l: Landmark): l is Landmark & { lat: number; lon: number } => l.status !== 'unverified' && l.lat !== null && l.lon !== null;
