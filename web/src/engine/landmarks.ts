import * as THREE from 'three';
import { COMMON_FRAG, COMMON_VERT, U } from './env.ts';
import type { Sections } from './codec.ts';

/** Famous buildings drawn from models of their own (tools/bake/landmarks.py), which come in the near tiles. One may have parts that move, and
 *  so a state: how far it is open, from 0 to 1. The state belongs to the building, not to the tile, and outlives the tile's coming and going. */
export interface State { name: string; x: number; z: number; /** what the button says */ open: string; close: string; /** now, and where it is going */ at: number; to: number; secs: number; moves: THREE.Vector3[]; far: THREE.Vector3[]; uOpen: { value: number } }
interface Head { n: string; /** for what is no single building: the names of all that is in it */ of?: string[]; /** the buildings of a school or a hospital, each itself and not a likeness */ site?: number; at: [number, number, number]; v: [number, number]; i: [number, number]; top: number; move?: [number, number, number][]; secs?: number }
/** as many moving parts as one model may have */ const PARTS = 8;
/** normalized int16 -> metres, at 64 steps to a metre */ const SC = 32767 / 64;

const MOVE = /* glsl */ `attribute vec4 lpos; attribute vec4 lnor; uniform vec3 uMoves[${PARTS + 1}]; vec3 placed(){ return lpos.xyz*${SC.toFixed(6)}+uMoves[int(lnor.w*255.+.5)]; }`;
const VERT = COMMON_VERT + MOVE + /* glsl */ `
attribute vec4 lcol; varying vec3 vW,vN,vP; varying vec4 vC;
void main(){ vP=placed(); vec4 w=modelMatrix*vec4(vP,1.); vW=w.xyz; vN=lnor.xyz*255./127.-128./127.; vC=vec4(lcol.rgb,floor(lcol.w*255.+.5)); gl_Position=projectionMatrix*viewMatrix*w; }`;
const FRAG = COMMON_FRAG + /* glsl */ `
varying vec3 vW,vN,vP; varying vec4 vC; uniform float uOpen,uTop;
void main(){
  REFLCLIP
  vec3 N=normalize(vN), V=normalize(cameraPosition-vW); if(dot(N,V)<0.) N=-N;
  int made=int(vC.w+.5); vec3 alb=vC.rgb, emit=vec3(0.); float up=N.y, spec=0., ao=mix(.6,1.,smoothstep(-1.,8.,vP.y)), px=max(length(dFdx(vP)),length(dFdy(vP)));
  alb*=.96+.08*noise(vP.xz*.05+vP.y*.03);
  if(made==1){ ${'' /* glass: the sky by day, and by night the rooms behind it, each bay of each floor its own */}
    spec=.8; ao=mix(ao,1.,.4); vec2 bay=floor(vec2(dot(vP.xz,vec2(N.z,-N.x))/2.4+.01,vP.y/3.6)); float id=h21(bay+floor(N.xz*7.)*13.), far=smoothstep(.6,2.4,px), hr=uHour, late=smoothstep(6.,8.5,hr)*(1.-smoothstep(18.5,23.,hr))*.34+.09;
    float on=mix(step(id,late)*(.45+.55*fract(id*17.)),late*.6,far); emit+=mix(vec3(1.,.78,.50),vec3(.86,.92,1.),step(.72,fract(id*7.3))*.6)*on*uLamps*.75*step(abs(up),.7);
  }
  else if(made==2){ ${'' /* under the roof: floodlit when it stands open after dark */} emit+=alb*vec3(1.,.98,.93)*uLamps*uOpen*.95; ao=mix(.55,1.,uOpen); }
  else if(made==3) emit+=alb*vec3(1.,.95,.9)*uLamps*1.3;
  else if(made==4){ ${'' /* rock and earth */} ao=1.; alb*=.8+.34*noise(vP.xz*.31+vP.y*.23); }
  else if(made==5){ ${'' /* the walls of an ordinary building: nothing lights them at night */} }
  else { ${'' /* walls washed from below, as such buildings are */} emit+=alb*vec3(1.,.76,.48)*uLamps*(.035+.24*exp(-max(vP.y,0.)/(4.+uTop*.16)))*(1.-smoothstep(.2,.7,abs(up))); }
  if(uPlain>0.){ alb=mix(alb,up>.32?vec3(.80,.78,.73):vec3(.72,.70,.65),uPlain); spec*=1.-uPlain; }
  float sn=uSnow*smoothstep(.45,.8,up)*.94; alb=mix(alb,vec3(.88,.90,.94),sn); alb*=1.-.2*uWet*(1.-sn);
  vec3 c=lit(alb,N,vW,ao);
  if(spec>.01){ vec3 R=reflect(-V,N); float fr=.06+.82*pow(1.-max(dot(N,V),0.),4.); vec3 s=mix(uGndCol*1.2,sky(vec3(R.x,max(R.y,.02),R.z)),mix(.55,1.,smoothstep(-.1,.4,R.y))); c=mix(c,s,spec*fr); c+=uSunCol*pow(max(dot(R,uSunDir),0.),90.)*spec*.5*(1.-uCloud); }
  c+=emit; if(uXray>.01) c=mix(c,c*.28+vec3(.012,.018,.026),uXray);
  gl_FragColor=vec4(fog(c,vW,cameraPosition),1.);
}`;
const still = Array.from({ length: PARTS + 1 }, () => new THREE.Vector3());

export class Landmarks {
  /** the buildings that can change, by name */ states = new Map<string, State>(); /** every one drawn so far */ names = new Set<string>(); /** those that stand for a kind of thing, a bridge or a station, on the real spot */ placed = new Set<string>();
  /** From the city's own list, so that a building can be asked about before its tile has come. */
  know(list: { n: string; x: number; z: number; open: string; close: string }[]) { for (const m of list) this.states.set(m.n, { name: m.n, x: m.x, z: m.z, open: m.open, close: m.close, at: 0, to: 0, secs: 5, moves: still.map((v) => v.clone()), far: [], uOpen: { value: 0 } }); }
  /** The models of one tile, whose middle is at cx, cz. */
  build(head: Head[], s: Sections, cx: number, cz: number): THREE.Mesh[] {
    return head.map((m) => {
      if (m.of) for (const n of m.of) (m.site ? this.names : this.placed).add(n); else this.names.add(m.n);
      const g = new THREE.BufferGeometry(), [v, n] = m.v, part = <T extends Int16Array | Uint8Array | Uint32Array>(a: T, from: number, len: number) => a.slice(from, from + len) as T, free = (a: THREE.BufferAttribute) => { a.onUpload(function (this: any) { this.array = null; }); return a; };
      const p = new Int16Array(n * 4), src = s.lp as Int16Array; for (let k = 0; k < n; k++) for (let c = 0; c < 3; c++) p[k * 4 + c] = src[(v + k) * 3 + c];
      g.setAttribute('lpos', free(new THREE.BufferAttribute(p, 4, true))); g.setAttribute('lnor', free(new THREE.BufferAttribute(part(s.ln as Uint8Array, v * 4, n * 4), 4, true))); g.setAttribute('lcol', free(new THREE.BufferAttribute(part(s.lc as Uint8Array, v * 4, n * 4), 4, true))); g.setIndex(free(new THREE.BufferAttribute(part(s.li as Uint32Array, m.i[0], m.i[1]), 1)));
      const st = m.move ? this.states.get(m.n) : undefined; if (st && m.move) { st.far = m.move.slice(0, PARTS).map((a) => new THREE.Vector3(...a)); st.secs = m.secs ?? 5; this.place(st); }
      const uMoves = { value: st ? st.moves : still }, o = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: { ...U, uMoves, uOpen: st?.uOpen ?? { value: 0 }, uTop: { value: m.top } }, vertexShader: VERT, fragmentShader: FRAG, side: THREE.DoubleSide }));
      o.position.set(cx + m.at[0], m.at[1], cz + m.at[2]); o.frustumCulled = false; /* its tile is */
      o.userData.depth = new THREE.ShaderMaterial({ uniforms: { uMoves }, vertexShader: MOVE + 'void main(){ gl_Position=projectionMatrix*modelViewMatrix*vec4(placed(),1.); }', fragmentShader: 'void main(){}', side: THREE.DoubleSide, colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1.6, polygonOffsetUnits: 2 });
      return o;
    });
  }
  private place(s: State) { const k = s.at * s.at * (3 - 2 * s.at); s.uOpen.value = k; for (let i = 0; i < s.far.length; i++) s.moves[i + 1].copy(s.far[i]).multiplyScalar(k); }
  /** Move what is moving. True while anything is, so that its shadow is drawn again. */
  update(dt: number): boolean {
    let any = false; for (const s of this.states.values()) if (s.at !== s.to) { const d = dt / s.secs; s.at = s.to > s.at ? Math.min(s.to, s.at + d) : Math.max(s.to, s.at - d); this.place(s); any = true; }
    return any;
  }
}
