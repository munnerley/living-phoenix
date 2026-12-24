import * as THREE from 'three';
import { COMMON_FRAG, COMMON_VERT, U } from './env.ts';

/**
 * What a tree looks like up close, for a city whose bake tells kinds of tree apart: one model for each kind, and for each
 * look that stands out within its kind. A model is made once and drawn wherever its kind grows, stretched to the height and
 * the breadth of crown each tree was measured at. From afar trees.ts draws them all as one simple shape.
 */
export const MODELS = ['broadleaf', 'shrub', 'saguaro', 'palm', 'paloverde', 'mesquite', 'conifer', 'date palm', 'eucalyptus', 'olive', 'citrus', 'cypress', 'ironwood'] as const;
export type Model = (typeof MODELS)[number];
/** The model for a tree's kind and look, as numbered in trees.ts. The shaders work it out by the same rule. */
export const modelOf = (kind: number, look: number) => (look ? 6 + look : kind === 0 || kind === 6 ? 0 : kind === 7 ? 6 : kind);

/** What a triangle is made of. */
const LEAF = 0, BARK = 1, THATCH = 2, FAN = 3, PINNATE = 4, FLESH = 5, SPRAY = 6;
type P3 = [number, number, number];
/**
 * A point is held in two parts. "position" is where it hangs on the tree: sideways in breadths of the crown, upward in heights
 * of the tree. "off" is how far it stands from there, in widths of the trunk or, for a palm's crown, lengths of a frond: so a
 * tall tree does not get a fat trunk. "part" is what it is made of, two numbers of its own, and the odds that this piece is there at all.
 */
class Shape {
  constructor(private fine: boolean) {}
  p: number[] = []; o: number[] = []; n: number[] = []; t: number[] = []; private masses: { c: P3; r: P3; mid: P3 }[] = [];
  private put(p: P3, o: P3, n: P3, t: [number, number, number, number]) { this.p.push(...p); this.o.push(...o); this.n.push(...n); this.t.push(...t); }
  /** A mass of leaves: a dark heart, and sprays of leaves all around it, which geometry() adds once it knows where the masses meet. */
  blob(c: P3, r: P3, mid: P3 = [0, 0.55, 0]) {
    const a = (this.fine ? new THREE.IcosahedronGeometry(1, 0) : new THREE.OctahedronGeometry(1, 0)).getAttribute('position'), id = this.masses.push({ c, r, mid });
    for (let i = 0; i < a.count; i++) { const v: P3 = [a.getX(i), a.getY(i), a.getZ(i)], p = v.map((e, k) => c[k] + e * r[k] * 0.8) as P3; this.put(p, [0, 0, 0], this.outward(v, p, mid), [LEAF, id, v[1] * 0.5 + 0.5, 0]); }
    return this;
  }
  private outward(v: P3, p: P3, mid: P3): P3 { return new THREE.Vector3(...v).multiplyScalar(0.6).add(new THREE.Vector3(p[0] - mid[0], (p[1] - mid[1]) * 1.4, p[2] - mid[2]).multiplyScalar(0.55)).normalize().toArray() as P3; }
  private sprays(each: number, size: number) {
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    this.masses.forEach(({ c, r, mid }, m) => { for (let i = 0; i < each; i++) {
      const y = 1 - (2 * (i + 0.5)) / each, h = Math.sqrt(1 - y * y), th = i * 2.39996 + m, v: P3 = [Math.sin(th) * h, y, Math.cos(th) * h], w = 0.8 + 0.22 * rnd(), p = v.map((e, k) => c[k] + e * r[k] * w) as P3;
      if (p[1] < 0.02 || this.masses.some((o, k) => k !== m && Math.hypot(...o.c.map((e, q) => (p[q] - e) / o.r[q])) < 0.72)) continue; // deep inside its neighbour
      // a flat spray that faces mostly outward, turned any way about
      const n = new THREE.Vector3(v[0], v[1] * 0.8 + 0.25, v[2]).add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(1.3)).normalize(), e1 = new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).cross(n).normalize(), e2 = n.clone().cross(e1), k = size * (0.8 + 0.45 * rnd()), nn = this.outward(v, p, mid);
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [1, -1], [1, 1], [-1, 1]]) this.put(p, e1.clone().multiplyScalar(a * k).addScaledVector(e2, b * k).toArray() as P3, nn, [SPRAY + (m + 1) * 0.05, a, b, 0]);
    } });
  }
  /** A trunk or a limb from a to b, ra and rb trunk widths thick. */
  limb(a: P3, b: P3, ra: number, rb: number, sides: number, code = BARK, odds = 0, oa: P3 = [0, 0, 0], ob: P3 = [0, 0, 0]) {
    for (let i = 0; i < sides; i++) {
      const q = (k: number, top: boolean) => { const th = (k / sides) * Math.PI * 2, s = Math.sin(th), c = Math.cos(th), r = top ? rb : ra, O = top ? ob : oa; this.put(top ? b : a, [O[0] + s * r, O[1], O[2] + c * r], [s, 0.1, c], [code, k / sides, top ? 1 : 0, odds]); };
      q(i, false); q(i + 1, false); q(i, true); q(i + 1, false); q(i + 1, true); q(i, true);
    }
    return this;
  }
  /** A frond from the head of a palm: it leaves at an angle to the level and bends down along its length. */
  frond(turn: number, rise: number, bend: number, length: number, width: number, steps: number, code: number, at: P3) {
    const s = Math.sin(turn), c = Math.cos(turn), pts: [number, number, number][] = []; let x = 0, y = 0, a = rise;
    for (let i = 0; i <= steps; i++) { pts.push([x, y, a]); x += (Math.cos(a) * length) / steps; y += (Math.sin(a) * length) / steps; a -= bend / steps; }
    for (let i = 0; i < steps; i++) for (const side of [-1, 1]) {
      const v = (k: number, e: number) => { const [px, py, an] = pts[k], w = width * e * side; this.put(at, [s * px + c * w, py - Math.abs(w) * (code === FAN ? 0.25 : 0.55), c * px - s * w], new THREE.Vector3(-s * Math.sin(an) + c * side * e * 0.4, Math.cos(an) + 0.25, -c * Math.sin(an) - s * side * e * 0.4).normalize().toArray() as P3, [code, k / steps, e * side, 0]); };
      v(i, 0); v(i + 1, 0); v(i, 1); v(i + 1, 0); v(i + 1, 1); v(i, 1);
    }
    return this;
  }
  /** A column of cactus with a round top, off to one side of the trunk. */
  column(x: number, z: number, y0: number, y1: number, r: number, sides: number, rings: number, odds = 0) {
    const ring = (k: number): [number, number, number] => { const f = k / rings; return f < 1 ? [y0 + (y1 - y0) * f, r * (0.84 + 0.2 * Math.sin(Math.min(1, f * 1.25) * Math.PI * 0.75)), 0] : [y1, r * 0.62, r * 0.75]; };
    for (let k = 0; k < rings; k++) for (let i = 0; i < sides; i++) {
      const v = (j: number, m: number) => { const [y, w, up] = ring(m), th = (j / sides) * Math.PI * 2, s = Math.sin(th), c = Math.cos(th); this.put([0, y, 0], [x + s * w, up, z + c * w], [s, m === rings ? 0.8 : 0.05, c], [FLESH, j / sides, y, odds]); };
      v(i, k); v(i + 1, k); v(i, k + 1); v(i + 1, k); v(i + 1, k + 1); v(i, k + 1);
    }
    for (let i = 0; i < sides; i++) { const th = (j: number) => (j / sides) * Math.PI * 2; for (const j of [i, i + 1]) this.put([0, y1, 0], [x + Math.sin(th(j)) * r * 0.62, r * 0.75, z + Math.cos(th(j)) * r * 0.62], [Math.sin(th(j)) * 0.5, 0.8, Math.cos(th(j)) * 0.5], [FLESH, j / sides, y1, odds]); this.put([0, y1, 0], [x, r * 1.15, z], [0, 1, 0], [FLESH, 0, y1, odds]); }
    return this;
  }
  /** An arm of a saguaro, out from the column and then up. */
  arm(turn: number, lo: number, hi: number, sides: number, odds: number) {
    const s = Math.sin(turn), c = Math.cos(turn), out = 2.8; this.limb([0, lo, 0], [0, lo, 0], 0.42, 0.56, sides, FLESH, odds, [s * 0.6, -0.5, c * 0.6], [s * out, 0.45, c * out]);
    return this.column(s * out, c * out, lo + 0.005, hi, 0.66, sides, 3, odds);
  }
  geometry(each: number, size: number): THREE.BufferGeometry {
    if (this.masses.length) this.sprays(each, size);
    const g = new THREE.BufferGeometry(), f = (a: number[], n: number) => new THREE.BufferAttribute(new Float32Array(a), n);
    return g.setAttribute('position', f(this.p, 3)).setAttribute('off', f(this.o, 3)).setAttribute('normal', f(this.n, 3)).setAttribute('part', f(this.t, 4));
  }
}
const ringOf = (n: number, r: number, y: number, turn = 0, wave = 0.05): P3[] => Array.from({ length: n }, (_, i) => { const a = turn + (i / n) * Math.PI * 2; return [Math.sin(a) * r * (i % 2 ? 1 : 0.88), y + (i % 2 ? wave : -wave), Math.cos(a) * r * (i % 2 ? 1 : 0.88)]; });

/** One model. "fine" is for what stands close by; the other has the same parts in fewer triangles. */
export function treeModel(m: Model, fine: boolean): THREE.BufferGeometry {
  const s = new Shape(fine), k = fine ? 6 : 3;
  /** trunks that part near the ground and lean out to where the leaves are, as desert trees do */
  const stems = (tops: P3[], thick: number, foot = 0.06) => { for (const t of tops) s.limb([t[0] * foot, 0, t[2] * foot], [t[0] * 0.42, t[1] * 0.5, t[2] * 0.42], thick, thick * 0.74, k).limb([t[0] * 0.42, t[1] * 0.5, t[2] * 0.42], t, thick * 0.74, thick * 0.3, fine ? 4 : 3); };
  switch (m) {
    case 'broadleaf': {
      s.limb([0, 0, 0], [0.02, 0.36, 0], 1.15, 0.8, k); const r = ringOf(5, 0.5, 0.58); for (const c of r) { if (fine) s.limb([0.02, 0.32, 0], [c[0] * 0.8, c[1], c[2] * 0.8], 0.6, 0.25, 3); s.blob(c, [0.48, 0.2, 0.48]); }
      s.blob([0, 0.78, 0], [0.6, 0.23, 0.6]); break;
    }
    case 'paloverde': {
      const r = ringOf(5, 0.56, 0.63, 0.4, 0.06); stems(r.slice(0, fine ? 5 : 3), 0.85); for (const c of r) s.blob([c[0], c[1] + 0.06, c[2]], [0.45, 0.17, 0.45], [0, 0.4, 0]); s.blob([0.05, 0.82, -0.05], [0.5, 0.17, 0.5], [0, 0.4, 0]); break;
    }
    case 'mesquite': {
      const r = ringOf(6, 0.62, 0.56, 1.1, 0.07); stems([r[0], r[2], r[4]], 1.1, 0.12); for (const c of r) s.blob(c, [0.42, 0.21, 0.42], [0, 0.35, 0]); s.blob([0, 0.79, 0], [0.62, 0.2, 0.62], [0, 0.35, 0]); break;
    }
    case 'ironwood': { const r = ringOf(4, 0.42, 0.52, 0.2, 0.08); stems([r[0], r[2]], 1.05, 0.15); for (const c of r) s.blob(c, [0.54, 0.27, 0.54]); s.blob([0, 0.76, 0], [0.56, 0.25, 0.56]); break; }
    case 'olive': { const r = ringOf(3, 0.4, 0.56, 0.7, 0.06); stems([r[0], r[1]], 1.1, 0.2); for (const c of r) s.blob(c, [0.56, 0.26, 0.56]); s.blob([0.05, 0.76, 0], [0.55, 0.25, 0.55]); break; }
    case 'citrus': { s.limb([0, 0, 0], [0, 0.26, 0], 1, 0.9, k); s.blob([0, 0.56, 0], [0.93, 0.42, 0.93]); for (const c of ringOf(3, 0.34, 0.5, 0, 0.08)) s.blob(c, [0.6, 0.33, 0.6]); break; }
    case 'eucalyptus': {
      s.limb([0, 0, 0], [0.06, 0.5, 0.03], 1.1, 0.7, k).limb([0.06, 0.5, 0.03], [-0.02, 0.9, 0], 0.7, 0.2, k);
      const c: [P3, P3][] = [[[0.5, 0.47, 0.18], [0.42, 0.12, 0.42]], [[-0.45, 0.56, -0.28], [0.46, 0.13, 0.46]], [[0.12, 0.66, -0.5], [0.42, 0.12, 0.42]], [[0.25, 0.77, 0.3], [0.48, 0.13, 0.48]], [[-0.22, 0.83, 0.05], [0.44, 0.12, 0.44]], [[0.05, 0.91, -0.08], [0.32, 0.1, 0.32]]];
      for (const [a, r] of c) { if (fine) s.limb([0.05, a[1] - 0.12, 0.02], a, 0.45, 0.2, 3); s.blob(a, r); } break;
    }
    case 'conifer': {
      s.limb([0, 0, 0], [0, 0.6, 0], 1.1, 0.5, k); for (const c of ringOf(4, 0.42, 0.34, 0.3, 0.035)) s.blob(c, [0.56, 0.13, 0.56], [0, 0.2, 0]); for (const c of ringOf(3, 0.26, 0.57, 1, 0.03)) s.blob(c, [0.46, 0.13, 0.46], [0, 0.3, 0]);
      s.blob([0, 0.74, 0], [0.4, 0.13, 0.4], [0, 0.4, 0]).blob([0, 0.88, 0], [0.22, 0.13, 0.22], [0, 0.5, 0]); break;
    }
    case 'cypress': { s.limb([0, 0, 0], [0, 0.16, 0], 1, 1, k); s.blob([0, 0.3, 0], [0.92, 0.25, 0.92]).blob([0.04, 0.55, 0], [0.8, 0.26, 0.8]).blob([0, 0.8, 0], [0.48, 0.21, 0.48]); break; }
    case 'shrub': { for (const c of ringOf(4, 0.45, 0.42, 0.5, 0.08)) { if (fine) s.limb([c[0] * 0.2, 0, c[2] * 0.2], c, 1, 0.5, 3); s.blob(c, [0.5, 0.38, 0.5], [0, 0.1, 0]); } s.blob([0, 0.62, 0], [0.5, 0.36, 0.5], [0, 0.1, 0]); break; }
    case 'palm': case 'date palm': {
      const date = m === 'date palm', n = date ? (fine ? 30 : 15) : fine ? 26 : 14, top: P3 = [0, 0.97, 0]; s.limb([0, 0, 0], [0, 0.09, 0], 1.5, 1.08, fine ? 8 : 4).limb([0, 0.09, 0], [0, 0.97, 0], 1.08, date ? 1 : 0.82, fine ? 8 : 4);
      // the oldest fronds hang lowest: each new one opens higher, a golden angle on from the last
      for (let i = 0; i < n; i++) { const f = (i + 0.5) / n; s.frond(i * 2.39996, date ? 1.35 - f * 1.75 : 1.4 - f * 2.15, date ? 1.25 : 0.75, date ? 1 : 0.92 + 0.12 * (i % 3), date ? 0.19 : 0.4, fine ? (date ? 4 : 3) : 2, date ? PINNATE : FAN, top); }
      if (!date) s.limb([0, 0.965, 0], [0, 0.965, 0], 0.3, 0.42, fine ? 9 : 5, THATCH, 1.45, [0, -1.5, 0], [0, -0.05, 0]); // a skirt of dead fronds, where nobody has cut it
      break;
    }
    case 'saguaro': {
      const k = fine ? 12 : 6; s.column(0, 0, 0, 1, 1, k, fine ? 7 : 4); const a = fine ? 8 : 5;
      s.arm(0.3, 0.42, 0.78, a, 1.75).arm(3.5, 0.5, 0.88, a, 2.55).arm(1.9, 0.56, 0.8, a, 3.35).arm(5.0, 0.36, 0.66, a, 4.2); break;
    }
  }
  // a few big masses need more sprays than many small ones
  const many = m === 'citrus' || m === 'cypress' ? 78 : m === 'conifer' || m === 'shrub' ? 34 : 46; return s.geometry(fine ? many : Math.round(many / 7), fine ? 1 : 1.65);
}

/** What a tree's foliage looks like, near and far: a pair of colours for each model, then what was measured of the tree itself. */
export const LEAF_GLSL = /* glsl */ `
int modelOf(float K,float L){ int k=int(K+.5), l=int(L+.5); return l>0?6+l:(k==0||k==6)?0:k==7?6:k; }
const vec3 LO[13]=vec3[13](vec3(.095,.150,.055),vec3(.185,.180,.105),vec3(.120,.175,.090),vec3(.110,.170,.060),vec3(.225,.265,.080),vec3(.125,.165,.070),vec3(.060,.112,.062),vec3(.145,.185,.120),vec3(.155,.195,.125),vec3(.195,.220,.155),vec3(.070,.128,.042),vec3(.045,.090,.050),vec3(.135,.160,.110));
const vec3 HI[13]=vec3[13](vec3(.170,.225,.080),vec3(.270,.245,.150),vec3(.165,.205,.115),vec3(.180,.220,.085),vec3(.320,.335,.105),vec3(.200,.230,.105),vec3(.100,.150,.080),vec3(.195,.230,.150),vec3(.215,.245,.165),vec3(.255,.275,.210),vec3(.105,.162,.060),vec3(.075,.120,.065),vec3(.175,.195,.140));
/** measured: x how green it is in infrared, y how bright, z how full to the top; .5 is ordinary, and below 0 not measured */
vec3 leafColour(int m,float r,vec3 seen){
  vec3 g=mix(LO[m],HI[m],r); if(seen.x<0.) return g;
  float l=dot(g,vec3(.3,.6,.1)); vec3 dry=l*vec3(1.22,1.02,.62); return max(mix(dry,g,mix(.25,1.45,seen.x)),vec3(.01))*mix(.80,1.24,seen.y)*mix(1.14,.90,seen.x);
}
vec3 seenOf(vec2 a){ a=floor(a*255.+.5); if(a.x<.5) return vec3(-1.,.5,.5); a.x-=1.; float v=floor(a.x/16.); return vec3(v/14.,(a.x-v*16.)/15.,a.y/255.); }`;

const VERT = COMMON_VERT + LEAF_GLSL + /* glsl */ `
attribute vec4 inst; attribute float wide; attribute vec2 leaf; attribute vec3 off; attribute vec4 part;
varying vec3 vW,vN,vQ,vPart,vSeen; varying float vR,vY,vM; uniform float uKeep; uniform vec4 uNear;
float hh(vec3 p){return fract(sin(dot(p,vec3(12.9898,78.233,37.719)))*43758.5453);}
/* a trunk's half width, and what each metre of height adds to it; how far the crown reaches for its height where it was not measured */
const vec3 BUILD[13]=vec3[13](vec3(.06,.020,1.),vec3(.03,.0,1.7),vec3(.12,.030,0.),vec3(.15,.003,1.),vec3(.05,.015,1.5),vec3(.06,.018,1.35),vec3(.06,.015,1.),vec3(.26,.004,1.),vec3(.08,.018,1.),vec3(.09,.020,1.),vec3(.06,.012,1.),vec3(.06,.008,.45),vec3(.07,.018,1.1));
/* leaves stand out past the masses they hang on: the height is drawn this much short, so that the topmost of them end where the tree was measured to; for a palm, in lengths of a frond */
const float SHORT[13]=float[13](.94,.93,.97,.80,.93,.94,.95,.66,.95,.94,.93,.97,.94);
const float SPRAY[13]=float[13](.25,.32,0.,0.,.24,.24,.22,0.,.24,.24,.26,.42,.24);
void main(){
  vec4 I=inst*32767.; float L=floor((I.w+.5)/4096.); I.w-=L*4096.; float K=floor((I.w+.5)/512.); I.w-=K*512.;
  int m=modelOf(K,L), code=int(part.x+.02); float r=hh(I.xyz*.01), H=I.w*.1, span=wide*15.9375, tint=hh(I.zxy*.013); vSeen=seenOf(leaf); vM=float(m); vR=r;
  bool palm=m==3||m==7; float rad=span>0.?span*.96:min(H*(.30+.14*r),6.4)*BUILD[m].z, g=BUILD[m].x+BUILD[m].y*H; if(m==11) rad=min(rad,H*.19); if(m==2) g=clamp(g,.2,.42); if(palm) g*=.85+.4*r;
  if(palm){ float frond=m==7?(span>0.?clamp(span*1.1,2.2,4.2):3.+r*.8):(span>0.?clamp(span,1.2,2.2):1.5+.6*r); H=max(H-SHORT[m]*frond,H*.45); if(code>=2&&code<6) g=frond; } else H*=SHORT[m];
  vec3 p=position, o=off, n=normal; float id=floor(part.w);
  if(code==6) g=clamp(rad*SPRAY[m],.16,1.5);
  if(code==0||code==6){
    float b=code==0?part.y:floor(fract(part.x)*20.+.5); p+=(vec3(hh(vec3(b,r,1.7)),hh(vec3(r,b,4.1)),hh(vec3(b,2.3,r)))-.5)*vec3(.22,.07,.22);
    float t=clamp((p.y-.3)/.7,0.,1.); p.xz*=1.+(vSeen.z-.5)*1.3*(t-.4); p.y=max(p.y,.02);
  }
  if(part.w>0.){ float age=m==2?smoothstep(4.2,7.5,H)*1.35:1.; if(fract(r*(37.7+id*17.3))>fract(part.w)*age) { p*=0.; o*=0.; } else if(m==2) p.y+=(fract(r*(11.3+id*7.1))-.5)*.14; }
  float a=r*40.; mat2 A=mat2(cos(a),-sin(a),sin(a),cos(a)); vPart=part.xyz; vY=p.y; if(palm&&code>=2) vY=.95;
  p.x+=(tint-.5)*(palm?.0:.1)*p.y; vec3 q=vec3(p.x*rad,p.y*H,p.z*rad)+o*g;
  if(palm) q.xz+=(vec2(tint,fract(r*7.7))-.5)*.10*H*p.y*p.y; ${'' /* few palms stand quite straight */}
  q.xz=A*q.xz; n.xz=A*n.xz; vQ=vec3(o.x*g+p.x*rad,q.y,o.z*g+p.z*rad);
  float w=sin(uTime*1.3+I.x*.02+I.z*.013); if(code==6) q+=o*g*.10*sin(uTime*2.3+p.x*9.+p.z*7.+r*30.); if(m!=2) q.x+=w*.014*H*p.y*p.y; if(code==3||code==4) q.y+=sin(uTime*2.1+part.y*2.+a+o.x*3.)*.05*part.y*g;
  vec3 foot=(modelMatrix*vec4(I.xyz*.0625,1.)).xyz; if(hh(I.zyx*.017)>uKeep||distance(foot,uNear.xyz)<uNear.w) q*=0.; ${'' /* those within uNear are drawn by the fine models */}
  vec4 W=modelMatrix*vec4(I.xyz*.0625+q,1.); vW=W.xyz; vN=normalize(n+vec3(0.,1e-4,0.)); gl_Position=projectionMatrix*viewMatrix*W; }`;

/** How much of a triangle is there at a point: gaps between leaves, the leaflets of a frond. */
const COVER = /* glsl */ `
varying vec3 vW,vN,vQ,vPart,vSeen; varying float vR,vY,vM; uniform float uA2C;
float h31(vec3 p){ p=fract(p*.1031); p+=dot(p,p.zyx+31.32); return fract((p.x+p.y)*p.z); }
float vn3(vec3 p){ vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(mix(h31(i),h31(i+vec3(1,0,0)),f.x),mix(h31(i+vec3(0,1,0)),h31(i+vec3(1,1,0)),f.x),f.y),mix(mix(h31(i+vec3(0,0,1)),h31(i+vec3(1,0,1)),f.x),mix(h31(i+vec3(0,1,1)),h31(i+vec3(1,1,1)),f.x),f.y),f.z); }
const float FINE[13]=float[13](4.4,5.5,1.,1.,7.,6.6,6.4,1.,5.4,5.8,4.2,6.,5.8);
const float DENSE[13]=float[13](.72,.45,1.,1.,.30,.42,.66,1.,.45,.66,.95,.90,.62);
float cover(int m,int code,float px,float n,vec3 N,vec3 V){
  float lush=vSeen.x<0.?0.:vSeen.x-.5;
  if(code==0) return 1.-smoothstep(.0,.12,n-mix(.30,.95,clamp(DENSE[m]+lush*.5,0.,1.)))*(1.-smoothstep(.1,.5,px));
  if(code==6){ ${'' /* a spray: ragged leaves, thinning outward; how many there are is the kind's own, and how green the tree was seen to be */}
    vec2 p=vPart.yz; float q=length(p), k=FINE[m]; vec3 e=vec3(p*k,vR*40.+dot(vN,vec3(17.,31.,7.))); float l=px>.20?.5+.42*sin(p.x*6.3+vR*41.+vN.x*9.)*sin(p.y*6.3+vR*23.+vN.z*9.):vn3(e)*.46+vn3(e*2.4+4.)*.32+(px<.05?vn3(e*6.1+8.):.5)*.22; if(q>1.) return 0.;
    return mix(smoothstep(-.03,.05,l-mix(.62,.38,clamp(DENSE[m]+lush*.45,0.,1.))-q*q*.24+.06),1.-smoothstep(.62,.70,q+(l-.5)*.5),smoothstep(.05,.20,px));
  }
  if(code==3){ ${'' /* a fan on a bare stalk, split into fingers */}
    float u=vPart.y, v=vPart.z; if(u<.30) return smoothstep(.10,.05,abs(v)); vec2 f=vec2((u-.30)/.70,v); float q=length(f); if(q>1.) return 0.;
    float s=abs(fract(atan(f.y,f.x+.12)*4.6)-.5); return mix(smoothstep(.02,.10,mix(.62,.16,smoothstep(.45,1.,q))-s),mix(1.,.55,smoothstep(.5,1.,q)),smoothstep(.02,.09,px));
  }
  if(code==4){ ${'' /* a feather: leaflets in pairs along a rib */}
    float u=vPart.y, v=abs(vPart.z), e=min(1.,sin(3.1416*pow(clamp(u,.0,1.),.62))*1.25+.05); if(v>e) return 0.; if(v<.07) return 1.;
    return mix(step(fract(u*24.-v*2.2),.60),.62,smoothstep(.015,.07,px));
  }
  if(code==2) return step(.12,fract(vPart.y*31.+vQ.y*.4)*(.4+vPart.z));
  return 1.;
}
bool gone(float a){ return a<.1||(uA2C<.5&&a<fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))); }`;

const FRAG = COMMON_FRAG + LEAF_GLSL + COVER + /* glsl */ `
uniform float uBloom,uFruit;
const vec3 WOOD[13]=vec3[13](vec3(.150,.115,.085),vec3(.17,.14,.11),vec3(.15),vec3(.235,.185,.140),vec3(.185,.215,.085),vec3(.085,.066,.052),vec3(.145,.100,.072),vec3(.190,.145,.105),vec3(.430,.385,.320),vec3(.165,.145,.120),vec3(.52,.51,.47),vec3(.14,.105,.08),vec3(.130,.115,.100));
void main(){
  int m=int(vM+.5), code=int(vPart.x+.02); vec3 N=normalize(vN), V=normalize(cameraPosition-vW); float px=max(length(dFdx(vW)),length(dFdy(vW))), n=code!=0&&code!=6?0.:px>.5?.5:vn3(vQ*2.6+vR*50.)*.62+vn3(vQ*7.+9.)*.38, alpha=cover(m,code,px,n,N,V);
  float bare=m==0&&(code==0||code==6)?1.-uLeaf:0.; alpha*=mix(1.,.22,bare); if(gone(alpha)) discard;
  vec3 g; float ao=code==5||code==1?mix(.72,1.,smoothstep(.0,.3,vY)):mix(.42,1.,smoothstep(.05,.85,vY)), soft=0.;
  if(code==0||code==6){
    g=leafColour(m,fract(vR*13.7),vSeen); float fade=1.-smoothstep(.1,.5,px); g*=mix(1.,.60+.80*n,fade); soft=1.;
    if(code==0){ ao*=.62; g*=mix(.72,.50,fade); } else g*=px>.5?1.:mix(1.,.80+.40*vn3(vec3(vPart.yz*FINE[m]*1.7,vR*9.)),fade)*(1.06-.16*length(vPart.yz));
    if(m==4) g=mix(g,vec3(.62,.46,.03),uBloom*.8*step(.35,fract(vR*31.3))*mix(.75,smoothstep(.25,.6,n),fade));
    if(m==10&&fract(vR*71.7)<.6){ vec3 c=vQ*3.1, i=floor(c); vec3 j=h33(i)*.5+.25; g=mix(g,vec3(.80,.27,.02),uFruit*fade*step(.55,h31(i+3.))*smoothstep(.20,.15,length(fract(c)-j))); }
    if(m==0){ float r3=fract(vR*31.3); vec3 fall=r3<.28?vec3(.62,.20,.07):r3<.55?vec3(.70,.40,.08):r3<.78?vec3(.66,.52,.12):vec3(.42,.30,.12); g=mix(g,fall,uAutumn*.9); g=mix(g,vec3(.42,.50,.20),uSpring*.5); g=mix(g,vec3(.23,.20,.17),bare); }
  } else if(code==1){
    g=WOOD[m]*(.78+.44*vn3(vec3(vPart.y*9.,vQ.y*(m==8?.9:2.6),vR*9.)));
    if(m==3) g*=.86+.14*smoothstep(.0,.35,abs(fract(vQ.y*3.6)-.5)); if(m==7) g*=.62+.55*smoothstep(.05,.4,abs(fract(vPart.y*8.+vQ.y*1.6)-.5)*abs(fract(vPart.y*8.-vQ.y*1.6)-.5)*4.);
    if(m==8) g=mix(g,vec3(.30,.20,.13),step(.62,vn3(vec3(vPart.y*3.,vQ.y*.7,vR*30.)))*.7); if(m==10) g=mix(vec3(.17,.13,.10),g,step(fract(vR*5.3),.7));
  } else if(code==2) g=vec3(.30,.225,.125)*(.7+.6*h11(floor(vPart.y*31.)+vR*40.));
  else if(code==5){ float rib=abs(fract(vPart.y*13.)-.5)*2., f=1.-smoothstep(.02,.10,px); g=leafColour(2,fract(vR*13.7),vec3(-1.,.5,.5))*mix(.92,.62+.55*rib,f); g=mix(g,vec3(.42,.39,.28),f*smoothstep(.86,.98,rib)*step(.45,fract(vQ.y*5.))*.7); g=mix(g,vec3(.24,.20,.13),smoothstep(.10,.0,vPart.z)*.6); }
  else { g=leafColour(m,fract(vR*13.7),vSeen)*(.85+.3*vPart.y); if(vPart.y<.3&&code==3) g*=1.15; g=mix(g,vec3(.33,.27,.13),smoothstep(-.1,-.75,N.y-.55)*.6); soft=1.; ao=mix(.6,1.,vPart.y); if(dot(N,V)<0.) ao*=.8; }
  vec3 alb=mix(g,vec3(.86,.89,.93),uSnow*smoothstep(.1,.8,N.y)*.5), c=lit(alb,N,vW,ao);
  float back=pow(max(dot(-V,uSunDir),0.),3.); c+=g*uSunCol*back*.40*soft*(1.-bare); c+=vec3(1.,.72,.42)*alb*uLamps*.10*(1.-vY);
  if(code==5) c+=g*uSunCol*.10; /* pale ground lights the shaded side of a cactus */
  if(uXray>.01) c=mix(c,c*.25,uXray);
  gl_FragColor=vec4(fog(c,vW,cameraPosition),alpha);
}`;
export const nearUniforms = { uBloom: { value: 0 }, uFruit: { value: 0 } };
const BLOOM = [0, 0, 0.45, 1, 0.5, 0, 0, 0, 0, 0, 0, 0], FRUIT = [1, 1, 1, 0.7, 0.3, 0, 0, 0, 0, 0, 0.6, 1];
/** Palo verdes flower in spring; oranges hang from late autumn to spring. A season chosen to look at counts as its middle month. */
export function flower(ms: number, preview?: string | null) { const m = ({ spring: 3, summer: 6, autumn: 10, snow: 0 } as Record<string, number>)[preview ?? ''] ?? new Date(ms).getMonth(); nearUniforms.uBloom.value = BLOOM[m]; nearUniforms.uFruit.value = FRUIT[m]; }
/** Where the fine models take over from the plain ones: the eye, and how far around it. */
export const nearEdge = new THREE.Vector4(0, 0, 0, 0);
export const nearMaterial = (shared: Record<string, THREE.IUniform>, fine: boolean) => new THREE.ShaderMaterial({ uniforms: { ...U, ...shared, ...nearUniforms, uNear: { value: fine ? new THREE.Vector4() : nearEdge } }, vertexShader: VERT, fragmentShader: FRAG, alphaToCoverage: true, side: THREE.DoubleSide });
export const nearDepth = (shared: Record<string, THREE.IUniform>) => new THREE.ShaderMaterial({
  uniforms: { ...U, ...shared, uNear: { value: new THREE.Vector4() } }, vertexShader: VERT, side: THREE.DoubleSide, colorWrite: false,
  fragmentShader: 'precision highp float;' + COVER + 'void main(){ int code=int(vPart.x+.02); float a=cover(int(vM+.5),code,code==0?.04:.02,code==0?vn3(vQ*2.6+vR*50.)*.62+.19:0.,normalize(vN),vec3(0.,1.,0.)); if(a<fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))) discard; }',
});
