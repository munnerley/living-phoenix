import * as THREE from 'three';
import { toX, toZ } from '../../../shared/geo.ts';
import { U } from '../engine/env.ts';
import type { Engine } from '../engine/engine.ts';
import { addLayer } from './layers.ts';

/** The wind as streaks that drift over the map the way it blows: longer where it is stronger. They run many times faster than the air does, or nothing would seem to move from this high up. */
export interface WindField { box: [number, number, number, number]; nx: number; ny: number; east: number[]; north: number[] }
/** The wind at a place between the field's points, metres a second to the east and to the south (as x and z run). */
export function windAt(f: WindField, lat: number, lon: number): [number, number] {
  const u = Math.min(1, Math.max(0, (lon - f.box[0]) / (f.box[2] - f.box[0]))) * (f.nx - 1), v = Math.min(1, Math.max(0, (f.box[3] - lat) / (f.box[3] - f.box[1]))) * (f.ny - 1), i = Math.min(f.nx - 2, Math.floor(u)), j = Math.min(f.ny - 2, Math.floor(v)), a = u - i, b = v - j, at = (g: number[]) => (g[j * f.nx + i] * (1 - a) + g[j * f.nx + i + 1] * a) * (1 - b) + (g[(j + 1) * f.nx + i] * (1 - a) + g[(j + 1) * f.nx + i + 1] * a) * b;
  return [at(f.east), -at(f.north)];
}
const COUNT = 900;
export class Wind {
  private mesh: THREE.Mesh; private u = { uF: { value: new THREE.Vector2() }, uR: { value: 1 }, uMpp: { value: 1 }, uY: { value: 0 }, uA: { value: 0 }, uField: { value: null as THREE.DataTexture | null }, uFieldBox: { value: new THREE.Vector4(0, 0, 1, 1) }, uRun: { value: 0 } }; private ref: WindField | null = null; private still = matchMedia('(prefers-reduced-motion: reduce)');
  constructor(private en: Engine) {
    const g = new THREE.InstancedBufferGeometry(), q = new THREE.PlaneGeometry(1, 1); g.index = q.index; g.setAttribute('position', q.getAttribute('position')); const s = new Float32Array(COUNT * 4); for (let i = 0; i < s.length; i++) s[i] = Math.random(); g.setAttribute('seed', new THREE.InstancedBufferAttribute(s, 4)); g.instanceCount = COUNT;
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({ transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, uniforms: { ...U, ...this.u },
      vertexShader: `attribute vec4 seed; uniform vec2 uF; uniform float uR,uMpp,uY,uRun; uniform sampler2D uField; uniform vec4 uFieldBox; varying float vA,vT; void main(){ vec2 w=(fract(seed.xy-uF/(2.*uR))-.5)*2.*uR+uF; vec2 v=texture(uField,(w-uFieldBox.xy)/uFieldBox.zw).rg; float sp=length(v); vec2 d=sp>.01?v/sp:vec2(1.,0.); float t=fract(seed.z+uRun*(.8+.4*seed.w)); float go=min(sp,22.)*15.*uMpp, len=(8.+min(sp,22.)*5.)*uMpp; vec2 p=w+d*(go*(t-.5)-len*(.5-position.x)); p+=vec2(-d.y,d.x)*position.y*2.5*uMpp; vT=position.x+.5; vA=sin(3.1416*t)*smoothstep(.3,2.5,sp)*(1.-smoothstep(.72,1.,length(w-uF)/uR)); gl_Position=projectionMatrix*viewMatrix*vec4(p.x,uY,p.y,1.); }`,
      fragmentShader: 'precision highp float; uniform float uA,uLamps; varying float vA,vT; void main(){ gl_FragColor=vec4(mix(vec3(2.2),vec3(.62,.70,.84),uLamps),vA*vT*vT*uA); }' }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 49; this.mesh.visible = false; en.scene.add(this.mesh);
  }
  set(f: WindField | undefined) {
    if (!f) { this.ref = null; return; } if (f === this.ref || f.east?.length !== f.nx * f.ny) return; this.ref = f; const d = new Uint16Array(f.nx * f.ny * 4); for (let k = 0; k < f.nx * f.ny; k++) { d[k * 4] = THREE.DataUtils.toHalfFloat(f.east[k]); d[k * 4 + 1] = THREE.DataUtils.toHalfFloat(-f.north[k]); }
    this.u.uField.value?.dispose(); const t = (this.u.uField.value = new THREE.DataTexture(d, f.nx, f.ny, THREE.RGBAFormat, THREE.HalfFloatType)); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
    // the field's points lie on the edges of its box, a texture's in the middle of its cells
    const x0 = toX(f.box[0]), x1 = toX(f.box[2]), z0 = toZ(f.box[3]), z1 = toZ(f.box[1]), cx = (x1 - x0) / (f.nx - 1), cz = (z1 - z0) / (f.ny - 1); this.u.uFieldBox.value.set(x0 - cx / 2, z0 - cz / 2, cx * f.nx, cz * f.ny);
    addLayer({ id: 'wind', name: 'Wind', group: 'Harbor & sky', on: true, icon: 'wave', color: '#8fb3c9', far: 99, note: 'a weather model’s' }, 'cameras');
  }
  update(dt: number, on: boolean, ground: number) {
    const m = this.en.mpp, show = on && this.ref ? Math.min(1, Math.max(0, (m - 5) / 9)) : 0; this.mesh.visible = show > 0.01; if (!this.mesh.visible) return;
    const f = this.en.rig.focus; this.u.uF.value.set(f.x, f.z); this.u.uR.value = m * 900; this.u.uMpp.value = m; this.u.uY.value = ground + 350; this.u.uA.value = show * 0.9; if (!this.still.matches) this.u.uRun.value += dt * 0.17;
  }
}
