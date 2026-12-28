import { coded, CLOSED, type Flow } from '../../../shared/flow.ts';

/**
 * The middle lines of the roads (city/w, from tools/bake/roadlines.py) as ribbons to lay over them, and the speeds of the
 * traffic on them. A ribbon is two points side by side for each point of a line. Long straight pieces are cut, so that the
 * color can change along them; each piece takes the speed of the traffic at its middle, in either direction.
 */
export const ONE = 8, LINK = 16, RAISED = 32;
export interface Ribbon {
  /** x, y, z of the middle of the road, in the units of the file, and which side this point is of: 1 right, -1 left */ pos: Int16Array;
  /** from the middle to the edge, in 1/256 m: x, up, z. How much up is for the ground to say, see lay() */ off: Int16Array;
  /** the kind of road (CLASS, ONE, LINK, RAISED) of each point */ kind: Uint8Array; index: Uint32Array;
  /** of each piece: the middle in metres of the city's frame, and its direction */ seg: Float32Array; /** its road's kind */ of: Uint8Array; /** its first pair of points; the next pair is its end */ at: Uint32Array;
}

/** p: x, y, z, ... of all lines; n: how many points each has; a: its kind, its width in quarter metres, its lanes; w: the width at each point, where roads grow wider or narrower along their way. */
export function ribbon(p: Int16Array, n: Uint16Array, a: Uint8Array, cx: number, cz: number, unit: number, step: number, w?: Uint8Array): Ribbon {
  const pos: number[] = [], off: number[] = [], kind: number[] = [], index: number[] = [], seg: number[] = [], of: number[] = [], at: number[] = [];
  for (let j = 0, from = 0; j < n.length; from += n[j++]!) {
    const k = a[j * 3]!, L: number[][] = [];
    for (let i = from; i < from + n[j]!; i++) {
      const q = [p[i * 3]!, p[i * 3 + 1]!, p[i * 3 + 2]!, w ? w[i]! : a[j * 3 + 1]!], b = L[L.length - 1]; if (!b) { L.push(q); continue; }
      const d = Math.hypot(q[0]! - b[0]!, q[2]! - b[2]!) * unit; if (d < 0.2) continue;
      const m = Math.ceil(d / step); for (let s = 1; s <= m; s++) L.push(s === m ? q : q.map((v, c) => { const u = b[c]! + ((v - b[c]!) * s) / m; return c < 3 ? Math.round(u) : u; }));
    }
    if (L.length < 2) continue;
    const D = L.slice(1).map((q, i) => { const x = q[0]! - L[i]![0]!, z = q[2]! - L[i]![2]!, d = Math.hypot(x, z) || 1; return [x / d, z / d] as const; });
    for (let i = 0; i < L.length; i++) {
      const q = L[i]!, u = D[Math.max(0, i - 1)]!, v = D[Math.min(D.length - 1, i)]!; let nx = -(u[1] + v[1]), nz = u[0] + v[0]; const d = Math.hypot(nx, nz);
      if (d < 0.2) { nx = -v[1]; nz = v[0]; } else { nx /= d; nz /= d; } const out = q[3]! / 8 / Math.max(0.6, nx * -v[1] + nz * v[0]), first = pos.length / 4; // at a bend the edges meet a little further out
      for (const side of [-1, 1]) { pos.push(q[0]!, q[1]!, q[2]!, side); off.push(Math.round(nx * out * side * 256), 0, Math.round(nz * out * side * 256)); kind.push(k); }
      if (i < D.length) { const b = L[i + 1]!; index.push(first, first + 2, first + 1, first + 1, first + 2, first + 3); seg.push(cx + ((q[0]! + b[0]!) / 2) * unit, cz + ((q[2]! + b[2]!) / 2) * unit, v[0], v[1]); of.push(k); at.push(first); }
    }
  }
  return { pos: Int16Array.from(pos), off: Int16Array.from(off), kind: Uint8Array.from(kind), index: Uint32Array.from(index), seg: Float32Array.from(seg), of: Uint8Array.from(of), at: Uint32Array.from(at) };
}

/** Tilt the ribbons of the roads on the ground as the ground is; those of bridges and ramps are level from side to side, as these are. */
export function lay(r: Pick<Ribbon, 'pos' | 'off' | 'kind'>, cx: number, cz: number, unit: number, height: (x: number, z: number) => number) {
  for (let i = 0; i < r.kind.length; i++) {
    if (r.kind[i]! & RAISED) continue; const x = cx + r.pos[i * 4]! * unit, z = cz + r.pos[i * 4 + 2]! * unit, ox = r.off[i * 3]! / 256, oz = r.off[i * 3 + 2]! / 256, most = Math.hypot(ox, oz) * 0.4;
    r.off[i * 3 + 1] = Math.round(Math.max(-most, Math.min(most, height(x + ox, z + oz) - height(x, z))) * 256);
  }
}

/**
 * Four bytes for each point: the speed (0 to 200, against free flow) and whether it is known (0 no, 128 yes, 255 the road is
 * closed), for the traffic along the line and then for the traffic against it. Where a road goes one way the second pair stays 0.
 */
export function speeds(r: Pick<Ribbon, 'kind' | 'seg' | 'of' | 'at'>, flow: Flow): { data: Uint8Array; known: number } {
  const pairs = r.kind.length / 2, sum = new Float32Array(pairs * 2), cnt = new Uint8Array(pairs * 2), shut = new Uint8Array(pairs * 2); let known = 0;
  for (let i = 0; i < r.of.length; i++) {
    const k = r.of[i]!, x = r.seg[i * 4]!, z = r.seg[i * 4 + 1]!, dx = r.seg[i * 4 + 2]!, dz = r.seg[i * 4 + 3]!, one = !!(k & ONE); let any = false;
    for (let way = 0; way < (one ? 1 : 2); way++) {
      const l = flow.at(x, z, way ? -dx : dx, way ? -dz : dz, k & 7, !!(k & LINK), one); if (!l) continue; any = true; const c = coded(l), a = r.at[i]! / 2;
      for (const q of [a, a + 1]) { cnt[q * 2 + way]!++; if (c === CLOSED) shut[q * 2 + way]!++; else sum[q * 2 + way]! += c; }
    }
    if (any) known++;
  }
  const data = new Uint8Array(r.kind.length * 4);
  for (let i = 0; i < r.kind.length; i++) for (let way = 0; way < 2; way++) { const q = (i >> 1) * 2 + way, n = cnt[q]!, s = shut[q]!; if (n) { data[i * 4 + way * 2] = n > s ? Math.round(sum[q]! / (n - s)) : 0; data[i * 4 + way * 2 + 1] = 128 + Math.round((127 * s) / n); } }
  return { data, known };
}
