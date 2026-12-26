import * as THREE from 'three';
import { decodeTile } from '../engine/codec.ts';
import { U } from '../engine/env.ts';
import type { Engine } from '../engine/engine.ts';
import { Batch, vehicleMat } from './models.ts';
import { addLayer, layer } from './layers.ts';
import type { River } from './river.ts';

/**
 * People, animals and rocks on a river the city follows. All of it is a picture: nobody's place is known, and nothing here is live.
 *
 * /river-life.json (cities/<id>/static/river-life.json) says what there is, by reach; /river-cast.bin.gz (tools/bake/cast.py) has the models.
 * It has a switch of its own, and shows only with the river. People drift down the reach they are on at a gentle pace, by day. Horses and herons stay about the place they are given.
 */
interface Life {
  /** who drifts down a reach: one party every so many metres, from `from` to `to` metres along it, at `pace` metres a second */
  drift: { reach: string; every: number; from?: number; to?: number; pace: number; models: string[] }[];
  /** who flies up and down it, so high above the water */
  fly?: { reach: string; count: number; up: number; pace: number; model: string }[];
  /** what stands at a place: [x, n] in metres east and north; `on` the water, or the ground if not said; `turn` in degrees, or the way the water goes */
  stand: { model: string; at: [number, number]; on?: 'water'; turn?: number }[];
  /** what grows or lies along both banks: one every so many metres, up to `out` metres from the water */
  bank: { reach: string; every: number; out: number; model: string }[];
}
interface Part { batch: Batch; first: number; n: number }
interface Model { secs: number; parts: Part[]; len: number }
interface Thing { model: Model; x: number; y: number; z: number; turn: number; at: number; grow: number }
/** a line of x, y, z, half width and distance, and the height of the water, five to each point of it, from bank to bank */
interface Way { p: Float32Array; len: number; across?: number[]; /** how far it has banks of its own: from there on it runs through a pool */ banks?: number }

const WHITE = new THREE.Color(1, 1, 1), FAR = 2.5, CLOSE = 0.7, CLEAR = 1400;
const rnd = (i: number, k: number) => { const s = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return s - Math.floor(s); };
/** How far round its moves something is, as the two moves it is between and the share of the second. */
export function between(t: number, secs: number, n: number): [number, number, number] { if (n < 2 || !(secs > 0)) return [0, 0, 0]; const f = (((t / secs) % 1) + 1) % 1 * n, i = Math.min(n - 1, Math.floor(f)); return [i, (i + 1) % n, f - i]; }
/** The turn about the upright that points a model, whose x is ahead, along (tx, tz). */
export const facing = (tx: number, tz: number) => Math.atan2(-tz, tx);
/** A place so far along a line of x, y, z, half width, distance. */
export function along(w: Way, s: number): { x: number; y: number; z: number; half: number; tx: number; tz: number; i: number; t: number } {
  const p = w.p, n = p.length / 5; let a = 0, b = n - 1; s = Math.min(w.len, Math.max(0, s)); while (b - a > 1) { const m = (a + b) >> 1; if (p[m * 5 + 4] <= s) a = m; else b = m; }
  const i = a * 5, j = b * 5, L = p[j + 4] - p[i + 4] || 1, t = (s - p[i + 4]) / L, m = (k: number) => p[i + k] + (p[j + k] - p[i + k]) * t; return { x: m(0), y: m(1), z: m(2), half: m(3), tx: (p[j] - p[i]) / L, tz: (p[j + 2] - p[i + 2]) / L, i: a, t };
}
/** The height of the water at a place that `along` found, so far aside of the middle: the surface is not level from bank to bank where the ground comes up through it. */
export function surface(w: Way, o: ReturnType<typeof along>, aside: number): number {
  const h = w.across; if (!h) return o.y; const u = Math.min(4, Math.max(0, (aside / (o.half || 1)) * 2 + 2)), k = Math.min(3, Math.floor(u)), f = u - k, row = (i: number) => h[i * 5 + k] * (1 - f) + h[i * 5 + k + 1] * f, last = h.length / 5 - 1; return row(o.i) * (1 - o.t) + row(Math.min(last, o.i + 1)) * o.t;
}
/** The river is drawn a little nearer than it is, so that it does not flicker against its bed (river.ts). What floats on it is too, or a board would lie beneath it. */
const AFLOAT = new THREE.ShaderMaterial({ uniforms: vehicleMat.uniforms, vertexShader: vehicleMat.vertexShader, fragmentShader: vehicleMat.fragmentShader, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -800 });

export class RiverLife {
  group = new THREE.Group(); private state: 'idle' | 'asked' | 'listed' | 'loading' | 'ready' | 'none' = 'idle'; private models: Record<string, Model> = {}; private life: Life | null = null; private ways: Record<string, Way> = {}; private fixed: Thing[] = []; private K = new Int16Array(0);
  private t = 0; private still = matchMedia('(prefers-reduced-motion: reduce)'); private M = new THREE.Matrix4(); private R = new THREE.Matrix4(); private Q = new THREE.Quaternion(); private Q2 = new THREE.Quaternion(); private V = new THREE.Vector3(); private S = new THREE.Vector3(); private ball = new THREE.Sphere(); private up = new THREE.Vector3(0, 1, 0); shown = 0;
  constructor(private en: Engine, private river: River) { this.group.matrixAutoUpdate = false; en.scene.add(this.group); }

  private async get(u: string) { const r = await fetch(u, { priority: 'low' }); if (!r.ok) throw new Error(String(r.status)); return r; }
  private async list() {
    this.state = 'asked';
    try { this.life = (await (await this.get('/river-life.json')).json()) as Life; addLayer({ id: 'riverlife', name: 'River life', group: 'Nature', on: true, icon: 'kayak', color: '#c98a3f', far: FAR, note: 'simulated' }); this.state = 'listed'; } catch { this.state = 'none'; }
  }
  private async load() {
    this.state = 'loading';
    try {
      let buf = await (await this.get('/river-cast.bin.gz')).arrayBuffer(); const h = new Uint8Array(buf, 0, 2);
      if (h[0] === 0x1f && h[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();   // a server may have unpacked it already
      this.cast(buf); this.place(); this.state = 'ready';
    } catch { this.state = 'none'; }
  }

  private cast(buf: ArrayBuffer) {
    const { head, s } = decodeTile(buf); this.K = s.k;
    for (const [id, m] of Object.entries<{ secs: number; parts: number[][] }>(head.models)) {
      let len = 0; const parts = m.parts.map(([v0, , i0, ni, first, n]) => {
        const P = new Float32Array(ni * 3), N = new Float32Array(ni * 3), C = new Float32Array(ni * 4), g = new THREE.BufferGeometry();
        for (let i = 0; i < ni; i++) { const v = (v0 + s.i[i0 + i]) * 3; for (let k = 0; k < 3; k++) { P[i * 3 + k] = s.p[v + k] / 1024; N[i * 3 + k] = (s.n[v + k] - 128) / 127; C[i * 4 + k] = s.c[v + k] / 255; } len = Math.max(len, Math.abs(P[i * 3]) * 2); }
        g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('col', new THREE.BufferAttribute(C, 4)); g.setAttribute('glow', new THREE.BufferAttribute(new Float32Array(ni), 1));
        return { batch: new Batch(g, false, this.group, (o, old) => { (o as THREE.Mesh).material = AFLOAT; const c = this.en.casters, i = old ? c.indexOf(old) : -1; if (i < 0) c.push(o); else c[i] = o; }, 8), first, n };
      });
      this.models[id] = { secs: m.secs, parts, len };
    }
  }

  /** Everything that keeps its place, and the middle of the water of each reach. */
  private place() {
    const ground = (x: number, z: number) => this.en.city.height(x, z), L = this.life!;
    for (const b of this.river.reaches) {
      const l = b.reach.line, n = b.level.length, p = new Float32Array(n * 5); let len = 0, banks = 0;
      for (let i = 0; i < n; i++) { const x = l[i * 3], z = -l[i * 3 + 1]; if (i) len += Math.hypot(x - p[i * 5 - 5], z - p[i * 5 - 3]); p.set([x, b.across[i * 5 + 2], z, l[i * 3 + 2] / 2, len], i * 5); if (i < b.end) banks = len; }
      this.ways[b.reach.id] = { p, len, across: b.across, banks };
    }
    const nearest = (x: number, z: number) => { let best = null as { o: ReturnType<typeof along>; w: Way } | null, bd = Infinity; for (const w of Object.values(this.ways)) for (let s = 0; s <= w.len; s += 10) { const o = along(w, s), d = Math.hypot(o.x - x, o.z - z); if (d < bd) { bd = d; best = { o, w }; } } const { o, w } = best!; return { tx: o.tx, tz: o.tz, y: surface(w, o, (z - o.z) * o.tx - (x - o.x) * o.tz) }; };
    const add = (id: string, x: number, y: number, z: number, turn: number, at: number, grow = 1) => { const model = this.models[id]; if (model) this.fixed.push({ model, x, y, z, turn, at, grow }); };
    L.stand.forEach((o, i) => { const x = o.at[0], z = -o.at[1], w = nearest(x, z); add(o.model, x, o.on ? w.y : Math.max(ground(x, z), 0), z, o.turn === undefined ? facing(w.tx, w.tz) : ((90 - o.turn) * Math.PI) / 180, rnd(i, 5) * 9); });
    for (const b of L.bank) { const w = this.ways[b.reach]; if (!w) continue; for (let i = 0, s = 0; s + b.every < w.banks!; s += b.every, i++) for (const side of [-1, 1]) { const k = i * 2 + (side + 1) / 2, o = along(w, s + rnd(k, b.out) * b.every), d = (o.half + rnd(k, 2) * b.out) * side, x = o.x - o.tz * d, z = o.z + o.tx * d; add(b.model, x, Math.max(ground(x, z), surface(w, o, d) - 0.35), z, rnd(k, 3) * 6.28, 0, 0.7 + rnd(k, 4) * 0.8); } }
  }

  private put(t: Thing, big: number, now: number) {
    this.ball.center.set(t.x, t.y, t.z); this.ball.radius = t.model.len * big * 2 + 4; if (!this.en.frustum.intersectsSphere(this.ball)) return; this.shown++;
    this.R.compose(this.V.set(t.x, t.y, t.z), this.Q.setFromAxisAngle(this.up, t.turn), this.S.setScalar(big * t.grow)); const K = this.K;
    for (const p of t.model.parts) {
      const [a, b, f] = between(now + t.at, t.model.secs, p.n), i = (p.first + a) * 10, j = (p.first + b) * 10, m = (k: number, u: number) => (K[i + k] + (K[j + k] - K[i + k]) * f) / u;
      this.Q.set(K[i + 3], K[i + 4], K[i + 5], K[i + 6]).normalize(); if (f) this.Q.slerp(this.Q2.set(K[j + 3], K[j + 4], K[j + 5], K[j + 6]).normalize(), f);
      this.M.compose(this.V.set(m(0, 1024), m(1, 1024), m(2, 1024)), this.Q, this.S.set(m(7, 4096), m(8, 4096), m(9, 4096))).premultiply(this.R); p.batch.add(this.M, WHITE, 0, 0);
    }
  }

  update(dt: number) {
    const mpp = this.en.mpp; this.shown = 0; if (this.state === 'idle' && this.river.reaches.length) void this.list(); if (!this.life || this.state === 'none') return;
    const see = this.river.group.visible && mpp < FAR && layer('riverlife').on; if (see && this.state === 'listed') void this.load(); this.group.visible = see && this.state === 'ready';
    if (this.state !== 'ready') return; if (!this.still.matches) this.t += dt;
    if (see) {
      const P = this.en.rig.pose, near = (x: number, z: number, r: number) => Math.hypot(x - P.x, z - P.z) < r, big = (len: number) => Math.min(4, Math.max(1, (9 * mpp) / len)), L = this.life!, day = U.uNight.value < 0.5;   // drawn larger from afar, as buses are
      if (day) L.drift.forEach((d, q) => {
        const w = this.ways[d.reach]; if (!w) return; const from = d.from ?? 0, to = Math.min(w.len, d.to ?? w.len), run = to - from, n = Math.max(1, Math.round(run / d.every));
        for (let i = 0; i < n; i++) {
          const k = i + q * 97, s = (((i + rnd(k, 1) * 0.8) * d.every + this.t * d.pace * (0.85 + rnd(k, 2) * 0.3)) % run + run) % run, o = along(w, from + s); if (!near(o.x, o.z, CLEAR)) continue;
          const model = this.models[d.models[Math.floor(rnd(k, 3) * d.models.length)]]; if (!model) continue; const aside = (rnd(k, 4) * 2 - 1) * Math.max(0, o.half * 0.6 - 1.5), b = big(model.len), end = Math.min(1, s / 25, (run - s) / 25);
          this.put({ model, x: o.x - o.tz * aside, y: surface(w, o, aside), z: o.z + o.tx * aside, turn: facing(o.tx, o.tz) + Math.sin(this.t * 0.17 + k) * 0.12, at: rnd(k, 5) * 9, grow: end }, b, this.t);
        }
      });
      for (const d of day ? L.fly ?? [] : []) { const w = this.ways[d.reach], model = this.models[d.model]; if (w && model) for (let i = 0; i < d.count; i++) { const run = 2 * w.len, s = ((i + rnd(i, 8)) * run / d.count + this.t * d.pace) % run, back = s > w.len, o = along(w, back ? run - s : s); if (near(o.x, o.z, CLEAR)) this.put({ model, x: o.x, y: o.y + d.up + Math.sin(this.t * 0.4 + i) * 1.5, z: o.z, turn: facing(back ? -o.tx : o.tx, back ? -o.tz : o.tz), at: i, grow: 1 }, big(model.len), this.t); } }
      for (const t of this.fixed) { const beast = t.model.secs > 0; if (near(t.x, t.z, beast ? CLEAR : t.model.len > 5 ? CLEAR : 450) && (beast || t.model.len > 5 || mpp < CLOSE)) this.put(t, beast ? big(t.model.len) : 1, this.t); }
    }
    for (const m of Object.values(this.models)) for (const p of m.parts) p.batch.flush();
  }
}
