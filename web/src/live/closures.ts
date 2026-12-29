import * as THREE from 'three';
import { COMMON_VERT, U } from '../engine/env.ts';
import type { Engine } from '../engine/engine.ts';

/** A street that a city has closed, or where it has work under way: [latitude, longitude] points, as a feed gives them. */
export interface Shut { path: [number, number][]; /** no way through, rather than partly restricted */ full: boolean; /** the one being read about */ on?: boolean }
/** Magenta, which neither the speeds of the traffic (green to red) nor buses and trains use. */
export const SHUT = '#d42a86';

/**
 * Two points side by side at each step along the lines, for a band that keeps its width on the screen.
 * `at` is where each point is; `way` the direction of the line there; `inf` which side, how far along in metres, and what it says: 1 closed, 2 being read about.
 */
export function bands(list: Shut[], xz: (lat: number, lon: number) => [number, number], height: (x: number, z: number) => number) {
  const at: number[] = [], way: number[] = [], inf: number[] = [], index: number[] = [];
  for (const s of list) {
    if (!Array.isArray(s.path)) continue; const P = s.path.filter((p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])).map((p) => xz(p[0], p[1])); let along = 0; const kind = (s.full ? 1 : 0) + (s.on ? 2 : 0);
    for (let i = 0; i + 1 < P.length; i++) {
      const [x, z] = P[i]!, dx = P[i + 1]![0] - x, dz = P[i + 1]![1] - z, d = Math.hypot(dx, dz); if (d < 0.5) continue; const n = Math.min(60, Math.ceil(d / 50));
      for (let k = 0; k <= n; k++) {
        const u = x + (dx * k) / n, v = z + (dz * k) / n, y = height(u, v) + 2.5, a = at.length / 3; for (const side of [-1, 1]) { at.push(u, y, v); way.push(dx / d, dz / d); inf.push(side, along + (d * k) / n, kind); }
        if (k < n) index.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
      along += d;
    }
  }
  return { at, way, inf, index };
}

/** Closed streets as a solid magenta band with a white middle, partly restricted ones as magenta dashes, at one width from any height. */
export class Closures {
  mesh: THREE.Mesh; private u = { uK: { value: 1 }, uDash: { value: 16 }, uC: { value: new THREE.Color(SHUT) } };
  /** In another color and `over` everything, the band also serves as the outline of a place. */
  constructor(private en: Engine, color = SHUT, over = false) {
    this.u.uC.value.set(color);
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: !over, side: THREE.DoubleSide, uniforms: { ...U, ...this.u },
      vertexShader: COMMON_VERT + `uniform float uPx,uK; attribute vec2 way; attribute vec3 inf; varying vec3 vI; varying float vW;
void main(){ vec4 w=modelMatrix*vec4(position,1.); float px=uPx*uK*distance(cameraPosition,w.xyz), kind=inf.z, full=mod(kind,2.), half_=(full>.5?3.:2.5)*(kind>1.5?1.5:1.); float hw=max(half_*px,full>.5?1.1:.7); w.xz+=vec2(-way.y,way.x)*inf.x*hw; vI=inf; vW=hw/px; gl_Position=projectionMatrix*viewMatrix*w; gl_Position.z-=.0012*gl_Position.w; }`,
      fragmentShader: `precision highp float; uniform float uDash; uniform vec3 uC; varying vec3 vI; varying float vW;
void main(){ float a=abs(vI.x)*vW, full=step(.5,mod(vI.z,2.)), f=fract(vI.y/uDash), edge=smoothstep(vW,vW-1.,a); vec3 c=uC;
  if(full>.5) c=mix(c,vec3(1.),1.-smoothstep(vW*.24,vW*.24+.7,a)); else { float w=fwidth(vI.y/uDash); edge*=smoothstep(0.,w,f)*(1.-smoothstep(.6-w,.6,f)); }
  if(edge<.02) discard; gl_FragColor=vec4(c,edge*.95); }`,
    })); this.mesh.frustumCulled = false; this.mesh.renderOrder = 43; this.mesh.visible = false;
  }
  set(list: Shut[], xz: (lat: number, lon: number) => [number, number]) {
    const b = bands(list, xz, (x, z) => this.en.city.height(x, z)), g = new THREE.BufferGeometry(); this.mesh.geometry.dispose(); g.setAttribute('position', new THREE.Float32BufferAttribute(b.at, 3)); g.setAttribute('way', new THREE.Float32BufferAttribute(b.way, 2)); g.setAttribute('inf', new THREE.Float32BufferAttribute(b.inf, 3)); g.setIndex(b.index); this.mesh.geometry = g; this.mesh.visible = b.index.length > 0;
  }
  /** Dashes are a length of street that doubles as the view widens, so they stay in place while it moves and about 16 pixels long. */
  update() { this.u.uK.value = U.uRes.value.y / Math.max(1, this.en.canvas.clientHeight); this.u.uDash.value = 16 * 2 ** Math.round(Math.log2(Math.max(0.05, this.en.mpp))); }
}
