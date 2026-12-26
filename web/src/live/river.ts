import * as THREE from 'three';
import { asOf, density, isStale, type Flow } from '../../../shared/river.ts';
import type { Engine } from '../engine/engine.ts';
import { SETTINGS } from '../engine/device.ts';
import { COMMON_FRAG, COMMON_VERT, U } from '../engine/env.ts';
import { waterMaterial } from '../engine/water.ts';
import { layer, layerOfEntity } from './layers.ts';
import type { Live } from './store.ts';

/**
 * Rivers a city follows with gauges: a ribbon of water laid along the bed, and thin streaks drifting downstream on it.
 *
 * /river.json (cities/<id>/static/river.json, from tools/bake/river.py) has the line and width of each reach, and the gauge
 * that measures it, if one does. The streaks are a picture, not a measurement: there are more of them where a gauge
 * reports more water, and they all drift at one pace on the screen, which says nothing about the speed of the current. A
 * reach without a gauge, or whose gauge has gone quiet, gets sparse, dotted grey streaks, the same whatever the others report.
 * It is fetched only in a city that has a feed for the layer.
 */
interface Reach { id: string; name: string; gauge?: string; /** the reach this one is a side channel of: it leaves it and joins it again. How the flow divides is not measured, so it has no gauge */ branch?: string; color: string; /** where the map's own water begins, and its level: none is laid from there on */ pool?: [number, number, number]; line: number[] }
interface Built { reach: Reach; water: THREE.Mesh; bits: THREE.Mesh; geo: THREE.InstancedBufferGeometry; u: Record<string, THREE.IUniform>; len: number; phase: number; shown: number; /** the height of the surface at each point of the line, before it is lifted */ level: number[]; /** the height it is drawn at, five to each point of the line, from bank to bank */ across: number[]; /** how many points of the line have water laid on them: from there on it is the map's own */ end: number }

/** How far a point is from the edge of a reach's water (less than 0 in it), and the level of the water beside it. */
export function beside(line: number[], level: number[], x: number, z: number): { d: number; y: number } {
  let d = Infinity, y = 0;
  for (let i = 0; i + 1 < level.length; i++) {
    const ax = line[i * 3], az = -line[i * 3 + 1], bx = line[i * 3 + 3] - ax, bz = -line[i * 3 + 4] - az, t = Math.min(1, Math.max(0, ((x - ax) * bx + (z - az) * bz) / (bx * bx + bz * bz || 1))), far = Math.hypot(x - ax - bx * t, z - az - bz * t) - (line[i * 3 + 2] * (1 - t) + line[i * 3 + 5] * t) / 2;
    if (far < d) { d = far; y = level[i] * (1 - t) + level[i + 1] * t; }
  }
  return { d, y };
}

/** Distant ground is flat between points this far apart (far_tile in tools/bake/bake.py), so it cuts across a narrow valley and would hide the river in it. */
const PLAIN = 125;
/** The height of that plain ground: a cell of it is two triangles, and as it may be split either way this is the higher. */
export function plain(height: (x: number, z: number) => number, x: number, z: number): number {
  const i = Math.floor(x / PLAIN), j = Math.floor(z / PLAIN), a = x / PLAIN - i, b = z / PLAIN - j, h = (p: number, q: number) => height((i + p) * PLAIN, (j + q) * PLAIN), A = h(0, 0), B = h(1, 0), C = h(0, 1), D = h(1, 1);
  return Math.max(a >= b ? A + (B - A) * a + (D - B) * b : A + (D - C) * a + (C - A) * b, a + b <= 1 ? A + (B - A) * a + (C - A) * b : D + (C - D) * (1 - a) + (B - D) * (1 - b));
}

/** metres a point stands above the ground beneath it, and how far the end of a side channel lies under the main water; how far streaks drift a second and how far apart they are at the densest, both in pixels */
export const LIFT = 0.6; const UNDER = 0.5, DRIFT = 11, GAP = 10;
const ACROSS = [-1, -0.5, 0, 0.5, 1], MOST = SETTINGS.high.drops / 2;

/** Where the ground is drawn plain, a point of the river is tested as if it lay on top of it. Only its depth changes: it stays in its place on the screen. */
const OVER = `uniform float uNear; float over(vec4 clip,vec3 w,float rise){ vec3 to=cameraPosition-w; float d=length(to); to/=d; vec4 q=projectionMatrix*viewMatrix*vec4(w+to*rise*smoothstep(uNear-400.,uNear-150.,d)/max(.3,to.y),1.); return q.z/q.w*clip.w; }
`;
const WATER_VERT = COMMON_VERT + OVER + `uniform float uPx; attribute vec4 pos4; attribute vec3 off; attribute float rise; varying vec3 vW; varying vec2 vL;
void main(){ vL=vec2(0.); vec4 w=modelMatrix*vec4(pos4.xyz,1.); float px=uPx*distance(cameraPosition,w.xyz); w.xyz+=off*max(1.,1.8*px/pos4.w); vW=w.xyz; gl_Position=projectionMatrix*viewMatrix*w; gl_Position.z=over(gl_Position,w.xyz,rise); }`;   // never thinner than a line of about two pixels

const BITS_VERT = COMMON_VERT + OVER + `uniform float uPx,uN,uLen,uPhase,uCount,uMeasured; uniform highp sampler2D uLine; attribute vec4 seed; varying vec2 vQ; varying float vA; varying vec3 vW;
vec4 at(float s){ float f=clamp(s,0.,1.)*(uN-1.); int i=int(f), n=int(uN)-1; return mix(texelFetch(uLine,ivec2(i,0),0),texelFetch(uLine,ivec2(min(i+1,n),0),0),f-float(i)); }
float risen(float s){ return texelFetch(uLine,ivec2(int(clamp(s,0.,1.)*(uN-1.)+.5),1),0).x; }
vec3 way(float s){ float e=.6/uN; vec3 d=at(s+e).xyz-at(s-e).xyz; return normalize(vec3(d.x,0.,d.z)); }
float seen(vec3 a,vec3 v){ float k=dot(a,v); return max(.35,sqrt(max(0.,1.-k*k))); }   // how much of a length along a is left when looked at along v
void main(){
  float s=fract(seed.x+uPhase*seed.z); vec3 to=cameraPosition-at(s).xyz; float dist=length(to);
  float half_=max(6.,20.*uPx*dist/seen(way(s),to/dist))*seed.w;
  // each row of the streak stands at its own place along the river, so it bends as the river does
  s+=position.y*half_/uLen; vec4 c=at(s); vec3 d=way(s), n=vec3(-d.z,0.,d.x); to=cameraPosition-c.xyz; dist=length(to);
  float wide=max(.3,1.5*uPx*dist/seen(n,to/dist));
  vec3 w=c.xyz+n*(seed.y*max(0.,c.w*.5-wide*1.6)+position.x*wide)+vec3(0.,.35,0.);
  vQ=position.xy; vW=w; float k=float(gl_InstanceID)/max(uCount,1.); vA=smoothstep(0.,.008,s)*smoothstep(1.,.992,s)*(1.-smoothstep(.85,1.,k));   // the last few fade, so none pops in or out as the view changes
  gl_Position=projectionMatrix*viewMatrix*vec4(w,1.); gl_Position.z=over(gl_Position,w,risen(s)); gl_Position.z-=.0011*gl_Position.w;
}`;
/** soft at the sides, and fading away upstream behind the head; broken into dots where nothing is measured */
const BITS_FRAG = COMMON_FRAG + `uniform vec3 uColor; uniform float uAlpha,uMeasured; varying vec2 vQ; varying float vA; varying vec3 vW;
void main(){ float side=1.-vQ.x*vQ.x, along=smoothstep(-1.,.45,vQ.y)*(1.-smoothstep(.6,1.,vQ.y)), gaps=smoothstep(-.5,.9,cos(vQ.y*21.99)); float a=side*side*along*mix(gaps*.6,.5,uMeasured)*vA*uAlpha; if(a<.01) discard;
  vec3 c=mix(vec3(.72,.73,.75),mix(uColor,vec3(1.),.52),uMeasured)*(uSunCol*.24+uSkyCol*.42)+uColor*.05*uNight; gl_FragColor=vec4(fog(c,vW,cameraPosition),a*(1.-.8*uXray)); }`;

export class River {
  group = new THREE.Group(); reaches: Built[] = []; private state: 'idle' | 'loading' | 'ready' | 'none' = 'idle'; private wanted = false; private near = { value: 1e9 }; private still = matchMedia('(prefers-reduced-motion: reduce)');
  constructor(private en: Engine, private live: Live, private now: () => number) {
    this.group.visible = false; en.scene.add(this.group);
    live.onStatic.push(() => { if (!this.wanted) this.wanted = [...live.entities.values()].some((e) => layerOfEntity(e)?.id === 'river'); });
  }

  private async load() {
    this.state = 'loading';
    try { const r = await fetch('/river.json', { priority: 'low' }); if (!r.ok) throw new Error(String(r.status)); const d = (await r.json()) as { reaches: Reach[] }; for (const x of d.reaches) this.reaches.push(this.build(x)); this.state = 'ready'; } catch { this.state = 'none'; }
  }

  private build(reach: Reach): Built {
    const L = reach.line, n = L.length / 3, ground = (x: number, z: number) => this.en.city.height(x, z), X = (i: number) => L[i * 3], Z = (i: number) => -L[i * 3 + 1], W = (i: number) => L[i * 3 + 2];
    // The surface: the ground along the bed, evened out over about 300 m, and never rising on its way down
    const bed = Array.from({ length: n }, (_, i) => ground(X(i), Z(i))), level = bed.map((_, i) => { let s = 0, k = 0; for (let j = Math.max(0, i - 6); j <= Math.min(n - 1, i + 6); j++) { s += bed[j]; k++; } return s / k; }); 
    // a side channel has the main channel's level where it leaves it and where it joins it again
    const from = reach.branch ? this.reaches.find((b) => b.reach.id === reach.branch) : undefined, main = (x: number, z: number) => (from ? beside(from.reach.line, from.level, x, z) : null), meet = level.map((_, i) => main(X(i), Z(i)));
    meet.forEach((m, i) => { if (m) level[i] = THREE.MathUtils.lerp(m.y, level[i], THREE.MathUtils.smoothstep(m.d, 0, 80)); }); for (let i = 1; i < n; i++) level[i] = Math.min(level[i], level[i - 1]);
    const P: number[] = [], O: number[] = [], I: number[] = [], own: number[] = [], up: number[] = [], rise: number[] = [], across: number[] = []; let len = 0, end = n;
    if (reach.pool) { let best = Infinity; for (let i = 0; i < n; i++) { const d = Math.hypot(X(i) - reach.pool[0], -Z(i) - reach.pool[1]); if (d < best) { best = d; end = Math.min(n, i + 3); } } }
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1), dx = X(b) - X(a), dz = Z(b) - Z(a), l = Math.hypot(dx, dz) || 1, nx = -dz / l, nz = dx / l, h = W(i) / 2, streaks = !meet[i] || meet[i]!.d > 0; if (own.length && streaks) len += Math.hypot(X(i) - X(i - 1), Z(i) - Z(i - 1));
      // where the ground stands above the surface, the water is laid over it, or it would vanish into the bank
      const ys = ACROSS.map((t) => { const x = X(i) + nx * h * t, z = Z(i) + nz * h * t, m = main(x, z); return m && m.d < 0 ? m.y + LIFT - UNDER : Math.max(level[i], ground(x, z)) + LIFT; });
      if (reach.pool && i >= end - 1) ys.fill(reach.pool[2]);          // the last row reaches into the pool, down to its surface
      across.push(...ys); const y = ys[2], above = ACROSS.map((t, k) => { const x = X(i) + nx * h * t, z = Z(i) + nz * h * t, m = main(x, z); return Math.max(0, plain(ground, x, z) + (m && m.d < 0 ? LIFT - UNDER : LIFT) - ys[k]); });
      if (streaks) { own.push(X(i), Math.max(...ys.slice(1, 4)), Z(i), W(i)); up.push(Math.max(...above), 0, 0, 0); } box.expandByPoint(v.set(X(i), y, Z(i)));
      if (i >= end) continue;
      ACROSS.forEach((t, k) => { P.push(X(i), y, Z(i), W(i)); O.push(nx * h * t, ys[k] - y, nz * h * t); rise.push(above[k]); });
      if (i + 1 < end) for (let k = 0; k + 1 < ACROSS.length; k++) { const o = i * ACROSS.length + k, q = o + ACROSS.length; I.push(o, o + 1, q, o + 1, q + 1, q); }
    }
    const ball = box.getBoundingSphere(new THREE.Sphere()); ball.radius += 60; const col = new THREE.Color(reach.color);
    const g = new THREE.BufferGeometry(); g.setAttribute('pos4', new THREE.Float32BufferAttribute(P, 4)); g.setAttribute('position', new THREE.Float32BufferAttribute(P.filter((_, i) => i % 4 < 3), 3)); g.setAttribute('off', new THREE.Float32BufferAttribute(O, 3)); g.setAttribute('rise', new THREE.Float32BufferAttribute(rise, 1)); g.setIndex(I); g.boundingSphere = ball;
    const wm = waterMaterial('inland'); wm.vertexShader = WATER_VERT; wm.uniforms.uNear = this.near; wm.polygonOffset = true; wm.polygonOffsetFactor = -2; wm.polygonOffsetUnits = -400;
    const m = Math.max(col.r, col.g, col.b); wm.uniforms.uTint.value.set(col.r / m, col.g / m, col.b / m).lerp(new THREE.Vector3(1, 1, 1), 0.55).multiplyScalar(1.15);
    const water = new THREE.Mesh(g, wm); water.renderOrder = reach.branch ? 3.9 : 4; this.group.add(water);

    const line = new THREE.DataTexture(new Float32Array([...own, ...up]), own.length / 4, 2, THREE.RGBAFormat, THREE.FloatType); line.needsUpdate = true;
    // places along the river by the golden ratio: the first so many of them are always spread evenly, so drawing fewer thins them everywhere
    const most = MOST, S = new Float32Array(most * 4), rnd = (i: number, k: number) => { const s = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return s - Math.floor(s); };
    for (let i = 0; i < most; i++) S.set([(i * 0.61803398875 + rnd(i, 1) * 0.0004) % 1, rnd(i, 2) * 2 - 1, 0.88 + rnd(i, 3) * 0.24, 0.8 + rnd(i, 4) * 0.45], i * 4);
    const geo = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(2, 2, 1, 8); geo.index = q.index; geo.setAttribute('position', q.getAttribute('position')); geo.setAttribute('seed', new THREE.InstancedBufferAttribute(S, 4)); geo.instanceCount = 0; geo.boundingSphere = ball;
    const u: Record<string, THREE.IUniform> = { uLine: { value: line }, uN: { value: own.length / 4 }, uLen: { value: len }, uNear: this.near, uPhase: { value: 0 }, uCount: { value: 0 }, uMeasured: { value: 0 }, uColor: { value: col }, uAlpha: { value: 1 } };
    const bits = new THREE.Mesh(geo, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: { ...U, ...u }, vertexShader: BITS_VERT, fragmentShader: BITS_FRAG })); bits.renderOrder = 41; this.group.add(bits);
    return { reach, water, bits, geo, u, len, phase: 0, shown: 0, level, across, end };
  }

  /** The colour a gauge's water is drawn in. */
  color(gauge: string): string { return this.reaches.find((b) => b.reach.gauge === gauge)?.reach.color ?? layer('river').color; }

  /** How densely to draw streaks on a reach: null when nothing measures it now. */
  measured(r: Reach): number | null { const now = this.now(), f = r.gauge ? asOf(this.live.entities.get(r.gauge)?.props.flow as Flow | undefined, now) : null; return f && !isStale(f.t, now) ? density(f.cfs) : null; }

  update(dt: number) {
    const on = layer('river').on, mpp = this.en.mpp; if (on && this.wanted && this.state === 'idle' && this.en.city.loadedOnce) void this.load();
    const see = on && this.state === 'ready' && mpp < 160; this.group.visible = see; if (!see) return; this.near.value = this.en.city.nearGround || 1e9;
    for (const b of this.reaches) {
      const d = this.measured(b.reach), most = Math.min(MOST, SETTINGS[this.en.tier].drops / 2), want = (b.len / Math.max(GAP * mpp, 3.2)) * (d ?? 0.2);
      b.shown += (Math.min(most, want) - b.shown) * Math.min(1, dt * 3); b.bits.visible = b.shown >= 1 && mpp < 110;
      if (!this.still.matches) b.phase += (dt * DRIFT * Math.max(mpp, 0.12)) / b.len;
      b.geo.instanceCount = Math.ceil(b.shown); b.u.uCount.value = b.shown; b.u.uPhase.value = b.phase; b.u.uMeasured.value = d === null ? 0 : 1; b.u.uAlpha.value = 1 - THREE.MathUtils.smoothstep(mpp, 60, 110);
    }
  }
}
