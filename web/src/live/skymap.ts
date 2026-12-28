import * as THREE from 'three';
import { toX, toZ } from '../../../shared/geo.ts';
import { DRY, echoes, overhead, rate, type Area, type Covers } from '../../../shared/radar.ts';
import { U } from '../engine/env.ts';

/**
 * The weather by place: where a satellite sees cloud, and where the radar sees rain. Both are laid on a square over the city that the
 * cloud shells, their shadows and the rain are drawn from. Without these feeds the sky is one amount all over, as before.
 */
export interface Clouds { box: Area; n: number; cover: string; tops: string }
export interface Radar { url?: string; bounds?: Covers; mercator?: boolean }
const bytes = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), FINE = 160;
/** How the radar layer shows an echo: blue for rain, then yellow and red for a storm. Below 10 dBZ it is dust, birds and noise, and not shown. */
const INK: [number, number, number, number, number][] = [[10, 120, 190, 225, 0], [16, 96, 178, 226, 105], [24, 36, 128, 196, 165], [33, 18, 86, 156, 190], [36, 240, 214, 70, 205], [44, 236, 136, 44, 220], [50, 206, 44, 40, 230], [60, 224, 110, 214, 235]];
const ink = (d: number, o: Uint8Array, k: number) => { if (d < 10) { o.fill(0, k, k + 4); return; } let i = 0; while (i < INK.length - 2 && INK[i + 1][0] < d) i++; const a = INK[i], b = INK[i + 1], t = Math.min(1, (d - a[0]) / (b[0] - a[0])); for (let c = 0; c < 4; c++) o[k + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * t; };

export class SkyMap {
  /** what stands over the city: deck in red, veil in green */ private tex: THREE.DataTexture | null = null; private now = new Float32Array(0); private goal = new Float32Array(0); private busy = false;
  private clouds: { ref: Clouds; cover: Uint8Array; tops: Uint8Array } | null = null; private below = -1; private url = ''; /** when to ask again for a picture that did not come */ private again = 0; private n = 0;
  /** echoes, FINE by FINE */ dbz: Float32Array | null = null; box: Area | null = null; /** the radar picture as this map shows it */ picture: THREE.DataTexture | null = null; onRadar: () => void = () => {};
  constructor(private load: (url: string) => Promise<{ data: Uint8ClampedArray; size: number } | null> = fromServer) {}

  /** The newest of both feeds; `below` is the airport's share of low and middle cloud, 0 to 1. Nothing for clouds takes the map away. */
  set(clouds: Clouds | undefined, radar: Radar | undefined, below: number) {
    if (radar?.mercator && radar.url && radar.bounds && clouds?.box) { if (radar.url !== this.url || (this.again && performance.now() > this.again)) { this.url = radar.url; this.again = 0; const box = clouds.box, at = radar.bounds; void this.load('/api/img?u=' + encodeURIComponent(radar.url)).then((p) => { if (!p) throw new Error('no picture'); if (this.url === radar.url) this.rain(echoes(p.data, p.size, at, box, FINE), box); }).catch(() => { if (this.url === radar.url) { this.dry(); this.again = performance.now() + 60e3; } }); } }
    else if (this.url) { this.url = ''; this.again = 0; this.dry(); }
    if (!clouds?.cover) { this.clouds = null; U.uSkyOn.value = 0; return; }
    const b = Math.round(below * 20) / 20; if (this.clouds?.ref === clouds && b === this.below) return;
    if (this.clouds?.ref !== clouds) this.clouds = { ref: clouds, cover: bytes(clouds.cover), tops: bytes(clouds.tops) }; this.below = b; this.mix();
  }
  /** Nothing is known of rain: an old picture must not stand for now. */
  private dry() { this.dbz = null; this.picture?.dispose(); this.picture = null; this.onRadar(); this.below = -1; }
  rain(dbz: Float32Array, box: Area) {
    this.dbz = dbz; this.box = box; const d = new Uint8Array(FINE * FINE * 4); for (let j = 0; j < FINE; j++) for (let i = 0; i < FINE; i++) ink(dbz[(FINE - 1 - j) * FINE + i], d, (j * FINE + i) * 4);  // a texture's rows start in the south
    this.picture?.dispose(); const t = (this.picture = new THREE.DataTexture(d, FINE, FINE, THREE.RGBAFormat)); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; this.mix(); this.onRadar();
  }
  private mix() {
    const c = this.clouds; if (!c) return; const n = c.ref.n, g = new Float32Array(n * n * 2); if (c.cover.length !== n * n) return;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const k = j * n + i, o = overhead(c.cover[k], c.tops[k] ?? 0, this.below, this.dbz ? this.at(this.dbz, (i + 0.5) / n, (j + 0.5) / n) : DRY); g[k * 2] = o.deck * 255; g[k * 2 + 1] = o.veil * 255; }
    this.goal = g; if (this.n !== n || !this.tex) { this.n = n; this.now = g.slice(); this.tex?.dispose(); this.tex = new THREE.DataTexture(new Uint8Array(n * n * 2), n, n, THREE.RGFormat); this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter; U.uSkyMap.value = this.tex; }
    const [w, s, e, nn] = c.ref.box; U.uSkyBox.value.set(toX(w), toZ(nn), toX(e) - toX(w), toZ(s) - toZ(nn)); U.uSkyOn.value = 1; this.busy = true;
  }
  private at(g: Float32Array, u: number, v: number) { return u < 0 || v < 0 || u >= 1 || v >= 1 ? DRY : g[Math.floor(v * FINE) * FINE + Math.floor(u * FINE)]; }
  /** A new picture fades in over a few seconds, so that clouds do not jump. */
  update(dt: number) {
    if (!this.busy || !this.tex) return; const k = 1 - Math.exp(-dt * 0.9), d = this.tex.image.data as Uint8Array; let far = 0; for (let i = 0; i < d.length; i++) { const v = (this.now[i] += (this.goal[i] - this.now[i]) * k); far = Math.max(far, Math.abs(this.goal[i] - v)); d[i] = v; } this.tex.needsUpdate = true; this.busy = far > 1;
  }
  /** Rain over a spot (mm/h), or undefined where the radar does not say. */
  rainAt(x: number, z: number): number | undefined { if (!this.dbz || !this.box) return undefined; const [w, s, e, n] = this.box, u = (x - toX(w)) / (toX(e) - toX(w)), v = (z - toZ(n)) / (toZ(s) - toZ(n)); return u < 0 || v < 0 || u >= 1 || v >= 1 ? undefined : rate(this.at(this.dbz, u, v)); }
  /** Places where it rains enough to be seen from afar, 2 km apart, hardest first. */
  showers(most = 1500): { x: number; z: number; dbz: number }[] {
    if (!this.dbz || !this.box) return []; const [w, s, e, n] = this.box, out: { x: number; z: number; dbz: number }[] = [], T = 2;
    for (let j = 0; j < FINE; j += T) for (let i = 0; i < FINE; i += T) { let m = DRY; for (let b = 0; b < T; b++) for (let a = 0; a < T; a++) m = Math.max(m, this.dbz[(j + b) * FINE + i + a]); if (m >= 18) out.push({ x: toX(w + ((e - w) * (i + T / 2)) / FINE), z: toZ(n + ((s - n) * (j + T / 2)) / FINE), dbz: m }); }
    return out.sort((a, b) => b.dbz - a.dbz).slice(0, most);
  }
}
async function fromServer(url: string) { const im = new Image(); im.src = url; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d', { willReadFrequently: true }); if (!g || im.width !== im.height) return null; g.drawImage(im, 0, 0); return { data: g.getImageData(0, 0, im.width, im.height).data, size: im.width }; }
