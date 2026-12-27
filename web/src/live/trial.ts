import * as THREE from 'three';
import { LineSegments2 } from 'three/addons/lines/LineSegments2.js'; import { LineSegmentsGeometry } from 'three/addons/lines/LineSegmentsGeometry.js'; import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { CITY } from '../../../shared/city.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import { LOCALE } from '../../../shared/units.ts';
import type { Pose } from '../engine/camera.ts';
import { fHere, h, safeUrl } from '../ui/dom.ts';
import { cut, drape, type Box } from './drape.ts';

/**
 * A trial, not a feature: one radar picture and one fire outline laid on the city, to see how they look and what they cost on a
 * phone before anything that moves is built. It is loaded only by an address with ?trial in it, and only a city with
 * /trial/trial.json (cities/<id>/static/trial/) has one. Both are recordings, and the bar on the screen says so for as long as either shows.
 */
interface Recording { name: string; when: string; about: string; source: string; url: string }
interface File { radar?: Recording & { image: string; box: Box }; fire?: Recording & { rings: [number, number][][] } }
/** Weather is measured in cells of about 500 m, so the ground under it need be no finer. A fire's edge follows hills closely. */
const STEP = { radar: 500, fire: 120 }, LIFT = { radar: 30, fire: 12 }, FIRE = '#ff7a3d', PIC = 512;

const over = (g: { pos: Float32Array; uv: Float32Array; index: Uint32Array }, map: THREE.Texture, opacity: number) => {
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(g.pos, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(g.uv, 2)); geo.setIndex(new THREE.BufferAttribute(g.index, 1)); map.colorSpace = THREE.SRGBColorSpace;
  // over the buildings too: a cloud of rain or smoke is above them, and a roof must not punch a hole in it
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map, transparent: true, opacity, depthTest: false, depthWrite: false, toneMapped: false })); m.renderOrder = 44; m.frustumCulled = false; return m;
};

export class Trial {
  /** what each cost to build, for tools/dev/trial.mjs */ cost: Record<string, { ms: number; points: number }> = {};
  shown: Record<'radar' | 'fire', THREE.Object3D | null> = { radar: null, fire: null };
  private text = h('p', {}); private bar = h('section', { id: 'trial', 'aria-label': 'Recorded examples' });
  constructor(private scene: THREE.Scene, private ground: (x: number, z: number) => number, private fly: (p: Partial<Pose>) => void) {}

  async start(root: HTMLElement) {
    const r = await fetch('/trial/trial.json').catch(() => null); if (!r?.ok) return; const d = (await r.json()) as File;
    const press = (k: 'radar' | 'fire', rec: Recording, build: () => Promise<THREE.Object3D | null>, view: Partial<Pose>) => h('button', { 'aria-pressed': 'false', onclick: async (e: Event) => {
      const b = e.currentTarget as HTMLButtonElement, on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(on));
      if (on && !this.shown[k]) { b.disabled = true; const o = await build().catch(() => null); b.disabled = false; if (!o) { b.setAttribute('aria-pressed', 'false'); this.text.textContent = 'The example could not be loaded.'; return; } this.shown[k] = o; this.scene.add(o); o.updateMatrixWorld(true); }
      if (this.shown[k]) this.shown[k]!.visible = on; if (on) { this.fly(view); const t = Date.parse(rec.when), url = safeUrl(rec.url); this.text.replaceChildren(h('b', {}, `${rec.name}, ${new Date(t).toLocaleDateString(LOCALE, { timeZone: CITY.tz, month: 'long', day: 'numeric', year: 'numeric' })}${k === 'radar' ? `, ${fHere(t, t)}` : ''}. `), rec.about, ' ', url ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, rec.source) : rec.source); } else if (!this.any()) this.text.textContent = 'Nothing is shown.';
    } }, rec.name);
    this.text.textContent = 'Two recordings, to try how they look on the map.';
    this.bar.append(h('p', { class: 'was' }, 'Recorded example, not now'), h('div', {}, d.radar ? press('radar', d.radar, () => this.radar(d.radar!), { x: -1000, z: -2000, dist: 90000, tilt: 55, az: 0 }) : null, d.fire ? press('fire', d.fire, () => this.fire(d.fire!), this.around(d.fire.rings)) : null), this.text); root.append(this.bar);
  }
  private any() { return Object.values(this.shown).some((o) => o?.visible); }
  private box(rings: [number, number][][]): Box { const p = rings.flat(), x = p.map((q) => q[0]), y = p.map((q) => q[1]); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; }
  private around(rings: [number, number][][]) { const [w, s, e, n] = this.box(rings); return { x: (toX(w) + toX(e)) / 2, z: (toZ(n) + toZ(s)) / 2 + 3000, dist: Math.max((toZ(s) - toZ(n)) * 1.7, ((toX(e) - toX(w)) * 1.15 * innerHeight) / innerWidth) / 0.3526, tilt: 50, az: 0 }; }
  private within(): Box { const b = CITY.bounds; return [b.west, b.south, b.east, b.north]; }

  private async radar(d: NonNullable<File['radar']>) {
    const map = await new THREE.TextureLoader().loadAsync(d.image); map.magFilter = THREE.NearestFilter; map.minFilter = THREE.LinearFilter; map.generateMipmaps = false;         // its cells stay cells: smoothing would claim detail that was not measured
    const t0 = performance.now(), g = drape(d.box, this.within(), this.ground, STEP.radar, LIFT.radar); if (!g) return null; const m = over(g, map, 0.55); this.cost.radar = { ms: performance.now() - t0, points: g.pos.length / 3 }; return m;
  }
  /** The burned area is hatched as well as coloured, so it does not rest on colour alone, and is drawn as a picture so that it follows the hills whatever its shape. */
  private async fire(d: NonNullable<File['fire']>) {
    const t0 = performance.now(), b = this.box(d.rings), g = drape(b, this.within(), this.ground, STEP.fire, LIFT.fire); if (!g) return null;
    const wide = toX(b[2]) - toX(b[0]), high = toZ(b[1]) - toZ(b[3]), c = document.createElement('canvas'); c.width = Math.round(wide > high ? PIC : (PIC * wide) / high); c.height = Math.round(wide > high ? (PIC * high) / wide : PIC);
    const x = c.getContext('2d')!; x.beginPath(); for (const r of d.rings) { r.forEach(([lon, lat], i) => { const u = ((lon - b[0]) / (b[2] - b[0])) * c.width, v = ((b[3] - lat) / (b[3] - b[1])) * c.height; if (i) x.lineTo(u, v); else x.moveTo(u, v); }); x.closePath(); } x.clip('evenodd');
    x.fillStyle = FIRE + '59'; x.fillRect(0, 0, c.width, c.height); x.strokeStyle = FIRE; x.lineWidth = 2.5; x.beginPath(); for (let i = -c.height; i < c.width; i += 15) { x.moveTo(i, c.height); x.lineTo(i + c.height, 0); } x.stroke();
    const map = new THREE.CanvasTexture(c); map.anisotropy = 4; const all = new THREE.Group(); all.add(over(g, map, 0.8));
    const line = new LineSegmentsGeometry().setPositions(d.rings.flatMap((r) => cut(r, this.within(), this.ground, STEP.fire, LIFT.fire)));
    for (const [color, w] of [['#2a0f04', 5], [FIRE, 2.4]] as const) { const l = new LineSegments2(line, new LineMaterial({ color, linewidth: w, transparent: true, depthTest: false, depthWrite: false })); l.renderOrder = 45; l.frustumCulled = false; all.add(l); }
    this.cost.fire = { ms: performance.now() - t0, points: g.pos.length / 3 + line.attributes.instanceStart.count * 2 }; return all;
  }
}
