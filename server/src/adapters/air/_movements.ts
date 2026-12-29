/**
 * When each airliner left the city's airport or came down on it, from its own track: the change between ground and air, or
 * the first moment it is seen climbing out where the receivers do not reach the runway. Kept for a few hours, never guessed.
 */
interface Seen { t: number; ground: boolean; off?: number; on?: number }
const KEEP = 6 * 3600e3, NEAR = 6000, CLOSE = 15000;
export class Movements {
  private m = new Map<string, Seen>();
  /** `away` is the distance to the airport in metres; `op` what the runway check made of this fix */
  see(hex: string, t: number, ground: boolean, away: number, op?: 'arr' | 'dep'): { off?: number; on?: number } {
    const p = this.m.get(hex); if (p && t <= p.t) return p;
    const s: Seen = { t, ground, off: p?.off, on: p?.on }, recent = !!p && t - p.t < 5 * 60e3;
    if (ground && away < NEAR && recent && !p!.ground) { s.on = t; s.off = undefined; }
    else if (!ground && away < CLOSE && recent && p!.ground) { s.off = t; s.on = undefined; }
    // two climbs an hour apart are two flights
    else if (!ground && op === 'dep' && !(s.off && t - s.off < 3600e3)) { s.off = t; s.on = undefined; }
    if (s.off && t - s.off > KEEP) s.off = undefined; if (s.on && t - s.on > KEEP) s.on = undefined;
    this.m.set(hex, s); return s;
  }
  tidy(now: number) { for (const [k, s] of this.m) if (now - s.t > KEEP) this.m.delete(k); }
}
