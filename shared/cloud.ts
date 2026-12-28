/** Cloud cover from 0 to 1: all of it, and by height where a feed tells heights apart (below 2 km, to 6 km, and above). */
export interface CloudCover { cloud?: number; cloudLow?: number; cloudMid?: number; cloudHigh?: number }

const lim = (v: number) => Math.min(1, Math.max(0, v));
/**
 * What the sky is drawn from. A deck is the cloud that hides the sun and throws shadows. A veil is high, thin ice cloud: the sun
 * shines through it, so a sky full of it is still a bright day. Cloud of unknown height is taken for a deck.
 */
export function cover(w: CloudCover): { deck: number; veil: number } {
  const all = lim(w.cloud ?? 0.3);
  if (w.cloudHigh === undefined) return { deck: all, veil: 0 };
  return { deck: Math.min(all, lim(Math.max(w.cloudLow ?? 0, w.cloudMid ?? 0))), veil: lim(w.cloudHigh) };
}
