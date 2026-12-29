import * as THREE from 'three';
import { Spell, tilesOver } from '../../../shared/flow.ts';
import { toLat, toLon } from '../../../shared/geo.ts';
import type { Engine } from '../engine/engine.ts';
import { COMMON_FRAG, COMMON_VERT, U } from '../engine/env.ts';
import type { Clock } from '../ui/clock.ts';
import { fTime, h } from '../ui/dom.ts';
import type { Ask, Told } from './flow.worker.ts';
import { addLayer, layer } from './layers.ts';
import { lay } from './ribbon.ts';

/**
 * Live traffic: how fast the traffic moves, as colors along our own roads, bridges and ramps.
 *
 * The speeds are TomTom's (Traffic Flow, vector tiles). Each visitor's browser asks TomTom itself, for the few tiles in view
 * and every two minutes, for five minutes; then it stops until the visitor presses Refresh, so that a page left open does not
 * use up the free tiles. Nothing is kept beyond the view and nothing passes through our server, which
 * only hands out the key (TOMTOM_BROWSER_KEY) and says whose service it is. Without a key, or without the lines of the roads
 * (city/w, from tools/bake/roadlines.py), there is no such layer. Speeds are of now, so none are shown while the past is.
 */
interface Settings { key: string; base: string; /** the speeds are invented, by tools/sample-traffic.ts */ sample?: boolean }
interface Square { mesh?: THREE.Mesh; used: number; failed?: number }

/** how often the speeds are asked for again; how long the view must rest before new ones are; the most tiles at a time; how long to wait after a refusal; for how long speeds are asked for before a visitor has to ask again */
const SPELL = 300e3, EVERY = 120e3, REST = 600, MOST = 12, SULK = 600e3;
/** metres per pixel from which the simplified roads of the whole city do, and up to which neighbourhood streets are shown */
const FAR = 6, STREETS = 1.2;
/** what TomTom asks an app to say of its data, for About */
export const TRAFFIC_NOTICE: (string | [string, string])[][] = [
  ['Live traffic: © TomTom. All rights reserved. This material is proprietary and the subject of copyright protection, database right protection, and other intellectual property rights owned by TomTom or its suppliers. The use of this material is subject to the terms of a license agreement. Any unauthorized copying or disclosure of this material will lead to criminal and civil liabilities.'],
  ['© OpenStreetMap contributors. This data is licensed under the terms of the ', ['Open Database License (ODbL)', 'https://opendatacommons.org/licenses/odbl/1-0/'], '. ', ['More information', 'https://www.openstreetmap.org/copyright/en'], '.'],
];
const WANTED = 'tags(road_category,relative_speed,road_closure,part_of_two_way_road)';

const VERT = COMMON_VERT + /* glsl */ `
uniform float uPx,uNear,uRise; attribute vec4 pos4; attribute vec3 off; attribute vec4 flow; attribute float kind; varying vec3 vW; varying float vA,vPx,vOne; varying vec4 vF;
void main(){
  vec4 w=modelMatrix*vec4(pos4.xyz,1.); vec3 o=off/256.; float k=mod(kind,8.), hw=max(.5,length(o.xz)), d=distance(cameraPosition,w.xyz), px=uPx*d;
  float grow=max(1.,(k<1.5?1.9:k<3.5?1.35:1.)*px/hw); w.xyz+=o*grow; vW=w.xyz; vA=pos4.w; vPx=hw*grow/px; vOne=step(7.5,mod(kind,16.)); vF=flow;
  gl_Position=projectionMatrix*viewMatrix*w;
  // where the ground is drawn plain it may stand above the road: the ribbon is tested as if it lay higher, and stays in its place on the screen
  vec3 to=normalize(cameraPosition-w.xyz); float rise=mix(.3,uRise*(kind>31.5?.4:1.),smoothstep(uNear-400.,uNear-150.,d)); vec4 q=projectionMatrix*viewMatrix*vec4(w.xyz+to*rise/max(.3,to.y),1.); gl_Position.z=q.z/q.w*gl_Position.w;
}`;
const FRAG = COMMON_FRAG + /* glsl */ `
varying vec3 vW; varying float vA,vPx,vOne; varying vec4 vF;
// steps, with short ways between them: half way from amber to green is mud
vec3 ramp(float r){ vec3 c=mix(vec3(.40,.02,.05),vec3(.76,.10,.05),smoothstep(.13,.17,r)); c=mix(c,vec3(.95,.55,.05),smoothstep(.38,.44,r)); return mix(c,vec3(.07,.47,.19),smoothstep(.72,.75,r)); }
void main(){
  REFLCLIP
  float a=abs(vA), aa=1./max(vPx,.6), thin=1.-smoothstep(3.,7.,vPx);
  // traffic keeps to the right: the right half of a two-way road is the traffic along the line, the left half that against it. Too thin for two, it shows the slower
  vec2 one=vF.xy, two=vF.zw, f=one; if(vOne<.5){ f=vA>0.?one:two; vec2 slow=two.y<.1?one:one.y<.1?two:(one.y>.9||two.y>.9?(one.y>two.y?one:two):one.x<two.x?one:two); f=mix(f,slow,thin); }
  float known=smoothstep(.12,.4,f.y); float edge=mix(1.-smoothstep(.80-aa,.80+aa,a),1.-smoothstep(1.-aa,1.,a)*.6,thin); float mid=vOne>.5?1.:mix(smoothstep(.05,.05+aa*1.5,a),1.,thin);
  // see-through, so that the road and its lane marks show beneath; less so where the line is too thin to see anything through
  float shut=smoothstep(.62,.88,f.y), al=known*edge*mid*mix(mix(.34,.6,shut),.72,thin)*(1.-.8*uXray); if(al<.02) discard;
  vec3 c=ramp(f.x*255./200.); vec3 bars=mix(vec3(.14,.02,.03),vec3(.80,.78,.75),step(.62,fract((vW.x+vW.z)/9.))*smoothstep(2.,5.,vPx)); c=mix(c,bars,shut);
  // by day the dark road beneath would turn slow into brown and stopped into black: the thinner the color, the brighter
  c*=mix(mix(mix(2.1,1.3,shut),1.15,thin),.62,uNight); gl_FragColor=vec4(fog(c,vW,cameraPosition),al);
}`;

export class LiveTraffic {
  group = new THREE.Group(); ready = false; /** told when the traffic comes into view, or goes */ onShow: (on: boolean) => void = () => {}; /** told when a visitor shows or hides it from its key */ onSwitch: (on: boolean) => void = () => {}; /** when the speeds in view arrived, and what is wrong if they did not */ at = 0; trouble = ''; stats = { asked: 0, lines: 0, known: 0, pieces: 0 };
  private set!: Settings; private v = ''; private has = new Set<string>(); private size = 4000; private worker!: Worker; private squares = new Map<string, Square>(); private tick = 0; private view = ''; private since = 0; private asked = ''; private got = new Map<string, number>(); private busy = false; private quiet = 0; private box!: HTMLElement; private button!: HTMLElement; private hide!: HTMLElement; private shut!: HTMLElement; private words = ''; private spell = new Spell(SPELL); private shown = false; private fresh = false;
  private u = { uNear: { value: 1e9 }, uRise: { value: 6 } }; private near: THREE.ShaderMaterial; private far: THREE.ShaderMaterial;
  constructor(private en: Engine, private clock: Pick<Clock, 'isLive'>) {
    // drawn after the roads and the decks and before what stands on them, so it is blended by hand: what three.js calls transparent comes last of all
    const mat = (uRise: number) => new THREE.ShaderMaterial({ uniforms: { ...U, ...this.u, uRise: { value: uRise } }, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1.5, polygonOffsetUnits: -2200 });
    this.near = mat(6); this.far = mat(25); this.group.visible = false; en.scene.add(this.group);
  }

  get sample() { return !!this.set?.sample; }

  /** Quiet where there is no key or no lines. */
  async load(root: HTMLElement): Promise<boolean> {
    try {
      const [m, s] = await Promise.all([fetch('/city/w/meta.json', { priority: 'low' }), fetch('/api/live-traffic', { priority: 'low' })]); if (!m.ok || !s.ok) return false;
      const meta = (await m.json()) as { v: string; size: number; tiles: [number, number][]; far: boolean }; this.set = (await s.json()) as Settings; if (!this.set.key || !this.set.base) return false;
      this.v = meta.v; this.size = meta.size; for (const [x, y] of meta.tiles) this.has.add(`${x}_${y}`); if (meta.far) this.has.add('far');
    } catch { return false; }
    addLayer({ id: 'flow', name: this.set.sample ? 'Live traffic' : 'Live traffic (TomTom)', group: 'Streets', on: true, icon: 'car', color: '#2f9a55', far: 99, note: this.set.sample ? 'sample speeds, not real' : 'speeds now' }, 'roads');
    this.worker = new Worker(new URL('./flow.worker.ts', import.meta.url), { type: 'module' }); this.worker.onmessage = (e: MessageEvent<Told>) => this.told(e.data);
    const sw = (c: string, t: string) => h('li', {}, h('i', { style: `background:${c}` }), t);
    this.box = h('div', { id: 'flowkey', hidden: true }, h('ul', {}, sw('#3f9e5b', 'Fast'), sw('#f0a92e', 'Slowing'), sw('#d8452f', 'Slow'), sw('#a3202f', 'Stopped'), sw('repeating-linear-gradient(115deg,#f2eee5 0 2px,#4a0f16 2px 5px)', 'Closed')), (this.shut = h('ul', { class: 'shut', title: 'From the cities’ own closure and street work lists' }, h('li', {}, h('i', { class: 'full' }), 'Closed by the city'), h('li', {}, h('i', { class: 'part' }), 'Partly restricted'))), h('div', {}, h('p', {}), (this.button = h('button', { hidden: true, title: 'Show live speeds for another 5 minutes', 'aria-label': 'Refresh live traffic for another 5 minutes', class: 'again', onclick: () => this.again() }, 'Refresh')), (this.hide = h('button', { onclick: () => this.onSwitch(!layer('flow').on) })))); root.append(this.box); this.key(layer('flow').on);
    this.ready = true; return true;
  }
  /** The key while the traffic is shown; while it is hidden, only the button that brings it back. */
  private key(on: boolean) { this.box.classList.toggle('off', !on); this.hide.textContent = on ? 'Hide' : 'Show live traffic'; this.hide.title = on ? 'Hide live traffic' : 'Show live traffic'; this.hide.setAttribute('aria-label', this.hide.title); }
  private ask(m: Ask, t: Transferable[] = []) { this.worker.postMessage(m, t); }

  update() {
    if (!this.ready) return; const want = layer('flow').on, on = want && this.clock.isLive; this.group.visible = on; this.box.hidden = !this.clock.isLive; this.shut.hidden = !(layer('roads').on || layer('construction').on); if (want === this.box.classList.contains('off')) this.key(want); if (on !== this.shown) { this.shown = on; this.fresh = on; this.onShow(on); } if (!on || document.hidden) return;
    this.u.uNear.value = this.en.city.nearGround || 1e9; const now = performance.now(); if (now - this.tick < 250) return; this.tick = now; if (this.fresh) { this.fresh = false; this.spell.begin(now); } this.plan(now); this.say(now);
  }

  /** Ask for new speeds now, and for five minutes more. */
  again() { this.got.clear(); this.fresh = true; this.tick = 0; }

  /** The ground in view as a box: west, east, north, south, in metres. The sky is not ground: what is far beyond the middle of the view is left out. */
  private seen(): [number, number, number, number] {
    const { cam, focus, pose } = this.en.rig, P = [[focus.x, focus.z]], up = Math.max(1, cam.position.y - focus.y);
    for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const d = new THREE.Vector3(x, y, 0.5).unproject(cam).sub(cam.position).normalize(), t = Math.min(d.y < -0.01 ? up / -d.y : Infinity, pose.dist * 2.4); P.push([cam.position.x + d.x * t, cam.position.z + d.z * t]); }
    const X = P.map((p) => p[0]!), Z = P.map((p) => p[1]!); return [Math.min(...X), Math.max(...X), Math.min(...Z), Math.max(...Z)];
  }

  private plan(now: number) {
    const mpp = this.en.mpp, box = this.seen(), want: string[] = [];
    if (mpp > FAR && this.has.has('far')) want.push('far');
    else {
      const S = this.size, f = this.en.rig.focus; for (let x = Math.floor(box[0] / S); x <= Math.floor(box[1] / S); x++) for (let y = Math.floor(-box[3] / S); y <= Math.floor(-box[2] / S); y++) {
        if (!this.has.has(`${x}_${y}`)) continue; want.push(`${x}_${y}M`); const d = Math.hypot(Math.max(0, Math.abs((x + 0.5) * S - f.x) - S / 2), Math.max(0, Math.abs(-(y + 0.5) * S - f.z) - S / 2)); if (mpp < STREETS && d < 1500) want.push(`${x}_${y}S`);
      }
    }
    for (const s of this.squares.values()) if (s.mesh) s.mesh.visible = false;
    for (const k of want) {
      let s = this.squares.get(k); if (s?.failed && now - s.failed > 30e3) s = undefined;
      if (!s) { this.squares.set(k, (s = { used: now })); const id = k === 'far' ? 'far' : k.slice(0, -1), [x, y] = id.split('_').map(Number), S = this.size; this.ask({ t: 'square', key: k, url: new URL(`/city/w/${id}.bin?v=${this.v}`, location.href).href, part: k.endsWith('S') ? 'S' : 'M', cx: k === 'far' ? 0 : (x! + 0.5) * S, cz: k === 'far' ? 0 : -(y! + 0.5) * S }); }
      s.used = now; if (s.mesh) s.mesh.visible = true;
    }
    for (const [k, s] of this.squares) if (now - s.used > 60e3 && this.squares.size > 40) { if (s.mesh) { this.group.remove(s.mesh); s.mesh.geometry.dispose(); } this.squares.delete(k); this.ask({ t: 'drop', key: k }); }
    // the speeds: once the view has come to rest, and again every so often
    const T = tilesOver(toLon(box[0]), toLat(box[3]), toLon(box[1]), toLat(box[2]), 14, MOST), view = T.z + ':' + T.list.join(' ');
    if (view !== this.view) { this.view = view; this.since = now; }
    if (!this.spell.on(now) || this.busy || now < this.quiet || now - this.since < REST) return; const old = T.list.some(([x, y]) => now - (this.got.get(`${T.z}/${x}/${y}`) ?? -1e9) > EVERY); if (old || view !== this.asked) void this.fetch(T.z, T.list, view, now);
  }

  private async fetch(z: number, list: [number, number][], view: string, now: number) {
    this.busy = true; const key = (x: number, y: number) => `${z}/${x}/${y}`, todo = list.filter(([x, y]) => now - (this.got.get(key(x, y)) ?? -1e9) > EVERY), add: [number, number, ArrayBuffer][] = []; let bad = 0;
    const get = async () => {
      for (let q = todo.shift(); q; q = todo.shift()) {
        if (this.quiet > now) return; this.stats.asked++;
        try {
          const r = await fetch(`${this.set.base}/maps/orbis/traffic/flow/vector/tile/${key(q[0], q[1])}?attributes=${encodeURIComponent(WANTED)}`, { headers: { 'TomTom-Api-Key': this.set.key, 'TomTom-Api-Version': '2', accept: 'application/vnd.mapbox-vector-tile' } });
          if (r.status === 401 || r.status === 403 || r.status === 429) { this.quiet = performance.now() + (r.status === 429 ? 60e3 : SULK); bad++; return; } // refused, or too much asked for: not again for a while
          if (!r.ok) { bad++; continue; } add.push([q[0], q[1], await r.arrayBuffer()]); this.got.set(key(q[0], q[1]), performance.now());
        } catch { bad++; }
      }
    };
    await Promise.all([get(), get(), get(), get()]); this.busy = false;
    if (bad) { this.trouble = 'Live traffic cannot be reached just now'; this.quiet = Math.max(this.quiet, performance.now() + 20e3); } else this.trouble = '';
    if (add.length || !bad) { this.asked = view; if (add.length) this.at = Date.now(); const keep = list.map(([x, y]) => key(x, y)); for (const k of this.got.keys()) if (!keep.includes(k)) this.got.delete(k); this.ask({ t: 'flow', z, add, keep }, add.map((a) => a[2])); }
  }

  private told(m: Told) {
    if (m.t === 'flow') { Object.assign(this.stats, { lines: m.lines, known: m.known, pieces: m.pieces }); for (const [k, d] of m.list) { const g = this.squares.get(k)?.mesh?.geometry.getAttribute('flow') as THREE.BufferAttribute | undefined; if (g && g.array.length === d.length) { g.set(d); g.needsUpdate = true; } } return; }
    const s = this.squares.get(m.key); if (!s) return; if (!m.r) { s.failed = performance.now(); return; }
    if (m.key !== 'far') lay(m.r, m.cx, m.cz, m.unit, (x, z) => this.en.city.height(x, z));
    const g = new THREE.BufferGeometry(); g.setAttribute('pos4', new THREE.BufferAttribute(m.r.pos, 4)); g.setAttribute('off', new THREE.BufferAttribute(m.r.off, 3)); g.setAttribute('kind', new THREE.BufferAttribute(m.r.kind, 1)); g.setAttribute('flow', new THREE.BufferAttribute(m.flow!, 4, true).setUsage(THREE.DynamicDrawUsage)); g.setIndex(new THREE.BufferAttribute(m.r.index, 1));
    const o = new THREE.Mesh(g, m.key === 'far' ? this.far : this.near); o.position.set(m.cx, m.base, m.cz); o.scale.set(m.unit, m.key === 'far' ? 1 : m.unit, m.unit); o.frustumCulled = false; o.renderOrder = 6.5; o.matrixAutoUpdate = false; o.updateMatrix(); o.updateMatrixWorld(true); s.mesh = o; this.group.add(o);
  }

  private say(now: number) {
    const rest = !this.spell.on(now); this.button.hidden = !rest;
    const t = rest ? (this.set.sample ? 'Sample speeds, paused' : this.at ? `Paused, speeds from ${fTime(this.at)}` : 'Paused') : this.trouble || (this.set.sample ? 'Sample speeds, not real traffic' : this.at ? `Live traffic, ${fTime(this.at)}` : 'Asking for live traffic'), w = t + (this.set.sample ? '' : ' · © TomTom, © OpenStreetMap');
    if (w !== this.words) { this.words = w; this.box.querySelector('p')!.textContent = w; this.box.classList.toggle('sample', !!this.set.sample); }
  }
}
