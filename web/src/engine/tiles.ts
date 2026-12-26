import * as THREE from 'three';
import { U } from './env.ts';
import { groundMaterial } from './ground.ts';
import { buildingMaterial, depthMaterial, farDepthMaterial } from './buildings.ts';
import { waterMaterial, shore } from './water.ts';
import { decodeHeight, type Sections } from './codec.ts';
import { Landmarks } from './landmarks.ts';
import { KINDS, fineTree, lampMaterial, nearTree, nearTreeDepth, treeDepth, treeGeometry, treeMaterial, treeUniforms, useKinds } from './trees.ts';
import { MODELS, modelOf, nearEdge, treeModel } from './treemodels.ts';

export interface CityMeta {
  lat0: number; lon0: number; tile: number; cell: number; gx0: number; gn0: number; gw: number; gh: number; built: string; v?: string; /** false where no ocean is mapped: the haze then closes the east side as it does the others */ sea?: boolean;
  /** the kinds of tree the bake told apart, in the renderer's order */ kinds?: string[];
  /** buildings that can open and close */ marks?: { n: string; x: number; z: number; open: string; close: string }[];
  tiles: Record<'g' | 'f' | 'b' | 'm' | 'l' | 't', [number, number][]>; hoods: { n: string; x: number; y: number; a: number; r: [number, number][] }[]; styles: string[];
}
type Decoded = { head: any; s: Sections; bytes: number };
interface Tile { key: string; kind: string; tx: number; ty: number; cx: number; cz: number; state: 0 | 1 | 2 | 3; objs: THREE.Object3D[]; used: number; info?: Int16Array; names?: string[]; bytes: number; wantT: number; fails: number; /** its trees sorted by model, for the near view */ trees?: Grove; near?: { model: number; fine: THREE.Mesh; plain: THREE.Mesh; n: number; own: Grove }[]; /** when its fine trees were last chosen */ picked?: string }
/** what a tree model is made of, shared by every tile that grows one */ const SHAPE = ['position', 'off', 'normal', 'part'];
interface Grove { at: number[]; inst: THREE.InstancedInterleavedBuffer; wide?: THREE.InstancedInterleavedBuffer; leaf?: THREE.InstancedInterleavedBuffer }

/** normalized int16 -> metres */
const SC = 32767 / 16;
/** Free the CPU copy once the GPU has it; a lost context reloads the page. */
function once<T extends THREE.BufferAttribute>(a: T): T { a.onUpload(function (this: any) { this.array = null; } as any); return a; }
function geom(p: Int16Array, a: Uint8Array, i: Uint16Array | Uint32Array, r: number): THREE.BufferGeometry {
  // normalized formats only: SSCALED/USCALED have no native D3D/Metal equivalent and get converted on the CPU
  const g = new THREE.BufferGeometry();
  g.setAttribute('pos4', once(new THREE.BufferAttribute(p, 4, true)));
  g.setAttribute('attr', once(new THREE.BufferAttribute(a, 4, true))); g.setIndex(once(new THREE.BufferAttribute(i, 1)));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 40 / SC, 0), r / SC);
  return g;
}

/** Streams and level-of-details the baked city. */
export class City {
  group = new THREE.Group();
  marks = new Landmarks(); heightData!: Float32Array; meta!: CityMeta; version = '';
  private have: Record<string, Set<string>> = {};
  private tiles = new Map<string, Tile>();
  private queue: Tile[] = []; private inflight = 0; private ready: (() => void)[] = [];
  private mats = { base: groundMaterial('base'), overlay: groundMaterial('overlay'), structure: groundMaterial('structure'), far: groundMaterial('far'), farov: groundMaterial('faroverlay'), bld: buildingMaterial(false), bldFar: buildingMaterial(true), water: waterMaterial('inland'), waterFar: waterMaterial('far'), sea: waterMaterial('sea') };
  private treeGeo = [treeGeometry(1), treeGeometry(0)];
  private kinds = false; private models = new Map<string, THREE.BufferGeometry>();
  quality = 1; showTrees = true; frame = 0; /** counts tiles built, so dependants know the city changed */ built = 0; sea!: THREE.Mesh; loadedOnce = false; pending = 0;
  casters: THREE.Object3D[] = []; /** street lamps, for the water to reflect */ lights: THREE.Object3D[] = [];
  /** bytes of decoded tiles kept on the GPU */
  budget = 260e6;

  private workers: Worker[] = []; private jobs = new Map<number, { ok: (d: Decoded) => void; no: (e: unknown) => void }>(); private jid = 0;
  private decode(url: string): Promise<Decoded> {
    if (!this.workers.length) for (let i = 0; i < Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 4) - 1)); i++) { const w = new Worker(new URL('./tile.worker.ts', import.meta.url), { type: 'module' }); w.onmessage = (e) => { const j = this.jobs.get(e.data.id); this.jobs.delete(e.data.id); if (e.data.error) j?.no(e.data.error); else j?.ok(e.data); }; this.workers.push(w); }
    return new Promise((ok, no) => { const id = ++this.jid; this.jobs.set(id, { ok, no }); this.workers[id % this.workers.length].postMessage({ id, url: new URL(url, location.href).href }); });
  }
  async init(onProgress: (s: string) => void) {
    this.meta = await (await fetch('/city/meta.json', { cache: 'no-cache' })).json(); this.version = this.meta.v ?? this.meta.built;
    for (const [k, v] of Object.entries(this.meta.tiles)) this.have[k] = new Set(v.map(([x, y]) => `${x}_${y}`));
    if (this.meta.sea === false) U.uOpenSea.value = 0;
    this.marks.know(this.meta.marks ?? []);
    if (this.meta.kinds?.join() === KINDS.join()) { useKinds(); this.kinds = true; }
    onProgress('terrain');
    const m = this.meta, h = decodeHeight(await (await fetch('/city/height.bin?v=' + this.version)).arrayBuffer(), m.gw, m.gh);
    this.heightData = new Float32Array(h.length); const tex = new Uint16Array(m.gw * m.gh);
    for (let r = 0; r < m.gh; r++) for (let c = 0; c < m.gw; c++) { const v = h[r * m.gw + c] / 16; this.heightData[r * m.gw + c] = v; tex[(m.gh - 1 - r) * m.gw + c] = THREE.DataUtils.toHalfFloat(v); }
    const t = new THREE.DataTexture(tex, m.gw, m.gh, THREE.RedFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
    U.uHeight.value = t; const z0 = -(m.gn0 + (m.gh - 1) * m.cell); U.uHeightBox.value.set(m.gx0 - m.cell / 2, z0 - m.cell / 2, m.gw * m.cell, m.gh * m.cell);
    try {
      const b = await (await fetch('/city/shore.bin?v=' + this.version)).arrayBuffer(), dv = new Float32Array(b, 0, 6), [x, z, w, hh, nw, nh] = dv; this.shoreData = new Uint8Array(b, 24); this.shoreBox = [x, z, w, hh, nw, nh];
      const st = new THREE.DataTexture(new Uint8Array(b, 24), nw, nh, THREE.RedFormat); st.minFilter = st.magFilter = THREE.LinearFilter; st.wrapS = st.wrapT = THREE.ClampToEdgeWrapping; st.needsUpdate = true;
      shore.uShore.value = st; shore.uShoreBox.value.set(x, z, w, hh);
    } catch { /* sea still renders, without depth tint */ }
    const sg = new THREE.PlaneGeometry(260000, 260000, 1, 1); sg.rotateX(-Math.PI / 2); { const a = sg.getAttribute('position'), q = new Float32Array(a.count * 4); for (let i = 0; i < a.count; i++) q.set([a.getX(i), a.getY(i), a.getZ(i), 0], i * 4); sg.setAttribute('pos4', new THREE.BufferAttribute(q, 4)); }
    this.sea = new THREE.Mesh(sg, this.mats.sea); this.sea.frustumCulled = false; this.sea.visible = this.meta.sea !== false; this.sea.renderOrder = 9; /* after the land, so hidden water costs nothing */ this.group.add(this.sea);
  }
  height(x: number, z: number): number {
    const m = this.meta, fx = Math.min(Math.max((x - m.gx0) / m.cell, 0), m.gw - 1.001), fn = Math.min(Math.max((-z - m.gn0) / m.cell, 0), m.gh - 1.001), i = fx | 0, j = fn | 0, a = fx - i, b = fn - j, H = this.heightData, o = j * m.gw + i;
    return (H[o] * (1 - a) + H[o + 1] * a) * (1 - b) + (H[o + m.gw] * (1 - a) + H[o + m.gw + 1] * a) * b;
  }
  /** how near the camera ground is drawn in full, in metres: beyond it a square has the plain ground of far_tile in tools/bake/bake.py */ nearGround = 0;
  waterInView = true; private shoreData: Uint8Array | null = null; private shoreBox = [0, 0, 1, 1, 1, 1]; private ray = new THREE.Raycaster();
  /** Is open sea on screen? Tested at a few points against the shore raster. */
  private seaInView(cam: THREE.PerspectiveCamera) {
    if (this.meta.sea === false) return false; const d = this.shoreData; if (!d) return true; const [x0, z0, w, h, nw, nh] = this.shoreBox, v = new THREE.Vector2(), p = new THREE.Vector3();
    for (let j = 0; j < 4; j++) for (let i = 0; i < 6; i++) { this.ray.setFromCamera(v.set((i + 0.5) / 3 - 1, (j + 0.5) / 2 - 1), cam); const r = this.ray.ray; if (r.direction.y > -0.02) continue; p.copy(r.origin).addScaledVector(r.direction, -r.origin.y / r.direction.y); const u = Math.floor(((p.x - x0) / w) * nw), q = Math.floor(((p.z - z0) / h) * nh); if (u < 0 || q < 0 || u >= nw || q >= nh || d[q * nw + u] > 0) return true; }
    return false;
  }
  /** Scene objects for a loaded tile, hidden until chosen. */
  private build(t: Tile, d: Decoded) {
    const { head, s } = d; t.bytes = d.bytes;
    const add = (o: THREE.Mesh, order: number, cast = false) => {
      o.position.set(t.cx, 0, t.cz); o.scale.setScalar(SC); o.renderOrder = order; o.matrixAutoUpdate = false; o.updateMatrix(); o.visible = false; if (cast) { o.userData.cast = true; o.userData.depth = depthMaterial; }
      this.group.add(o); t.objs.push(o); o.updateMatrixWorld(true);
    };
    const masked = (o: THREE.Mesh, which: 'gmask' | 'bmask') => { o.onBeforeRender = (_r, _s, _c, _g, mat: any) => { if (!mat.uniforms?.uMaskLo) return; mat.uniforms.uMaskLo.value = (t as any)[which] ?? 0; mat.uniformsNeedUpdate = true; }; };
    const R = t.kind === 'f' || t.kind === 'l' ? 2900 : 740;
    if (t.kind === 'g') {
      if (s.bp) add(new THREE.Mesh(geom(s.bp, s.ba, s.bi, R), this.mats.base), 0);
      if (s.wp) { add(new THREE.Mesh(geom(s.wp, s.wa, s.wi, R), this.mats.water), 4); (t as any).wet = Math.abs(this.height(t.cx, t.cz) - 2) < 6; }
      if (s.op) add(new THREE.Mesh(geom(s.op, s.oa, s.oi, R), this.mats.overlay), 1);
      if (s.sp) add(new THREE.Mesh(geom(s.sp, s.sa, s.si, R + 500), this.mats.structure), 6, true);
    } else if (t.kind === 'f') {
      if (s.bp) { const o = new THREE.Mesh(geom(s.bp, s.ba, s.bi, R), this.mats.far); masked(o, 'gmask'); add(o, 0); }
      if (s.wp) { const o = new THREE.Mesh(geom(s.wp, s.wa, s.wi, R), this.mats.waterFar); masked(o, 'gmask'); add(o, 4); }
      if (s.op) { const o = new THREE.Mesh(geom(s.op, s.oa, s.oi, R), this.mats.farov); masked(o, 'gmask'); add(o, 1); }
    } else if (t.kind === 'b' || t.kind === 'm') {
      const o = new THREE.Mesh(geom(s.p, s.a, s.i, R + 200), this.mats.bld); add(o, 7, true); if (t.kind === 'b') { t.info = s.info.slice(); t.names = head.names; if (head.marks) for (const m of this.marks.build(head.marks, s, t.cx, t.cz)) { m.renderOrder = 7; m.visible = false; m.matrixAutoUpdate = false; m.updateMatrix(); m.userData.cast = true; m.userData.own = true; this.group.add(m); t.objs.push(m); m.updateMatrixWorld(true); } } (t as any).bmesh = o; (t as any).dated = false; if (this.yearOn) void this.dated(t);
    } else if (t.kind === 'l') { const o = new THREE.Mesh(geom(s.p, s.a, s.i, R), this.mats.bldFar); masked(o, 'bmask'); add(o, 7, true); o.userData.depth = farDepthMaterial; (t as any).bmesh = o; (t as any).dated = false; if (this.yearOn) void this.dated(t); }
    else if (t.kind === 't') {
      if (s.t) {
        if (this.kinds) t.trees = this.byModel(s.t, s.w, s.x);
        const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', this.treeGeo[this.kinds ? 1 : 0].getAttribute('position')); g.setAttribute('inst', once(new THREE.InstancedBufferAttribute(s.t, 4, true))); if (s.w) g.setAttribute('wide', once(new THREE.InstancedBufferAttribute(s.w, 1, true))); if (s.x) g.setAttribute('leaf', once(new THREE.InstancedBufferAttribute(s.x, 2, true))); g.instanceCount = s.t.length / 4; g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 20, 0), R);
        const o = new THREE.Mesh(g, treeMaterial); o.position.set(t.cx, 0, t.cz); o.renderOrder = 8; o.visible = false; o.matrixAutoUpdate = false; o.updateMatrix(); o.userData.cast = true; o.userData.depth = treeDepth; o.userData.n = s.t.length / 4; this.group.add(o); t.objs.push(o); o.updateMatrixWorld(true);
      }
      if (s.l) {
        const g = new THREE.BufferGeometry(); g.setAttribute('position', once(new THREE.BufferAttribute(s.l, 4, true))); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 20 / SC, 0), R / SC);
        const o = new THREE.Points(g, lampMaterial); o.position.set(t.cx, 0, t.cz); o.scale.setScalar(SC); o.renderOrder = 30; o.visible = false; o.matrixAutoUpdate = false; o.updateMatrix(); o.userData.lamp = true; this.group.add(o); t.objs.push(o); o.updateMatrixWorld(true);
      }
    }
  }
  /** A tile's trees put in order of model, so that each model draws its own stretch of the same buffers. Within a model the order, which is random, stands. */
  private byModel(t: Int16Array, w?: Uint8Array, x?: Uint8Array): Grove {
    const n = t.length / 4, m = new Uint8Array(n), at = new Array<number>(MODELS.length + 1).fill(0); for (let i = 0; i < n; i++) { const v = t[i * 4 + 3]; m[i] = modelOf((v >> 9) & 7, v >> 12); at[m[i] + 1]++; }
    for (let k = 0; k < MODELS.length; k++) at[k + 1] += at[k]; const next = at.slice(), T = new Int16Array(t.length), W = w && new Uint8Array(n), X = x && new Uint8Array(n * 2);
    for (let i = 0; i < n; i++) { const j = next[m[i]]++; for (let c = 0; c < 4; c++) T[j * 4 + c] = t[i * 4 + c]; if (W) W[j] = w![i]; if (X) { X[j * 2] = x![i * 2]; X[j * 2 + 1] = x![i * 2 + 1]; } }
    const buf = (a: Int16Array | Uint8Array, k: number) => new THREE.InstancedInterleavedBuffer(a, k); return { at, inst: buf(T, 4), wide: W && buf(W, 1), leaf: X && buf(X, 2) };
  }
  /** The trees of a tile that stand within reach of the eye, copied out for the fine models. The shader leaves the same ones out of the plain ones. */
  private chooseFine(t: Tile, k: number) {
    const G = t.trees!, T = G.inst.array, W = G.wide?.array, X = G.leaf?.array, r2 = nearEdge.w * nearEdge.w;
    for (const v of t.near!) {
      const o = v.fine.position, ex = (nearEdge.x - o.x) * 16, ey = (nearEdge.y - o.y) * 16, ez = (nearEdge.z - o.z) * 16, from = G.at[v.model], to = from + Math.ceil(v.n * k); let j = 0; const A = v.own.inst.array, B = v.own.wide?.array, C = v.own.leaf?.array;
      for (let i = from; i < to; i++) {
        const a = T[i * 4] - ex, b = T[i * 4 + 1] - ey, c = T[i * 4 + 2] - ez; if (a * a + b * b + c * c >= r2 * 256) continue;
        for (let e = 0; e < 4; e++) A[j * 4 + e] = T[i * 4 + e]; if (B) B[j] = W![i]; if (C) { C[j * 2] = X![i * 2]; C[j * 2 + 1] = X![i * 2 + 1]; } j++;
      }
      v.own.at[0] = j; (v.fine.geometry as THREE.InstancedBufferGeometry).instanceCount = j; for (const b of [v.own.inst, v.own.wide, v.own.leaf]) if (b && j) { b.clearUpdateRanges(); b.addUpdateRange(0, j * b.stride); b.needsUpdate = true; }
    }
  }
  /** The near view of a tile's trees, made when it is first wanted: for each model that grows there, a plain one, and a fine one for those close by. */
  private grove(t: Tile, like: THREE.Mesh) {
    const G = t.trees!, out: NonNullable<Tile['near']> = [];
    for (let k = 0; k < MODELS.length; k++) {
      const n = G.at[k + 1] - G.at[k]; if (!n) continue;
      const buf = (b: THREE.InstancedInterleavedBuffer | undefined) => { if (!b) return undefined; const c = new THREE.InstancedInterleavedBuffer(b.array.slice(G.at[k] * b.stride, G.at[k + 1] * b.stride), b.stride); c.setUsage(THREE.DynamicDrawUsage); return c; }, own: Grove = { at: [0], inst: buf(G.inst)!, wide: buf(G.wide), leaf: buf(G.leaf) };
      const mk = (fine: boolean) => {
        const src = fine ? own : G, off = fine ? 0 : G.at[k];
        const id = k + (fine ? 'f' : 'p'); let shape = this.models.get(id); if (!shape) this.models.set(id, (shape = treeModel(MODELS[k], fine)));
        const g = new THREE.InstancedBufferGeometry(); for (const a of SHAPE) g.setAttribute(a, shape.getAttribute(a)); const part = (b: THREE.InstancedInterleavedBuffer | undefined, name: string, c: number) => { if (b) g.setAttribute(name, new THREE.InterleavedBufferAttribute(b, c, off * c, true)); };
        part(src.inst, 'inst', 4); part(src.wide, 'wide', 1); part(src.leaf, 'leaf', 2); g.instanceCount = n; g.boundingSphere = like.geometry.boundingSphere!.clone();
        const o = new THREE.Mesh(g, fine ? fineTree : nearTree); o.position.copy(like.position); o.renderOrder = 8; o.visible = false; o.matrixAutoUpdate = false; o.updateMatrix(); o.userData = { cast: true, depth: nearTreeDepth, n, near: true }; this.group.add(o); t.objs.push(o); o.updateMatrixWorld(true); return o;
      };
      out.push({ model: k, fine: mk(true), plain: mk(false), n, own });
    }
    return out;
  }
  private get(kind: string, tx: number, ty: number): Tile | null {
    const k = `${tx}_${ty}`; if (!this.have[kind]?.has(k)) return null;
    const key = kind + k; let t = this.tiles.get(key);
    if (!t) { const S = kind === 'f' || kind === 'l' ? 4000 : 1000; t = { key, kind, tx, ty, cx: tx * S + S / 2, cz: -(ty * S + S / 2), state: 0, objs: [], used: 0, bytes: 0, wantT: 0, fails: 0 }; this.tiles.set(key, t); }
    return t;
  }
  private want(t: Tile | null, pri: number) { if (!t) return; t.used = this.frame; t.wantT = pri; if (t.state === 0) { t.state = 1; this.queue.push(t); } }
  private pump() {
    if (this.queue.length > 1) this.queue.sort((a, b) => a.wantT - b.wantT);
    while (this.inflight < 10 && this.queue.length) {
      const t = this.queue.shift()!;
      if (this.frame - t.used > 90) { t.state = 0; continue; }
      this.inflight++;
      this.decode(`/city/${t.kind}/${t.tx}_${t.ty}.bin?v=${this.version}`)
        .then((d) => this.ready.push(() => { this.build(t, d); this.raise(t); t.state = 2; this.built++; }))
        .catch(() => { t.fails++; setTimeout(() => { t.state = 0; }, Math.min(30000, 1000 * 2 ** t.fails)); })
        .finally(() => { this.inflight--; });
    }
  }
  /** The middle of the ground's rise and fall over a square, and how far it reaches either side: what stands on high ground must not be taken to be at sea level. */
  private rises = new Map<string, { y: number; r: number }>();
  private rise(cx: number, cz: number, size: number) {
    const key = `${cx}_${cz}_${size}`; let v = this.rises.get(key);
    if (!v) { let lo = Infinity, hi = -Infinity; for (let j = 0; j <= 8; j++) for (let i = 0; i <= 8; i++) { const h = this.height(cx + (i / 8 - 0.5) * size, cz + (j / 8 - 0.5) * size); lo = Math.min(lo, h); hi = Math.max(hi, h); } v = { y: (lo + hi) / 2, r: (hi - lo) / 2 }; this.rises.set(key, v); }
    return v;
  }
  private raise(t: Tile) { const v = this.rise(t.cx, t.cz, t.kind === 'f' || t.kind === 'l' ? 4000 : 1000); for (const o of t.objs) { const b = (o as THREE.Mesh).geometry.boundingSphere; if (b) { b.center.y += v.y / o.scale.y; b.radius += v.r / o.scale.y; } } }
  private show(t: Tile | null, on: boolean) { if (t && t.state === 2) for (const o of t.objs) o.visible = on; }

  /** Choose levels for this frame. `dist` is camera distance to each tile in metres. */
  update(cam: THREE.PerspectiveCamera, frustum: THREE.Frustum, focus: THREE.Vector3, budgetMs = 5) {
    this.frame++;
    const end = performance.now() + budgetMs; while (this.ready.length && performance.now() < end) this.ready.shift()!();
    const pxScale = Math.tan((cam.fov * Math.PI) / 360) * 2, q = this.quality, sph = new THREE.Sphere();
    const NEAR_G = (3300 * q) / pxScale, FULL = (2100 * q) / pxScale, MID = (6400 * q) / pxScale, TREE = (2700 * q) / pxScale, TREE1 = (1000 * q) / pxScale, FINE = (150 * q) / pxScale; let water = false; this.nearGround = NEAR_G;
    for (const t of this.tiles.values()) if (t.state === 2) for (const o of t.objs) o.visible = false;
    const gmask = new Map<string, number>(), bmask = new Map<string, number>(); this.casters.length = 0; this.lights.length = 0;
    const cp = cam.position; let miss = 0; if (nearEdge.w !== FINE || Math.hypot(cp.x - nearEdge.x, cp.y - nearEdge.y, cp.z - nearEdge.z) > FINE * 0.05) nearEdge.set(cp.x, cp.y, cp.z, FINE);
    const X0 = this.meta.gx0 / 1000, X1 = X0 + (this.meta.gw - 1) / 32, Y0 = this.meta.gn0 / 1000, Y1 = Y0 + (this.meta.gh - 1) / 32;
    // near tiles in a window around the focus
    const reach = Math.ceil(Math.min(MID, cp.distanceTo(focus) * 2.2) / 1000) + 1, fx = Math.floor(focus.x / 1000), fy = Math.floor(-focus.z / 1000), rr = Math.min(reach, 20);
    for (let ty = Math.max(Y0, fy - rr); ty <= Math.min(Y1 - 1, fy + rr); ty++) for (let tx = Math.max(X0, fx - rr); tx <= Math.min(X1 - 1, fx + rr); tx++) {
      const cx = tx * 1000 + 500, cz = -(ty * 1000 + 500), up = this.rise(cx, cz, 1000), d = Math.max(1, Math.hypot(cp.x - cx, cp.y - up.y, cp.z - cz) - 500);
      if (d > MID) continue;
      sph.center.set(cx, 60 + up.y, cz); sph.radius = 800 + up.r; const vis = frustum.intersectsSphere(sph); sph.radius = 1500 + up.r; const nearVis = vis || frustum.intersectsSphere(sph);
      if (!nearVis) continue;
      const pk = `${Math.floor(tx / 4)}_${Math.floor(ty / 4)}`, bit = 2 ** ((((ty % 4) + 4) % 4) * 4 + (((tx % 4) + 4) % 4)), pri = d + (vis ? 0 : 1e5);
      if (d < NEAR_G) { const g = this.get('g', tx, ty); if (g) { this.want(g, pri); if (g.state === 2) { if (vis) { this.show(g, true); if ((g as any).wet) water = true; } gmask.set(pk, (gmask.get(pk) ?? 0) + bit); } else if (vis) miss++; } }
      const full = d < FULL, b = full ? this.get('b', tx, ty) : null, m = this.get('m', tx, ty); this.want(b, pri + 50); let shown: Tile | null = null;
      if (b && b.state === 2) shown = b; else { this.want(m, pri + 20); if (m && m.state === 2) shown = m; else if (full === false) { const b2 = this.tiles.get(`b${tx}_${ty}`); if (b2?.state === 2) shown = b2; } if (vis && (full ? b : m && !shown)) miss++; }
      if (shown) { shown.used = this.frame; bmask.set(pk, (bmask.get(pk) ?? 0) + bit); for (const o of shown.objs) { o.visible = vis; this.casters.push(o); } }
      const gt = this.tiles.get(`g${tx}_${ty}`); if (gt?.state === 2 && d < NEAR_G) for (const o of gt.objs) if (o.userData.cast) this.casters.push(o);
      if (d < TREE && this.showTrees) { const t = this.get('t', tx, ty); this.want(t, pri + 400); if (t?.state === 2) {
        const k = Math.min(1, Math.max(0.22, 1.25 - d / TREE)) * (0.4 + 0.6 * Math.min(1, q)), near = this.kinds && d < TREE1;
        for (const o of t.objs) {
          if (o.userData.lamp) { o.visible = vis && U.uLamps.value > 0.02; if (U.uLamps.value > 0.02) this.lights.push(o); continue; } if (o.userData.near || near) continue;
          o.visible = vis; const g = (o as THREE.Mesh).geometry as THREE.InstancedBufferGeometry, src = this.treeGeo[d < TREE1 ? 0 : 1].getAttribute('position'); if (g.getAttribute('position') !== src) g.setAttribute('position', src); g.instanceCount = Math.round(o.userData.n * k); if (d < TREE * 0.6) this.casters.push(o);
        }
        if (near && t.trees) {
          t.near ??= this.grove(t, t.objs.find((o) => o.userData.n) as THREE.Mesh); const fine = d < FINE + 210 /* a corner is nearer than d by this much */, now = `${nearEdge.x},${nearEdge.y},${nearEdge.z},${nearEdge.w},${k}`;
          if (fine && t.picked !== now) { t.picked = now; this.chooseFine(t, k); }
          for (const v of t.near) { (v.plain.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.ceil(v.n * k); v.fine.visible = vis && fine && v.own.at[0] > 0; v.plain.visible = vis; if (fine) this.casters.push(v.plain); }
          if (!fine) { const o = t.objs.find((o) => o.userData.n && !o.userData.near) as THREE.Mesh; (o.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.round(o.userData.n * k); this.casters.push(o); } // further off, the simple shape's shadow will do
        }
      } }
    }
    for (const kind of ['f', 'l'] as const) for (const k of this.have[kind] ?? []) {
      const [tx, ty] = k.split('_').map(Number), cx = tx * 4000 + 2000, cz = -(ty * 4000 + 2000), up = this.rise(cx, cz, 4000); sph.center.set(cx, 60 + up.y, cz); sph.radius = 3000 + up.r;
      const full = (kind === 'f' ? gmask : bmask).get(k) ?? 0; if (!frustum.intersectsSphere(sph)) continue;
      const d = Math.hypot(cp.x - cx, cp.y - up.y, cp.z - cz), t = this.get(kind, tx, ty)!; this.want(t, d * 0.5 + (kind === 'l' ? 3000 : 0)); (t as any).gmask = (t as any).bmask = full;
      if (t.state === 2 && full < 65535) { for (const o of t.objs) { o.visible = true; if (kind === 'l' && d < MID * 1.6) this.casters.push(o); } } else if (t.state !== 2) miss++;
    }
    // Distant terrain and skyline are small. Once the first view is in, fetch all of it so no flight ever outruns the ground.
    if (this.loadedOnce && q >= 0.7 && this.queue.length === 0 && this.inflight < 3) for (const kind of ['f', 'l'] as const) { let n = 0; for (const k of this.have[kind]) { const [tx, ty] = k.split('_').map(Number), t = this.get(kind, tx, ty)!; if (t.state === 0 && n++ < 2) this.want(t, 9e5); else if (t.state !== 0) t.used = this.frame; } }
    this.waterInView = water || this.seaInView(cam);
    this.pending = miss + this.ready.length; if (!this.loadedOnce && miss === 0 && this.frame > 5) this.loadedOnce = true;
    this.pump(); if (this.frame % 120 === 0) this.evict();
    this.sea.position.set(0, U.uTide.value, 0);
    treeUniforms.uKeep.value = 1;
  }
  private evict() {
    const list = [...this.tiles.values()].filter((t) => t.state === 2 && t.kind !== 'f' && t.kind !== 'l').sort((a, b) => a.used - b.used); let bytes = list.reduce((s, t) => s + t.bytes, 0); const cap = this.budget * Math.min(1, this.quality);
    for (const t of list) { if (bytes < cap || this.frame - t.used < 240) break; bytes -= t.bytes; for (const o of t.objs) { this.group.remove(o); const g = (o as THREE.Mesh).geometry; if (o.userData.near) for (const a of SHAPE) g.deleteAttribute(a); /* the model's own, which other tiles draw too */ g.dispose(); if (o.userData.own) { ((o as THREE.Mesh).material as THREE.Material).dispose(); o.userData.depth.dispose(); } } t.objs = []; t.near = t.trees = t.picked = undefined; t.state = 0; t.info = undefined; }
  }
  /** March a ray through building boxes of loaded tiles. Returns the first building hit; its id is the tile and the record's place in it. */
  // ---- the city in a chosen year. A city may bake, beside its tiles, the year of the building each vertex belongs to
  // (years/meta.json and years/<kind>/<tx>_<ty>.bin, runs of [count, year] as uint16 pairs). Nothing is fetched until asked for.
  private yearOn = false; private yearMeta: { v: string; from: number; to: number; tiles: Record<string, string[]> } | null | undefined; private yearHas = new Set<string>();
  /** The span of years this city can show, or null when it has none baked. */
  async yearSpan(): Promise<{ from: number; to: number } | null> {
    if (this.yearMeta === undefined) { try { const r = await fetch('/city/years/meta.json', { priority: 'low' }); this.yearMeta = r.ok ? await r.json() : null; } catch { this.yearMeta = null; } for (const [k, l] of Object.entries(this.yearMeta?.tiles ?? {})) for (const key of l) this.yearHas.add(k + key); }
    return this.yearMeta ? { from: this.yearMeta.from, to: this.yearMeta.to } : null;
  }
  /** Show only what stood in a year; null for the city as it is. Buildings of unknown age always show. */
  async showYear(y: number | null) {
    if (y != null && !(await this.yearSpan())) return; U.uYear.value = y ?? 9999; if (y == null || this.yearOn) return;
    this.yearOn = true; for (const t of this.tiles.values()) if ((t as any).bmesh) void this.dated(t);
  }
  private async dated(t: Tile) {
    const m = (t as any).bmesh as THREE.Mesh | undefined, key = `${t.tx}_${t.ty}`; if (!m || (t as any).dated || !this.yearHas.has(t.kind + key)) return; (t as any).dated = true;
    try {
      const r = await fetch(`/city/years/${t.kind}/${key}.bin?v=${this.yearMeta!.v}`); if (!r.ok) return; const runs = new Uint16Array(await r.arrayBuffer()), n = m.geometry.getAttribute('pos4')?.count ?? 0, a = new Uint8Array(n * 4); let v = 0;
      for (let i = 0; i + 1 < runs.length && v < n; i += 2) { const y = runs[i + 1], end = Math.min(n, v + runs[i]); if (y) for (; v < end; v++) { a[v * 4] = y & 255; a[v * 4 + 1] = y >> 8; } else v = end; }
      if ((t as any).bmesh === m) m.geometry.setAttribute('yr4', once(new THREE.BufferAttribute(a, 4, true)));
    } catch { (t as any).dated = false; }
  }
  pick(ray: THREE.Ray): { id: string; name: string; x: number; z: number; base: number; top: number; box: [number, number, number, number]; point: THREE.Vector3 } | null {
    // A few models are whole complexes or bridges, with boxes hundreds of metres wide that a ray enters long before it
    // reaches anything. One of those is only the answer when no ordinary building is hit.
    let best: any = null, bt = Infinity, wide: any = null, wt = Infinity; const o = ray.origin, d = ray.direction;
    for (const t of this.tiles.values()) {
      if (!t.info || t.state !== 2 || this.frame - t.used > 5) continue;
      const up = this.rise(t.cx, t.cz, 1000), hit = new THREE.Sphere(new THREE.Vector3(t.cx, 60 + up.y, t.cz), 820 + up.r); if (!ray.intersectsSphere(hit)) continue;
      const I = t.info; for (let k = 0; k < I.length; k += 7) {
        const x0 = t.cx + I[k] / 4, z1 = t.cz - I[k + 1] / 4, x1 = t.cx + I[k + 2] / 4, z0 = t.cz - I[k + 3] / 4, y0 = I[k + 4] / 4, y1 = I[k + 5] / 4; const big = x1 - x0 > 250 || z0 - z1 > 250 || z1 - z0 > 250; let lo = 0, hi = big ? wt : bt;
        let a = (x0 - o.x) / d.x, b = (x1 - o.x) / d.x; lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b)); a = (z0 - o.z) / d.z; b = (z1 - o.z) / d.z; lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b)); a = (y0 - o.y) / d.y; b = (y1 - o.y) / d.y; lo = Math.max(lo, Math.min(a, b)); hi = Math.min(hi, Math.max(a, b));
        if (big) { if (lo <= hi && lo < wt) { wt = lo; wide = { id: `${t.key}:${k / 7}`, name: t.names?.[I[k + 6]] ?? '', x: (x0 + x1) / 2, z: (z0 + z1) / 2, base: y0, top: y1, box: [x0, z0, x1, z1], point: o.clone().addScaledVector(d, lo) }; } continue; }
        if (lo <= hi && lo < bt) { bt = lo; best = { id: `${t.key}:${k / 7}`, name: t.names?.[I[k + 6]] ?? '', x: (x0 + x1) / 2, z: (z0 + z1) / 2, base: y0, top: y1, box: [x0, z0, x1, z1], point: o.clone().addScaledVector(d, lo) }; }
      }
    }
    return best ?? wide;
  }
  /** Where a ray meets the ground (or water). */
  ground(ray: THREE.Ray, out = new THREE.Vector3()): THREE.Vector3 | null {
    if (ray.direction.y > -0.01) return null; let y = 10;
    for (let i = 0; i < 5; i++) { const t = (y - ray.origin.y) / ray.direction.y; out.copy(ray.origin).addScaledVector(ray.direction, t); y = Math.max(0, this.height(out.x, out.z)); }
    return out;
  }
  stats() { let n = 0, b = 0; for (const t of this.tiles.values()) if (t.state === 2) { n++; b += t.bytes; } return { tiles: n, mb: Math.round(b / 1e6), queue: this.queue.length, pending: this.pending }; }
}
