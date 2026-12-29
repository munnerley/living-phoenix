/** A park, a preserve, a garden or a golf course, and what is openly published about it: cities/<id>/grounds.json, made by tools/grounds.py. */
export interface Ground {
  /** what it is: Park, Preserve, Dog park, Garden, Golf course … */ k: string; n: string; /** square metres */ a: number;
  /** facts as they are shown: what, and how it is */ f: [string, string][];
  /** facilities its city lists */ has?: string[]; /** what the map shows within it, counted where that can be */ seen?: string[];
  /** its own page, and Wikipedia's */ u?: string; w?: string; /** it has closed */ shut?: 1; /** who says so: 'osm', or a city by name */ by: string[];
  /** its outline: 1/100000 degree, east and north, each ring from a first point in steps */ r: number[][];
}
/** The outline as points: longitude, latitude. */
export const outline = (g: Pick<Ground, 'r'>): [number, number][][] => g.r.map((d) => { const o: [number, number][] = []; let x = 0, y = 0; for (let i = 0; i + 1 < d.length; i += 2) { x += d[i]!; y += d[i + 1]!; o.push([x / 1e5, y / 1e5]); } return o; });
/** Whether a point lies within a ring. */
export function within(ring: [number, number][], lon: number, lat: number): boolean {
  let inside = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [x, y] = ring[i]!, [u, v] = ring[j]!; if (y > lat !== v > lat && lon < ((u - x) * (lat - y)) / (v - y) + x) inside = !inside; } return inside;
}
