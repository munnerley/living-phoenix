import * as THREE from 'three';
import { MOVING, type Entity, type EntityKind } from '../../../shared/model.ts';
import { CITY } from '../../../shared/city.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import { U } from '../engine/env.ts';
import type { Engine } from '../engine/engine.ts';
import { Batch, MODELS } from './models.ts';
import { COMMON_FRAG, COMMON_VERT } from '../engine/env.ts';

export class Path {
  s: Float32Array; len: number; n: number;
  constructor(public p: Float32Array, public dir = -1, public closed = false) { this.n = p.length / 4; this.s = new Float32Array(this.n); for (let i = 1; i < this.n; i++) this.s[i] = this.s[i - 1] + Math.hypot(p[i * 4] - p[i * 4 - 4], p[i * 4 + 1] - p[i * 4 - 3]); this.len = this.s[this.n - 1]; }
  at(s: number, o: { x: number; y: number; z: number; tx: number; tz: number; u: number }) {
    s = Math.min(this.len, Math.max(0, s)); let a = 0, b = this.n - 1; while (b - a > 1) { const m = (a + b) >> 1; if (this.s[m] <= s) a = m; else b = m; }
    const L = this.s[b] - this.s[a] || 1, t = (s - this.s[a]) / L, p = this.p, i = a * 4, j = b * 4; o.x = p[i] + (p[j] - p[i]) * t; o.z = p[i + 1] + (p[j + 1] - p[i + 1]) * t; o.y = p[i + 2] < 0 && p[i + 2] === -1 ? -1 : p[j + 2] === -1 ? -1 : p[i + 2] + (p[j + 2] - p[i + 2]) * t; o.tx = (p[j] - p[i]) / L; o.tz = (p[j + 1] - p[i + 1]) / L; o.u = t < 0.5 ? p[i + 3] : p[j + 3]; return o;
  }
  project(x: number, z: number, hint = -1): [number, number] { let bd = Infinity, bs = 0; const p = this.p; for (let i = 0; i < this.n - 1; i++) { const ax = p[i * 4], az = p[i * 4 + 1], dx = p[i * 4 + 4] - ax, dz = p[i * 4 + 5] - az, l2 = dx * dx + dz * dz || 1, t = Math.min(1, Math.max(0, ((x - ax) * dx + (z - az) * dz) / l2)), ex = ax + dx * t - x, ez = az + dz * t - z, s = this.s[i] + Math.sqrt(l2) * t; let d = ex * ex + ez * ez; if (hint >= 0) d += Math.min(400, Math.abs(s - hint)) * 4; if (d < bd) { bd = d; bs = s; } } return [bs, Math.sqrt(bd)]; }
}
export interface RailRoute { color: string; name: string; type: string; lines: Path[] }
/**
 * The track a train is on. Its satellite fix is up to a block off, too coarse to tell two tracks 4 m apart, so the way it is heading decides:
 * the lines run as their trains do. `sgn` is 1 along the line and -1 against it, and not given when the heading is not known.
 */
export function onRails(lines: Path[], x: number, z: number, heading?: number, now?: Path | null, s = -1, reach = 130): { path: Path; s: number; sgn?: number } | undefined {
  const o = { x: 0, y: 0, z: 0, tx: 0, tz: 0, u: 0 }, h = heading === undefined ? undefined : (heading * Math.PI) / 180; let best: { path: Path; s: number; sgn?: number } | undefined, least = Infinity;
  for (const path of lines) {
    const [at, d] = path.project(x, z, path === now ? s : -1); if (d > reach) continue; path.at(at, o);
    const along = h === undefined ? undefined : o.tx * Math.sin(h) - o.tz * Math.cos(h), k = d + (path === now ? -14 : 0) + (along !== undefined && along < -0.5 ? 40 : 0);
    if (k < least) { least = k; best = { path, s: at, sgn: along === undefined ? undefined : along >= 0 ? 1 : -1 }; }
  }
  return best;
}
/**
 * The line a bus is on, and which way along it. A line runs as its buses do, so of the lines of a route the one that goes the bus's way is its own, even
 * where the other passes nearer to its satellite fix. While it stands still its heading says nothing, and `heading` is not given.
 */
export function busLine(lines: Path[], x: number, z: number, heading?: number, dir?: number, now?: Path | null, s = -1, sgn = 1, reach = 50): { path: Path; s: number; sgn: number } | undefined {
  const o = { x: 0, y: 0, z: 0, tx: 0, tz: 0, u: 0 }, h = heading === undefined ? undefined : (heading * Math.PI) / 180; let best: { path: Path; s: number; sgn: number } | undefined, least = Infinity;
  for (const path of lines) {
    const [at, d] = path.project(x, z, path === now ? s : -1); if (d > reach) continue; path.at(at, o);
    const along = h === undefined ? 0 : o.tx * Math.sin(h) - o.tz * Math.cos(h), k = d + (path !== now ? 0 : h === undefined ? -30 : -14) + (along < -0.4 ? 60 : 0) + (path.dir >= 0 && dir !== undefined && path.dir !== dir ? 9 : 0);
    // turning a corner, or standing: as it went before, or else as the line goes
    if (k < least) { least = k; best = { path, s: at, sgn: along > 0.4 ? 1 : along < -0.4 ? -1 : path === now ? sgn : path.dir >= 0 && dir !== undefined && path.dir !== dir ? -1 : 1 }; }
  }
  return best;
}
/**
 * How far to the right of its line a bus is drawn, in metres: on its own side of the road, and from far off as much farther as it takes to tell the two sides
 * apart. `curb` is for lines that already run along the curb lane (tools/bake/buslanes.py); other lines run along the middle of the road.
 */
export const roadside = (mpp: number, curb: boolean, sgn = 1) => Math.max(curb ? (sgn < 0 ? 2 * LANE : 0) : 4, Math.min(30, 5.5 * mpp) - (curb && sgn > 0 ? LANE : 0));
const LANE = 7;
/** Rendered state of one moving thing. Displayed position chases observed fixes; it never invents new ones. */
export interface Track { e: Entity; kind: EntityKind; x: number; y: number; z: number; hd: number; path: Path | null; s: number; s0: number; s1: number; x0: number; z0: number; y0: number; x1: number; z1: number; y1: number; t0: number; T: number; sgn: number; lastFix: number; gap: number; u: number; vx: number; vz: number; vy: number; seed: number; color: THREE.Color; model: string; born: number; /** metres a plane is drawn below `y`, to stay in a near view from above */ low: number; /** metres a bus is drawn to the right of its line */ side: number; trail: Float32Array; tn: number; ti: number; tt: number; fade: number; speed: number; fixes: number }
const DR = new Set<EntityKind>(['aircraft', 'helicopter', 'vessel']);
/** Where the middle of a plane `len` metres long is, drawn `scale` times its size, when its nose wheel is at x, z and it points to `hd`: the nose stays short of the gate at any size. */
export function parked(x: number, z: number, hd: number, len: number, scale = 1): [x: number, z: number] { const h = (hd * Math.PI) / 180, back = (len / 2) * scale - NOSE; return [x - Math.sin(h) * back, z + Math.cos(h) * back]; }
/** metres from the nose wheel to the nose */
const NOSE = 5;
/** the stand a plane is at (server/src/adapters/air/_stands.ts) */
const standOf = (e: Entity) => (e.props.onGround === true && Array.isArray(e.props.stand) ? (e.props.stand as [number, number, number]) : undefined);
const ICAO_W = /^(B76|B77|B78|A33|A34|A35|A30|A31[0]|MD11|DC10|B74|A38|IL96)/, ICAO_R = /^(E1[0-9]|E7|E9[0]|CRJ|E45|E135|E145|E170|E75)/, ICAO_P = /^(DH8|AT[4-7]|DHC|SF34|C402|TECN|P212|PC12|C208|B190|BE[129]|SW4|JS|E120)/, ICAO_B = /^(GL|CL[36]|C25|C5[0-9]|C6[0-9]|C7[0-9]|LJ|F2T|F9|FA|E5|H25|G[A1-9]|GA|ASTR|BE40|HDJT|PRM|PC24|SF50|EA50)/;
export function aircraftModel(type = '', cat = ''): string { if (/^B74|A38|A34/.test(type)) return 'quad'; if (ICAO_W.test(type) || cat === 'A5') return 'wide'; if (ICAO_R.test(type)) return 'regional'; if (ICAO_P.test(type)) return 'prop'; if (ICAO_B.test(type)) return 'bizjet'; if (cat === 'A7' || /^(H60|EC|AS3|B40|B06|R44|R22|S76|A109|A139|B429)/.test(type)) return 'heli'; if (cat === 'A1' || /^(C1|P28|SR2|DA|BE3|M20|PA|C82)/.test(type)) return 'ga'; return cat === 'A2' ? 'bizjet' : 'narrow'; }
/** How high the city stands above the sea: its airport's ground. */
const FIELD = CITY.airport?.groundM ?? 0;
/**
 * Where to draw an altitude (metres above the sea). More than 250 m above the airport's ground (`field`) it is compressed, so cruising traffic stays
 * inside the diorama; within 250 m of the ground beneath (`ground`) it is true, so approaches are too, and nothing flies through a mountain.
 */
export const skyY = (alt: number, ground = 0, field = 0) => { const up = alt - field; return Math.max(ground + 0.1, ground + Math.min(250, alt - ground), field + (up < 250 ? up : 250 + (up - 250) * 0.22)); };
const step01 = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
/** How strongly a vehicle's dot shows, by how long the vehicle itself is on the screen (pixels): it goes as the vehicle can be made out, and later for the selected one, to zoom in on. */
/** How wide it is, in pixels as the page counts them: from high up, where hundreds are in view, smaller. */
export const dotWide = (mpp: number) => 21 - 8 * step01(5, 24, mpp);
export const dotShows = (px: number, selected = false) => 1 - (selected ? step01(60, 110, px) : step01(36, 72, px));
/**
 * How far to lower a plane so that it still crosses a view from above. Cruising traffic is drawn up to 3 km high, and a camera nearer the ground than that would have it
 * behind its back: seen from above it passes at a third of the camera's height, near the place it is really over, but never below 300 m, so not near the roofs. Looking to the horizon it stays up in the sky.
 */
export const lowered = (y: number, ground: number, cam: number, tilt: number) => Math.max(0, y - ground - Math.max(300, (cam - ground) * 0.35)) * step01(25, 45, tilt);
const AIRLINE: [RegExp, string][] = [[/^JBU/, '#1b4f9c'], [/^DAL|^EDV/, '#a3132f'], [/^AAL|^RPA|^ENY|^JIA|^PDT/, '#2f66a8'], [/^UAL/, '#12418c'], [/^SWA/, '#e0a526'], [/^NKS/, '#e5c419'], [/^FFT/, '#2c7a4b'], [/^KAP/, '#2a6ca0'], [/^BAW/, '#1f3c7d'], [/^DLH/, '#1b2f5f'], [/^AFR/, '#2a3f8f'], [/^EIN/, '#1d8a6b'], [/^ICE/, '#173a72'], [/^UAE/, '#b4232c'], [/^QTR/, '#6b2140'], [/^THY/, '#b3202b'], [/^FDX/, '#5b2c86'], [/^UPS/, '#5c3b1e'], [/^ACA|^JZA/, '#b3202b'], [/^VIR/, '#a8182f'], [/^KLM/, '#2f9fd0'], [/^TAP/, '#2e8a4e'], [/^SAS/, '#23357a'], [/^IBE/, '#c8872a'], [/^HAL/, '#5b2a7a'], [/^ASA/, '#1d4f72']];

export class Fleet {
  tracks = new Map<string, Track>(); rail: Record<string, RailRoute> = {}; bus: Record<string, Path[]> = {}; private curb = false; group = new THREE.Group(); private batch = new Map<string, Batch>(); hidden = new Set<string>(); selected: string | null = null; hover: string | null = null; trails = true; xray = 0; playback = 1; lines: THREE.Group = new THREE.Group(); private dots: THREE.Points; private dotN = 0; private dotPx = { value: 21 }; private trailMesh: THREE.LineSegments; private wake: THREE.InstancedMesh; private wakeN = 0; visible: Track[] = []; show: (t: Track) => boolean = () => true; stationsY = new Map<string, number>();
  private M = new THREE.Matrix4(); private Q = new THREE.Quaternion(); private E = new THREE.Euler(0, 0, 0, 'YXZ'); private V = new THREE.Vector3(); private S = new THREE.Vector3(); private o = { x: 0, y: 0, z: 0, tx: 0, tz: 0, u: 0 }; private behind = { at: 0, id: '', yes: false }; private sight = new THREE.Ray();
  /** Whether a building stands between the eye and the selected vehicle; looked up a few times a second. */
  private covered(t: Track, eye: THREE.Vector3, now: number): boolean {
    const b = this.behind; if (b.id === t.e.id && now - b.at < 250) return b.yes; b.at = now; b.id = t.e.id; const to = this.sight.direction.set(t.x, t.y + 2, t.z).sub(eye), far = to.length(); to.normalize(); this.sight.origin.copy(eye);
    const hit = this.en.city.pick(this.sight); return (b.yes = !!hit && hit.point.distanceTo(eye) < far - 4);
  }
  constructor(private en: Engine) {
    this.group.matrixAutoUpdate = false; en.scene.add(this.group); const N = 3000, g = new THREE.BufferGeometry(); for (const [k, n] of [['position', 3], ['col', 4], ['big', 1]] as const) { const a = new THREE.BufferAttribute(new Float32Array(N * n), n); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); }
    this.dots = new THREE.Points(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: true, uniforms: { ...U, uDot: this.dotPx }, vertexShader: /* a dot is tested as if it lay nearer, so that no building hides it, but a mountain does; the selected one (`big` 1) shows through both. From 2 up it is the shade behind a plane, that many pixels wide, and lies farther */ 'attribute vec4 col; attribute float big; uniform float uDot; varying vec4 vC; varying float vB; void main(){ vC=col; vB=big; vec4 mv=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mv; float d=length(mv.xyz); vec4 q=projectionMatrix*vec4(mv.xyz*(big>1.5?1.+90./d:1.-min(400./d,.5)),1.); gl_Position.z=big>.5&&big<1.5?-.99*gl_Position.w:q.z/q.w*gl_Position.w; gl_PointSize=big>1.5?big:uDot*(1.+.4*big); }', fragmentShader: 'precision highp float; uniform float uLamps; varying vec4 vC; varying float vB; void main(){ vec2 p=gl_PointCoord*2.-1.; float d=length(p); if(d>1.) discard; if(vB>1.5){ float k=1.-d; gl_FragColor=vec4(vC.rgb,k*k*(3.-2.*k)*vC.a*(1.-clamp(uLamps,0.,1.))); return; } float a=smoothstep(1.,.6,d); float r=smoothstep(.62,.5,d); /* a dark color is told better a shade lighter */ float top=max(vC.r,max(vC.g,vC.b)); vec3 c=mix(vec3(.98,.97,.94),vC.rgb*clamp(.42/max(top,.01),1.,4.),r); gl_FragColor=vec4(c*(1.+uLamps*1.6*r),a*vC.a); }' })); this.dots.frustumCulled = false; this.dots.renderOrder = 45; this.group.add(this.dots);
    const tg = new THREE.BufferGeometry(), TN = 40000; for (const [k, n] of [['position', 3], ['col', 4]] as const) { const a = new THREE.BufferAttribute(new Float32Array(TN * n), n); a.setUsage(THREE.DynamicDrawUsage); tg.setAttribute(k, a); }
    this.trailMesh = new THREE.LineSegments(tg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { ...U }, vertexShader: 'attribute vec4 col; varying vec4 vC; void main(){ vC=col; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }', fragmentShader: 'precision highp float; uniform float uLamps; varying vec4 vC; void main(){ gl_FragColor=vec4(vC.rgb*(1.+uLamps*.8),vC.a); }' })); this.trailMesh.frustumCulled = false; this.trailMesh.renderOrder = 44; this.group.add(this.trailMesh);
    const wg = new THREE.PlaneGeometry(1, 1); wg.rotateX(-Math.PI / 2); wg.translate(0, 0, 0.5); this.wake = new THREE.InstancedMesh(wg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { ...U }, vertexShader: 'varying vec2 vU; varying vec3 vW; void main(){ vU=vec2(position.x*2.,position.z); vec4 w=modelMatrix*instanceMatrix*vec4(position,1.); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; gl_Position.z-=.0002*gl_Position.w; }', fragmentShader: COMMON_FRAG + 'varying vec2 vU; varying vec3 vW; void main(){ float x=abs(vU.x),t=vU.y; float arm=exp(-pow((x-.12-t*.8)/(.05+t*.12),2.))*(1.-t); float core=exp(-pow(x/(.16+t*.2),2.))*exp(-t*3.); float n=.45+.8*noise(vW.xz*.05); float a=(arm*.5+core*.65)*n*smoothstep(0.,.03,t); gl_FragColor=vec4(vec3(.85,.9,.92)*(uSunCol*.28+uSkyCol*.9+uLamps*.02),a*.62); }' }), 128); this.wake.frustumCulled = false; this.wake.renderOrder = 6; this.group.add(this.wake); en.scene.add(this.lines);
  }
  async load() {
    const d = await (await fetch('/city/shapes.json?v=' + this.en.city.version)).json();
    for (const [id, r] of Object.entries<any>(d.rail)) this.rail[id] = { ...r, lines: r.lines.map((l: number[]) => new Path(Float32Array.from(l))) };
    this.curb = !!d.curb;
    for (const [id, ls] of Object.entries<any>(d.bus)) this.bus[id] = ls.map((l: number[]) => { const n = (l.length - 1) / 3, p = new Float32Array(n * 4); for (let i = 0; i < n; i++) { p[i * 4] = l[1 + i * 3]; p[i * 4 + 1] = l[2 + i * 3]; p[i * 4 + 2] = l[3 + i * 3]; } return new Path(p, l[0]); });
    this.buildLines(); for (const t of this.tracks.values()) this.snap(t, t.x1, t.z1);
  }
  private other: Record<string, string> = {};
  /** Other colors for some rail lines and their trains, by route; none for their own (trafficRail in shared/city.ts). */
  recolor(c: Record<string, string>) { this.other = c; this.buildLines(); for (const t of this.tracks.values()) this.style(t); }
  /** Route ribbons: quiet on the surface, dashed and x-rayed where they run underground. */
  private buildLines() {
    for (const m of this.lines.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } this.lines.clear();
    const P: number[] = [], C: number[] = [], A: number[] = [], Pu: number[] = [], Cu: number[] = [], Au: number[] = []; const W = 1;
    for (const [id, r] of Object.entries(this.rail)) { const k = new THREE.Color(this.other[id] ?? r.color), sv = r.type === 'ferry'; for (const l of r.lines) { const p = l.p; for (let i = 0; i < l.n - 1; i++) { const a = i * 4, b = a + 4, dx = p[b] - p[a], dz = p[b + 1] - p[a + 1], L = Math.hypot(dx, dz) || 1, nx = -dz / L, nz = dx / L, u = p[a + 3] === 1 || p[b + 3] === 1, O = u ? Pu : P, K = u ? Cu : C, Q = u ? Au : A; const q = (e: number, sd: number, s: number) => { O.push(p[e], p[e + 2] + (sv ? 0.8 : 1.2), p[e + 1]); K.push(k.r, k.g, k.b); Q.push(nx * sd * W, nz * sd * W, s, sv ? 1 : r.type === 'commuter' ? 2 : r.type === 'silverline' ? 3 : 0); }; q(a, 1, l.s[i]); q(a, -1, l.s[i]); q(b, 1, l.s[i + 1]); q(b, 1, l.s[i + 1]); q(a, -1, l.s[i]); q(b, -1, l.s[i + 1]); } } }
    const mk = (p: number[], c: number[], a: number[], under: boolean) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('col', new THREE.Float32BufferAttribute(c, 3)); g.setAttribute('ex', new THREE.Float32BufferAttribute(a, 4)); const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false, depthTest: !under, uniforms: { ...U, uMpp: { value: 1 }, uUnder: { value: under ? 1 : 0 } }, vertexShader: 'attribute vec3 col; attribute vec4 ex; uniform float uMpp; varying vec3 vC; varying float vS,vK; void main(){ float w=max(ex.w==1.?1.:1.6,uMpp*(ex.w==1.?.5:ex.w==2.?.9:ex.w==3.?.8:1.25)); vC=col; vS=ex.z; vK=ex.w; vec3 p=position; p.xz+=ex.xy*w; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); gl_Position.z-=.0007*gl_Position.w; }', fragmentShader: 'precision highp float; uniform float uMpp,uUnder,uLamps,uXray; varying vec3 vC; varying float vS,vK; void main(){ float a=smoothstep(.35,2.6,uMpp)*.55; if(uUnder>.5){ float d=step(.45,fract(vS/(uMpp*9.))); a=mix(a*.30*mix(.12,1.,d),.95,uXray); } else a=max(a,uXray*.9); if(vK==1.){ float d=step(.5,fract(vS/(uMpp*10.))); a*=.1*d*(1.-.6*uLamps); } if(vK==2.) a*=.75; vec3 col=vK==1.?mix(vC,vec3(.72,.86,.92),.55):vC; gl_FragColor=vec4(col*(1.+uLamps*(vK==1.?-.5:.12)+uXray*.6),a); }' })); m.frustumCulled = false; m.renderOrder = under ? 38 : 20; this.lines.add(m); };
    mk(P, C, A, false); mk(Pu, Cu, Au, true);
  }
  set(e: Entity, dur?: number) {
    if (!MOVING.has(e.kind)) return; const now = performance.now(), air = e.kind === 'aircraft' || e.kind === 'helicopter', st = standOf(e), [x, z] = st ? parked(toX(st[1]), toZ(st[0]), st[2], MODELS[aircraftModel(String(e.props.type ?? ''), String(e.props.category ?? ''))].len) : [toX(e.lon), toZ(e.lat)]; let t = this.tracks.get(e.id); const ground = air && e.props.onGround === true, y = air ? (ground ? -2 : Math.max(0, e.alt ?? 0)) : -1;
    if (!t) { t = { e, kind: e.kind, x, y: 0, z, hd: st?.[2] ?? e.heading ?? 0, path: null, s: 0, s0: 0, s1: 0, x0: x, z0: z, y0: y, x1: x, z1: z, y1: y, t0: now, T: 1, sgn: 1, lastFix: e.t, gap: 8000, u: 0, vx: 0, vz: 0, vy: 0, seed: Math.random(), color: new THREE.Color(), model: '', born: now, low: 0, side: 0, trail: new Float32Array(0), tn: 0, ti: 0, tt: 0, fade: 0, speed: e.speed ?? 0, fixes: 1 }; this.tracks.set(e.id, t); this.style(t); this.snap(t, x, z); t.s = t.s0 = t.s1; if (air) t.y = y >= 0 ? skyY(y, 0, FIELD) : FIELD; return; }
    t.e = e; this.style(t); t.speed = e.speed ?? t.speed; if (e.t === t.lastFix && x === t.x1 && z === t.z1) return; const g = Math.max(800, e.t - t.lastFix); t.gap = t.gap * 0.6 + Math.min(g, 30000) * 0.4; t.lastFix = e.t; t.fixes++;
    if (DR.has(e.kind)) { const v = st ? 0 : e.speed ?? 0, h = ((e.heading ?? t.hd) * Math.PI) / 180; t.vx = Math.sin(h) * v; t.vz = -Math.cos(h) * v; t.vy = Number(e.props.vr ?? 0) || 0; t.x1 = x; t.z1 = z; t.y1 = y; t.t0 = now; t.T = dur ?? Math.min(2500, t.gap); t.x0 = t.x; t.z0 = t.z; t.y0 = t.y; return; }
    const ox = t.x, oz = t.z; t.x0 = ox; t.z0 = oz; t.x1 = x; t.z1 = z; t.t0 = now; t.T = dur ?? Math.min(22000, Math.max(3000, t.gap * 1.08)); const op = t.path, sure = this.snap(t, x, z); if (t.path && t.path === op) { t.s0 = t.s; const ds = t.s1 - t.s0; if (Math.abs(ds) > 2500) t.s0 = t.s1; else if (sure) { if (ds * t.sgn < 0 && Math.abs(ds) < 150) t.s1 = t.s0; /* a train does not back up for a stray fix */ } else if (Math.abs(ds) > 12) t.sgn = Math.sign(ds); } else if (t.path) { const [s, d] = t.path.project(ox, oz); t.s0 = d < 260 ? s : t.s1; t.s = t.s0; const ds = t.s1 - t.s0; if (Math.abs(ds) > 2500) t.s0 = t.s1; else if (!sure && Math.abs(ds) > 6) t.sgn = Math.sign(ds); }
    if (Math.hypot(x - ox, z - oz) > 4000) { t.x = t.x0 = x; t.z = t.z0 = z; }
  }
  /** Puts a vehicle on its line. True when that also settled which way along it the vehicle is going. */
  private snap(t: Track, x: number, z: number): boolean {
    const r = String(t.e.props.route ?? ''), rr = this.rail[r], list = rr ? rr.lines : this.bus[r]; if (!list || t.kind === 'shuttle') { t.path = null; return false; }
    if (rr && rr.type !== 'ferry') { const on = onRails(list, x, z, t.e.heading, t.path, t.s); t.path = on?.path ?? null; if (!on) return false; t.s1 = on.s; if (on.sgn) t.sgn = on.sgn; return on.sgn !== undefined; }
    if (!rr) {
      const e = t.e, still = (e.speed ?? 9) < 1 && (!!t.path || !e.heading), on = busLine(list, x, z, still ? undefined : e.heading, e.props.dir as number | undefined, t.path, t.s, t.sgn);
      t.path = on?.path ?? null; if (!on) return false; t.s1 = on.s; t.sgn = on.sgn; return true;
    }
    const dir = t.e.props.dir as number; let best: Path | null = null, bd = Infinity, bs = 0;
    for (const p of list) { const [s, d] = p.project(x, z, p === t.path ? t.s : -1); let k = d + (p === t.path ? -14 : 0) + (p.dir >= 0 && p.dir !== dir ? 9 : 0); if (k < bd) { bd = k; best = p; bs = s; } } if (!best || bd > 500) { t.path = null; return false; }
    const fresh = t.path !== best; t.path = best; t.s1 = bs; if (fresh) { const o = best.at(bs, this.o); if (t.fixes <= 1 || !t.sgn) { if (best.dir >= 0) t.sgn = best.dir === dir ? 1 : -1; else { const h = ((t.e.heading ?? t.hd) * Math.PI) / 180; t.sgn = o.tx * Math.sin(h) - o.tz * Math.cos(h) >= 0 ? 1 : -1; } } }
    return false;
  }
  private style(t: Track) {
    const e = t.e, p = e.props, cs = String(p.callsign ?? ''); let c = String(p.color ?? '');
    switch (e.kind) { case 'subway': t.model = 'subway'; break; case 'lightrail': t.model = CITY.trains?.[String(p.route)] ? 'tram' : 'trolley'; break; case 'commuter': t.model = 'coach'; c ||= '#80276C'; break; case 'amtrak': t.model = 'coach'; c ||= '#1c5c8c'; break; case 'bus': t.model = 'bus'; c ||= '#FFC72C'; break; case 'silverline': t.model = 'artic'; c = '#8a959c'; break; case 'shuttle': t.model = 'shuttle'; c ||= '#b5653a'; break; case 'ferry': t.model = 'ferry'; c = '#2f86a6'; break; case 'helicopter': t.model = 'heli'; c ||= '#c25b3a'; break; case 'aircraft': t.model = aircraftModel(String(p.type ?? ''), String(p.category ?? '')); c = AIRLINE.find(([r]) => r.test(cs))?.[1] ?? c; c ||= '#7d8a94'; break;
      case 'vessel': t.model = ({ cargo: 'container', container: 'container', tanker: 'tanker', tug: 'tug', pilot: 'boat', passenger: 'ferry', ferry: 'ferry', cruise: 'cruise', sailing: 'sail', fishing: 'fishing', research: 'fishing' } as any)[String(p.class)] ?? 'boat'; c ||= ({ cargo: '#3a5a7a', container: '#3a5a7a', tanker: '#9a4a38', tug: '#c98a2b', cruise: '#2f6da8', sailing: '#e8dcc0', fishing: '#3d7d78' } as any)[String(p.class)] ?? '#56707f'; break; }
    const r = String(p.route ?? ''); if (e.kind !== 'bus' && this.other[r] && this.rail[r]) c = this.other[r];
    if (c) t.color.set(c);
  }
  drop(id: string) { this.tracks.delete(id); if (this.selected === id) this.selected = null; }
  clear() { this.tracks.clear(); }
  pos(id: string): THREE.Vector3 | null { const t = this.tracks.get(id); return t ? new THREE.Vector3(t.x, t.y - t.low, t.z) : null; }
  private b(k: string, ghost: boolean) { const key = k + (ghost ? '!' : ''); let b = this.batch.get(key); if (!b) this.batch.set(key, (b = new Batch(MODELS[k].geo, ghost, this.group, (o, old) => { const c = this.en.casters, i = old ? c.indexOf(old) : -1; if (i < 0) c.push(o); else c[i] = o; /* an outgrown mesh would go on casting the shadows it last had */ }))); return b; }
  /** visual exaggeration so miniatures stay legible as the view widens */
  scaleOf(t: Track, mpp: number): number { const L = t.kind === 'vessel' ? Math.max(8, Number(t.e.props.length) || 20) : MODELS[t.model].len, air = t.kind === 'aircraft' || t.kind === 'helicopter'; const px = air ? (t.model === 'ga' || t.model === 'heli' ? 14 : 22) + (t.e.props.onGround ? 0 : /* by day no lamps pick it out */ 8 + 24 * (1 - Math.min(1, U.uLamps.value))) : t.kind === 'ferry' ? 20 : t.kind === 'vessel' ? 15 : t.kind === 'bus' || t.kind === 'shuttle' ? 9.5 : t.kind === 'commuter' || t.kind === 'amtrak' ? 11 : 10; return Math.max(1, Math.min((px * mpp) / L, air ? 46 : 16)); }
  update(now: number, dt: number, skew: number) {
    const mpp = this.en.mpp, dpr = this.en.canvas.width / Math.max(1, this.en.canvas.clientWidth), day = 1 - Math.min(1, U.uLamps.value), city = this.en.city, o = this.o, fr = this.en.frustum, sph = new THREE.Sphere(); this.visible.length = 0; this.dotN = 0; this.wakeN = 0; const dp = this.dots.geometry.getAttribute('position') as THREE.BufferAttribute, dc = this.dots.geometry.getAttribute('col') as THREE.BufferAttribute, db = this.dots.geometry.getAttribute('big') as THREE.BufferAttribute, rig = this.en.rig, eye = rig.cam.position, srv = Date.now() + skew, tide = U.uTide.value;
    const tp = this.trailMesh.geometry.getAttribute('position') as THREE.BufferAttribute, tc = this.trailMesh.geometry.getAttribute('col') as THREE.BufferAttribute; let tn = 0;
    this.dotPx.value = dotWide(mpp) * dpr; for (const m of this.lines.children as THREE.Mesh[]) (m.material as THREE.ShaderMaterial).uniforms.uMpp.value = mpp;
    for (const t of this.tracks.values()) {
      const k = Math.min(1, (now - t.t0) / t.T), px = t.x, pz = t.z; let pitch = 0, bank = 0;
      if (DR.has(t.kind)) {
        const age = Math.min(25, Math.max(0, (this.playback !== 1 ? 0 : (srv - t.lastFix) / 1000))), tx = t.x1 + t.vx * age, tz = t.z1 + t.vz * age, e = 1 - Math.exp(-dt * (this.playback !== 1 ? 5 : 1.6)); if (Math.hypot(tx - t.x, tz - t.z) > 6000) { t.x = tx; t.z = tz; } if (this.playback !== 1) { t.x = t.x0 + (t.x1 - t.x0) * k; t.z = t.z0 + (t.z1 - t.z0) * k; } else { t.x += t.vx * dt; t.z += t.vz * dt; t.x += (tx - t.x) * e; t.z += (tz - t.z) * e; }
        const hd = standOf(t.e)?.[2] ?? t.e.heading ?? t.hd, dh = ((((hd - t.hd) % 360) + 540) % 360) - 180; t.hd += dh * (1 - Math.exp(-dt * 2)); bank = Math.max(-0.4, Math.min(0.4, dh * 0.03));
        if (t.kind === 'vessel') t.y = tide + Math.sin(now * 0.001 + t.seed * 9) * 0.12; else { const alt = t.y1 === -2 ? -2 : t.y1 + t.vy * age, g = Math.max(0, city.height(t.x, t.z)), ty = alt === -2 ? g + 0.1 : skyY(alt, g, FIELD); t.y += (ty - t.y) * (1 - Math.exp(-dt * 1.2)); pitch = alt === -2 ? 0 : Math.max(-0.12, Math.min(0.25, t.vy * 0.016)); if (alt === -2) bank = 0; const low = alt === -2 || (rig.follow && t.e.id === this.selected) ? 0 : lowered(t.y, g, eye.y, rig.pose.tilt); t.low += (low - t.low) * (1 - Math.exp(-dt * 3)); }
      } else if (t.path) {
        t.s = t.s0 + (t.s1 - t.s0) * k; t.path.at(t.s, o); t.x = o.x; t.z = o.z; t.y = o.y === -1 ? city.height(o.x, o.z) + 0.25 : t.kind === 'ferry' ? tide : o.y; t.u = o.u; if (t.kind === 'bus') { const w = roadside(mpp, this.curb, t.sgn); t.side += (w - t.side) * (1 - Math.exp(-dt * 6)); t.x -= o.tz * t.sgn * t.side; t.z += o.tx * t.sgn * t.side; } let hd = Math.atan2(o.tx * t.sgn, -o.tz * t.sgn) * 57.2958; const dh = ((((hd - t.hd) % 360) + 540) % 360) - 180; t.hd += dh * (1 - Math.exp(-dt * 7));
      } else { t.x = t.x0 + (t.x1 - t.x0) * k; t.z = t.z0 + (t.z1 - t.z0) * k; t.u = 0; t.y = t.kind === 'ferry' ? tide : Math.max(city.height(t.x, t.z), 0) + 0.25; const mv = Math.hypot(t.x1 - t.x0, t.z1 - t.z0); const hd = mv > 8 ? Math.atan2(t.x1 - t.x0, -(t.z1 - t.z0)) * 57.2958 : (t.e.heading ?? t.hd); const dh = ((((hd - t.hd) % 360) + 540) % 360) - 180; t.hd += dh * (1 - Math.exp(-dt * 3)); }
      if (!this.show(t)) continue; t.fade = Math.min(1, t.fade + dt * 1.5); const sc = this.scaleOf(t, mpp), model = MODELS[t.model]; const air = t.kind === 'aircraft' || t.kind === 'helicopter', Y = t.y - t.low;
      if (this.trails && (air || t.kind === 'ferry' || t.kind === 'vessel')) { const dtm = air ? 700 : 2500, cap = air ? 110 : 90; if (now - t.tt > dtm / Math.max(1, this.playback)) { t.tt = now; /* after a gap, as when the page was in the background, the old trail would hang in the air far behind: it starts afresh */ if (t.tn) { const j = ((t.ti + cap - 1) % cap) * 3; if (Math.hypot(t.trail[j] - t.x, t.trail[j + 2] - t.z) > 2500) t.tn = t.ti = 0; } if (Math.hypot(px - t.x, pz - t.z) < 3000 && (t.tn === 0 || Math.hypot(t.trail[((t.ti + cap - 1) % cap) * 3] - t.x, t.trail[((t.ti + cap - 1) % cap) * 3 + 2] - t.z) > (air ? 18 : 5))) { if (!t.trail.length) t.trail = new Float32Array(cap * 3); t.trail.set([t.x, t.y + (air ? 2 * sc : 0.8), t.z], t.ti * 3); t.ti = (t.ti + 1) % cap; t.tn = Math.min(cap, t.tn + 1); } } const L = t.tn; if (L > 1 && (!t.e.props.onGround || !air)) { const down = (y: number) => (t.low ? Math.min(y, Math.max(y - t.low, Y)) : y); let lx = t.x, ly = Y + (air ? 2 * sc : 0.8), lz = t.z; for (let i = 1; i <= L && tn < 39990; i++) { const j = ((t.ti - i + cap) % cap) * 3, a = (1 - i / (L + 1)) ** 1.5 * (t.e.id === this.selected ? 0.95 : 0.42 + (air ? 0.33 * day : 0)) * t.fade, cr = air ? 0.95 - 0.83 * day : 0.95, cg = air ? 0.95 - 0.7 * day : 0.95, cb = air ? 0.92 - 0.42 * day : 0.92; if (Math.hypot(lx - t.trail[j], lz - t.trail[j + 2]) < 2500) { tp.setXYZ(tn, lx, ly, lz); tp.setXYZ(tn + 1, t.trail[j], down(t.trail[j + 1]), t.trail[j + 2]); tc.setXYZW(tn, cr, cg, cb, a); tc.setXYZW(tn + 1, cr, cg, cb, a * 0.95); tn += 2; } lx = t.trail[j]; ly = down(t.trail[j + 1]); lz = t.trail[j + 2]; } } }
      sph.center.set(t.x, Y, t.z); sph.radius = model.len * sc * 6; if (!fr.intersectsSphere(sph)) continue; this.visible.push(t); const chosen = t.e.id === this.selected, sel = chosen ? 1 : t.e.id === this.hover ? 0.6 : 0, ghost = t.u === 1;
      // a train is long but thin: it can be made out no sooner than a bus
      const railed = !!t.path && t.kind !== 'ferry', real = t.kind === 'vessel' ? Math.max(8, Number(t.e.props.length) || 20) : railed ? Math.min(14, model.len) : model.len, dotN = air ? 0 : dotShows((real * rig.pose.dist) / (mpp * Math.max(1, eye.distanceTo(sph.center))), chosen), dotA = chosen && !air && dotN < 1 && !ghost && this.covered(t, eye, now) ? 1 : dotN;
      if (dotA > 0.01 && this.dotN < 3000) { db.setX(this.dotN, chosen ? 1 : 0); dp.setXYZ(this.dotN, t.x, t.y + 4 * sc, t.z); dc.setXYZW(this.dotN++, t.color.r, t.color.g, t.color.b, dotA * t.fade * (t.kind === 'bus' ? 0.9 : 1) * (ghost ? 0.6 : 1)); }
      // by day a plane has a soft shade about it, or it would be lost over pale ground
      if (air && !t.e.props.onGround && this.dotN < 3000) { const wide = (model.len * sc * rig.pose.dist) / (mpp * Math.max(1, eye.distanceTo(sph.center))), a = 0.78 * (1 - step01(110, 260, wide)); if (a > 0.01) { db.setX(this.dotN, Math.max(2, wide * 1.9 * dpr)); dp.setXYZ(this.dotN, t.x, Y, t.z); dc.setXYZW(this.dotN++, 0.07, 0.1, 0.16, a * t.fade); } }
      if (t.path && this.rail[String(t.e.props.route)] && t.kind !== 'ferry' && t.kind !== 'silverline') this.consist(t, sc, sel, ghost);
      else { const sx = t.kind === 'vessel' ? (Math.max(8, Number(t.e.props.length) || 20) / model.len) * sc : sc; this.E.set(pitch, (-t.hd * Math.PI) / 180, -bank); this.Q.setFromEuler(this.E); /* one drawn larger than it is grows away from its gate */ const [ax, az] = air && sc > 1 && standOf(t.e) ? parked(t.x, t.z, t.hd, model.len, sc - 1 + (2 * NOSE) / model.len) : [t.x, t.z]; this.V.set(ax, Y, az); this.S.setScalar(sx * t.fade); this.M.compose(this.V, this.Q, this.S); this.b(t.model, ghost).add(this.M, t.color, t.seed, sel + (air && !t.e.props.onGround ? 2 : 0)); }
      if ((t.kind === 'vessel' || t.kind === 'ferry') && this.wakeN < 128) { const v = t.kind === 'ferry' ? (t.path ? Math.abs(t.s1 - t.s0) / (t.T / 1000) : Math.hypot(t.x1 - t.x0, t.z1 - t.z0) / (t.T / 1000)) : t.speed; if (v > 1 && k < 1.01) { const L = model.len * sc * (t.kind === 'vessel' ? (Math.max(8, Number(t.e.props.length) || 20) / model.len) : 1); this.E.set(0, (-t.hd * Math.PI) / 180, 0); this.Q.setFromEuler(this.E); this.V.set(t.x, tide + 0.25, t.z); this.S.set(L * 1.5, 1, L * Math.min(6, 1.5 + v * 0.45)); this.M.compose(this.V, this.Q, this.S); this.wake.setMatrixAt(this.wakeN++, this.M); } }
    }
    for (const b of this.batch.values()) b.flush(); for (const a of [dp, dc, db]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.dotN * a.itemSize); a.needsUpdate = this.dotN > 0; } this.dots.geometry.setDrawRange(0, this.dotN); this.dots.visible = this.dotN > 0; for (const a of [tp, tc]) { a.clearUpdateRanges(); a.addUpdateRange(0, tn * a.itemSize); a.needsUpdate = tn > 0; } this.trailMesh.geometry.setDrawRange(0, tn); this.trailMesh.visible = tn > 0; this.wake.count = this.wakeN; this.wake.visible = this.wakeN > 0; this.wake.instanceMatrix.needsUpdate = this.wakeN > 0;
  }
  /** Multi-car trains bend along the track. */
  private consist(t: Track, sc: number, sel: number, ghost: boolean) {
    const p = t.path!, o = this.o, own = CITY.trains?.[String(t.e.props.route)], rawCars = Number(t.e.props.cars) || 1, cars = own ? own.cars : t.kind === 'subway' ? Math.max(rawCars, t.e.props.route === 'Blue' || t.e.props.route === 'Red' || t.e.props.route === 'Orange' ? 6 : 1) : t.kind === 'lightrail' ? Math.min(2, Math.max(1, rawCars)) : 6, shown = sc > 3 ? Math.min(cars, t.kind === 'lightrail' ? 2 : 4) : cars, M = t.kind === 'commuter' || t.kind === 'amtrak' ? 'coach' : t.model, len = own?.carM ?? MODELS[M].len, step = (len + 0.8) * sc;
    for (let i = 0; i < shown; i++) { const s = t.s - t.sgn * step * (i - (sc > 3 ? (shown - 1) / 2 : 0)); p.at(s, o); let { x, y, z } = o; const over = s < 0 ? s : s > p.len ? s - p.len : 0; x += o.tx * over; z += o.tz * over; const sl = t.sgn; this.E.set(0, Math.atan2(-o.tx * sl, -o.tz * sl) + 0, 0); this.Q.setFromEuler(this.E); this.V.set(x, y, z); this.S.set(1, 1, len / MODELS[M].len).multiplyScalar(sc * t.fade); this.M.compose(this.V, this.Q, this.S); this.b(i === 0 && M === 'coach' ? 'loco' : M, ghost || o.u === 1).add(this.M, t.color, t.seed, sel); }
  }
  /** nearest visible thing to a screen point */
  pick(px: number, py: number, cam: THREE.Camera, w: number, h: number, r = 18): Track | null { let best: Track | null = null, bd = r * r; const v = this.V, mpp = this.en.mpp; for (const t of this.visible) { v.set(t.x, t.y - t.low + 1.5 * this.scaleOf(t, mpp), t.z).project(cam); const dx = ((v.x + 1) / 2) * w - px, dy = ((1 - v.y) / 2) * h - py, d = dx * dx + dy * dy; if (d < bd && v.z < 1) { bd = d; best = t; } } return best; }
}
