import * as THREE from 'three';
import { CITY } from '../../../shared/city.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import type { CityEvent } from '../../../shared/model.ts';
import type { Engine } from '../engine/engine.ts';
import { COMMON_FRAG, U } from '../engine/env.ts';
import { cut, type Box } from './drape.ts';
import { addLayer, layer } from './layers.ts';

/** Rain seen from afar, lightning where a satellite saw it, and the outlines of the Weather Service's storm warnings. */
export type Flash = [lat: number, lon: number, t: number];
/** Flashes reach the page a minute or so late, in batches. They are shown this much after they happened, so that they come one by one as they did. */
export const LAG = 100e3, KEEP = 15 * 60e3;
/** The flashes that happened between two moments, at most one in `gap`: a storm can have ten a second, which is hard on the eyes. */
export function due(all: Flash[], from: number, to: number, gap = 700): Flash[] { const out: Flash[] = []; for (const f of [...all].sort((a, b) => a[2] - b[2])) if (f[2] > from && f[2] <= to && f[2] - (out.at(-1)?.[2] ?? -Infinity) >= gap) out.push(f); return out; }

/** Lines a set number of points wide on the screen, whatever the distance: each pair of points in `p` becomes a strip. */
function strips(p: number[]): THREE.BufferGeometry {
  const n = p.length / 6, a = new Float32Array(n * 12), b = new Float32Array(n * 12), s = new Float32Array(n * 8), ix = new Uint32Array(n * 6);
  for (let i = 0; i < n; i++) { const A = p.slice(i * 6, i * 6 + 3), B = p.slice(i * 6 + 3, i * 6 + 6); a.set([...A, ...A, ...B, ...B], i * 12); b.set([...B, ...B, ...A, ...A], i * 12); s.set([-1, 1, 1, 1, 1, -1, -1, -1], i * 8); const k = i * 4; ix.set([k, k + 1, k + 2, k + 1, k + 3, k + 2], i * 6); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(a, 3)); g.setAttribute('other', new THREE.BufferAttribute(b, 3)); g.setAttribute('side', new THREE.BufferAttribute(s, 2)); g.setIndex(new THREE.BufferAttribute(ix, 1)); return g;
}
const stripMat = (color: THREE.ColorRepresentation, px: number, glow: boolean) => new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: glow, side: THREE.DoubleSide, blending: glow ? THREE.AdditiveBlending : THREE.NormalBlending, uniforms: { uRes: U.uRes, uW: { value: px }, uCol: { value: new THREE.Color(color) }, uA: { value: 0 } },
  vertexShader: 'attribute vec3 other; attribute vec2 side; uniform vec2 uRes; uniform float uW; varying float vS; void main(){ vec4 a=projectionMatrix*viewMatrix*vec4(position,1.), b=projectionMatrix*viewMatrix*vec4(other,1.); vec2 d=(b.xy/max(b.w,1.)-a.xy/max(a.w,1.))*uRes; d=length(d)>1e-4?normalize(d):vec2(1.,0.); vec2 n=vec2(-d.y,d.x)*side.x; vS=side.x*side.y; gl_Position=a; gl_Position.xy+=n*uW/uRes*a.w; }',
  fragmentShader: `precision highp float; uniform vec3 uCol; uniform float uA; varying float vS; void main(){ float e=abs(vS), k=1.-smoothstep(.5,.62,e); gl_FragColor=vec4(${glow ? 'uCol*2.2' : 'mix(vec3(.05,.05,.07),uCol*1.35,k)'},uA*${glow ? '1.' : 'mix(.55,1.,k)*(1.-smoothstep(.85,1.,e))'}); }` });

const WET = 1500, BOLTS = 5, TALL = 2700;
interface Bolt { mesh: THREE.Mesh; glow: THREE.Mesh; at: number }
export class Storm {
  private group = new THREE.Group(); private rain: THREE.Mesh; private spot: THREE.InstancedBufferAttribute; private bolts: Bolt[] = []; private next = 0; private marks: THREE.Points; private all: Flash[] = []; private shown = 0; private outlines = new THREE.Group(); private outlined = ''; private looked = -1e9;
  private still = matchMedia('(prefers-reduced-motion: reduce)');
  constructor(private en: Engine, private ground: (x: number, z: number) => number) {
    // a curtain under each shower, always turned to the eye; the wind pushes its foot along
    const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0); g.index = q.index; g.setAttribute('position', q.getAttribute('position')); this.spot = new THREE.InstancedBufferAttribute(new Float32Array(WET * 4), 4); g.setAttribute('spot', this.spot); g.instanceCount = 0;
    this.rain = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: U, vertexShader: `attribute vec4 spot; uniform vec2 uWind; varying vec2 vU; varying float vA,vFar; varying vec2 vSeed; void main(){ vec2 d=cameraPosition.xz-spot.xz; vFar=length(d); d/=max(vFar,1.); vec3 p=vec3(spot.x,spot.y+position.y*${TALL}.,spot.z); p.xz+=vec2(d.y,-d.x)*position.x*3400.; p.xz+=uWind*(1.-position.y)*420.; vU=vec2(position.x*2.,position.y); vA=spot.w; vSeed=spot.xz*.00137; gl_Position=projectionMatrix*viewMatrix*vec4(p,1.); }`,
      fragmentShader: COMMON_FRAG + 'varying vec2 vU,vSeed; varying float vA,vFar; void main(){ float n=noise(vec2(vU.x*.31+vSeed.x,vU.y*.05+vSeed.y+uTime*.035)), m=noise(vec2(vU.x*1.3+vSeed.y,vU.y*.10+uTime*.07+vSeed.x)); float a=vA*(1.-smoothstep(.25,1.,abs(vU.x)))*smoothstep(0.,.10,vU.y)*(1.-smoothstep(.62,1.,vU.y))*mix(.35,1.,smoothstep(.3,.7,n*.6+m*.4))*smoothstep(1800.,7000.,vFar); if(a<.004) discard; vec3 c=uSkyCol*.40+uSunCol*.03*max(uSunDir.y,0.)+vec3(.012,.018,.03)+uFlash*vec3(.5,.55,.7); gl_FragColor=vec4(c,a*.8); }' }));
    this.rain.frustumCulled = false; this.rain.renderOrder = 58; this.rain.visible = false; this.group.add(this.rain);
    for (let i = 0; i < BOLTS; i++) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), stripMat('#e8ecff', 2.4, true)), glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uA: { value: 0 } }, vertexShader: 'varying vec2 vU; void main(){ vU=uv*2.-1.; vec4 c=viewMatrix*modelMatrix*vec4(0.,0.,0.,1.); c.xy+=position.xy*15000.; gl_Position=projectionMatrix*c; }', fragmentShader: 'precision highp float; uniform float uA; varying vec2 vU; void main(){ float r=length(vU); float a=pow(max(0.,1.-r),2.4); gl_FragColor=vec4(vec3(.72,.76,1.),a*uA); }' }));
      for (const m of [mesh, glow]) { m.frustumCulled = false; m.renderOrder = 66; m.visible = false; this.group.add(m); } this.bolts.push({ mesh, glow, at: -1e9 });
    }
    // where the last quarter of an hour's flashes were, fading
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(600 * 3), 3)); pg.setAttribute('age', new THREE.BufferAttribute(new Float32Array(600), 1)); pg.setDrawRange(0, 0);
    this.marks = new THREE.Points(pg, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: false, uniforms: { uK: { value: 1 }, uDpr: { value: Math.min(2, devicePixelRatio || 1) } }, vertexShader: 'attribute float age; uniform float uDpr; varying float vA; void main(){ vA=age; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); gl_PointSize=(16.-7.*age)*uDpr; }', fragmentShader: 'precision highp float; uniform float uK; varying float vA; void main(){ float r=length(gl_PointCoord-.5)*2.; float a=(1.-smoothstep(.75,1.,r))*(.35+.65*smoothstep(.35,.6,r))+(1.-smoothstep(.0,.34,r)); gl_FragColor=vec4(mix(vec3(1.,.93,.55),vec3(.93,.5,.2),vA),min(a,1.)*(1.-vA)*.95*uK); }' }));
    this.marks.frustumCulled = false; this.marks.renderOrder = 63; this.group.add(this.marks, this.outlines); en.scene.add(this.group);
  }

  showers(list: { x: number; z: number; dbz: number }[]) {
    const a = this.spot.array as Float32Array; list.slice(0, WET).forEach((c, i) => a.set([c.x, this.ground(c.x, c.z), c.z, Math.min(1, 0.22 + (c.dbz - 18) / 32)], i * 4)); this.spot.needsUpdate = true; (this.rain.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.min(WET, list.length); this.rain.visible = list.length > 0;
  }
  flashes(list: Flash[] | undefined) { if (!list) return; this.all = list; addLayer({ id: 'lightning', name: 'Lightning', group: 'Harbor & sky', on: true, icon: 'bolt', color: '#d9b53a', far: 99, note: 'seen from space, to within 10 km' }, 'cameras'); }

  /** A flash as it is drawn: the cloud lights up, and a forked bolt hangs from it. The satellite cannot tell whether one struck, so none is drawn to the ground. */
  private strike(f: Flash, now: number) {
    const x = toX(f[1]), z = toZ(f[0]), y = this.ground(x, z), b = this.bolts[this.next++ % BOLTS], p: number[] = [], rnd = (k: number) => (Math.random() - 0.5) * 2 * k;
    const run = (sx: number, sy: number, sz: number, down: number, steps: number, wide: number, fork: number) => { for (let i = 0; i < steps; i++) { const nx = sx + rnd(wide), ny = sy - down / steps, nz = sz + rnd(wide); p.push(sx, sy, sz, nx, ny, nz); if (fork && Math.random() < 0.24) run(nx, ny, nz, down * 0.3, 7, wide * 1.15, 0); sx = nx; sy = ny; sz = nz; } };
    run(x + rnd(700), y + 3600, z + rnd(700), 3100, 18, 210, 1); b.mesh.geometry.dispose(); b.mesh.geometry = strips(p); b.glow.position.set(x, y + 3400, z); b.at = now;
    if (!this.still.matches) this.en.flash = Math.max(this.en.flash, Math.min(1, Math.max(0, 1.15 - Math.hypot(x - this.en.rig.focus.x, z - this.en.rig.focus.z) / 45000)));
  }

  /** `time` is the moment shown; the feed runs behind it only when it is live. `above` is 1 seen from above and 0 from aside, where flat signs on the ground are only bands on the horizon. */
  update(time: number, live: boolean, on: { lightning: boolean; rain: boolean; warnings: boolean }, above = 1) {
    const now = performance.now(), to = live ? time - LAG : time; if (!this.shown || to < this.shown || to - this.shown > 60e3) this.shown = to; this.rain.visible = on.rain && (this.rain.geometry as THREE.InstancedBufferGeometry).instanceCount > 0;
    if (on.lightning && this.all.length) for (const f of due(this.all, this.shown, to)) this.strike(f, now); this.shown = to;
    for (const b of this.bolts) { const s = (now - b.at) / 1000, k = s < 0 || s > 0.75 || !on.lightning ? 0 : this.still.matches ? 0.7 : Math.exp(-s * 4.5) * (s > 0.07 && s < 0.13 ? 0.35 : 1); b.mesh.visible = b.glow.visible = k > 0.02; (b.mesh.material as THREE.ShaderMaterial).uniforms.uA.value = k; (b.glow.material as THREE.ShaderMaterial).uniforms.uA.value = k * 0.6; }
    const pos = this.marks.geometry.getAttribute('position') as THREE.BufferAttribute, age = this.marks.geometry.getAttribute('age') as THREE.BufferAttribute; let n = 0;
    if (on.lightning) for (const f of this.all) { const a = (to - f[2]) / KEEP; if (a < 0 || a >= 1 || n >= 600) continue; const x = toX(f[1]), z = toZ(f[0]); pos.setXYZ(n, x, this.ground(x, z) + 30, z); age.setX(n++, a); } this.marks.geometry.setDrawRange(0, n); this.marks.visible = n > 0; if (n) { pos.needsUpdate = true; age.needsUpdate = true; } this.outlines.visible = on.warnings; (this.marks.material as THREE.ShaderMaterial).uniforms.uK.value = above; for (const m of this.outlines.children as THREE.Mesh[]) (m.material as THREE.ShaderMaterial).uniforms.uA.value = 0.3 + 0.62 * above;
  }

  /** The areas that warnings are out for: storms in yellow, tornadoes in red, floods in green, dust in brown, as the Weather Service has them. */
  warnings(events: Iterable<CityEvent>, time: number) {
    if (performance.now() - this.looked < 1000) return; this.looked = performance.now();
    const list = [...events].filter((e) => e.kind === 'weather-alert' && Array.isArray((e.props as any).polygon) && (!e.end || e.end > time)), key = list.map((e) => e.id).sort().join(); if (key === this.outlined) return; this.outlined = key;
    for (const m of this.outlines.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } this.outlines.clear(); const b = CITY.bounds, within: Box = [b.west - 0.3, b.south - 0.3, b.east + 0.3, b.north + 0.3];
    for (const e of list) { const p = cut(((e.props as any).polygon as [number, number][]).map(([la, lo]) => [lo, la]), within, this.ground, 500, 25); if (!p.length) continue; const m = new THREE.Mesh(strips(p), stripMat(warningColor(String((e.props as any).event ?? e.title)), 7, false)); (m.material as THREE.ShaderMaterial).uniforms.uA.value = 0.92; m.frustumCulled = false; m.renderOrder = 62; this.outlines.add(m); }
  }
}
export const warningColor = (event: string) => (/tornado/i.test(event) ? '#e0332b' : /thunderstorm/i.test(event) ? '#f0b429' : /flood/i.test(event) ? '#3fae5a' : /dust|sand/i.test(event) ? '#b98a4b' : '#8f86c9');
/** Whether a switch is on. Lightning and wind come into the list only when their feeds do. */
export const layerOn = (id: string) => layer(id)?.on ?? false;
