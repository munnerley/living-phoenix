import * as THREE from 'three';
import { COMMON_FRAG, COMMON_VERT, U } from './env.ts';

/**
 * Kinds of tree, for a city whose bake knows them (meta.kinds): the number is held above the height in an instance's fourth
 * value, 512 apart. The order is the one in tools/bake/fetch_trees.py. A city without them has kind 0 throughout, and its
 * shaders are compiled without any of this.
 */
export const KINDS = ['any', 'shrub', 'saguaro', 'palm', 'paloverde', 'mesquite', 'broadleaf', 'conifer'];
/** Some stand out within their kind; the number is held above the kind, 4096 apart. The order is the one in tools/bake/fetch_trees.py. */
export const LOOKS = ['', 'date palm', 'eucalyptus', 'olive', 'citrus', 'cypress', 'ironwood'];

const V_BODY = /* glsl */ `
attribute vec4 inst; attribute float wide; varying vec3 vW; varying vec3 vN; varying float vR; varying float vY; varying vec3 vLp; uniform float uKeep,uLeaf;
#ifdef KINDS
varying float vK; varying float vL;
#endif
float hh(vec3 p){return fract(sin(dot(p,vec3(12.9898,78.233,37.719)))*43758.5453);}
void main(){
  vec4 I=inst*32767.;
#ifdef KINDS
  float Lk=floor((I.w+.5)/4096.); I.w-=Lk*4096.; float K=floor((I.w+.5)/512.); I.w-=K*512.; vK=K; vL=Lk; float span=wide*15.9375; // the crown's own radius where it has been measured, else 0
  bool arm=position.y>5.; if(arm&&K!=2.){ gl_Position=vec4(2.,2.,2.,1.); return; }
#endif
  float r=hh(I.xyz*.01); float H=I.w*.1; vec3 p=position; float rad=min(H*(.30+.14*r),6.4); bool con=r>.86;
#ifdef KINDS
  if(K>.5){ con=K==7.; r=con?.87+.13*r:r*.86; rad*=K==1.?1.7:K==4.?1.5:K==5.?1.35:1.; if(span>0.) rad=span*(con?1.45:1.06); if(Lk==5.) rad=min(rad,H*.17); }
#endif
  if(!con) rad*=mix(.84,1.,uLeaf); vR=r; vY=position.y;
  if(con){ float t=clamp((p.y-.12)/.88,0.,1.); p.xz*=mix(1.25,.18,t)*.62; rad*=.85; H*=1.08; }
  else { float w=.82+.36*hh(position*3.1+I.xyz*.01); p.xz*=w; p.y*=.92+.16*hh(position+I.zxy*.013); }
  float a=r*40.; p.xz=mat2(cos(a),-sin(a),sin(a),cos(a))*p.xz; vec3 q=vec3(p.x*rad,p.y*H,p.z*rad); q.x+=sin(uTime*1.3+I.x*.02+I.z*.013)*.02*H*p.y*p.y; vLp=position;
  if(hh(I.zyx*.017)>uKeep) q*=0.;
  vec3 n=vec3(p.x/max(rad*.4,.1),(position.y-.55)*1.6,p.z/max(rad*.4,.1));
#ifdef KINDS
  if(K==2.||K==3.){
    mat2 A=mat2(cos(a),-sin(a),sin(a),cos(a)); vec2 d=position.xz/max(length(position.xz),.001); bool stem=!arm&&length(position.xz)<.13&&position.y<.3; float s=clamp((position.y-.58)/.42,-1.,1.);
    if(K==2.){ ${'' /* a ribbed column, and up to two arms on one that is old enough */}
      float R=max(.3,.055*H);
      if(arm){ float two=step(15.,position.y); vec3 v=position; v.y-=10.+10.*two; if(H<5.2||fract(r*(two>.5?71.3:37.7))<(two>.5?.5:.2)) v*=0.; else v.y+=(fract(r*53.1)-.5)*.12; q=vec3(v.x*R,v.y*H,v.z*R); n=vec3(v.x-sign(v.x)*2.6,.25,v.z); vY=.9; }
      else if(stem){ q=vec3(position.x*R,max(0.,position.y)*H,position.z*R); n=vec3(d.x,0.,d.y); }
      else { q=vec3(d*min(1.,sqrt(max(0.,1.-s*s))*1.7)*R,0.).xzy; q.y=(.5+.5*sign(s)*pow(abs(s),.3))*H; n=vec3(d.x,max(0.,s-.6)*2.,d.y); }
    } else { ${'' /* a bare trunk under a crown of drooping fronds */}
      if(stem){ float tw=Lk==1.?.36:.22; q=vec3(d.x*tw,clamp((position.y+.07)/.34,0.,1.)*H*.95,d.y*tw); n=vec3(d.x,.1,d.y); }
      else { float fr=.55+.45*step(.5,fract(atan(position.x,position.z)*1.75+r*7.)), e=sqrt(max(0.,1.-s*s)); float fl=span>0.?clamp(span*1.2,1.7,4.2):2.1+r; if(Lk==1.) fl=max(fl,3.1); q=vec3(d.x*e*fr*fl,0.,d.y*e*fr*fl); q.y=H*.95+s*(Lk==1.?1.5:1.1)-e*e*(1.1-fr*.5); n=vec3(d.x*e,.6+s,d.y*e); }
    }
    q.xz=A*q.xz; n.xz=A*n.xz;
  }
  if(hh(I.zyx*.017)>uKeep) q*=0.;
#endif
  vec4 w=modelMatrix*vec4(I.xyz*.0625+q,1.); vW=w.xyz; vN=normalize(n+vec3(0.,1e-4,0.));
  gl_Position=projectionMatrix*viewMatrix*w; }`;
const FRAG = COMMON_FRAG + /* glsl */ `
uniform float uA2C; varying vec3 vW; varying vec3 vN; varying float vR; varying float vY; varying vec3 vLp;
#ifdef KINDS
varying float vK; varying float vL;
#endif
void main(){
  bool con=vR>.86; float r2=fract(vR*13.7), r3=fract(vR*31.3); vec3 N=normalize(vN); float bare=con?0.:1.-uLeaf;
  float alpha=1.;
  if(bare>.02){
    ${'' /* winter: limbs and twigs up close, a faint haze of branches from afar */}
    float px=length(dFdx(vW)), ang=atan(vLp.x,vLp.z), crown=smoothstep(.14,.36,vLp.y);
    float l1=abs(fract(ang*3.5+vR*9.)-.5), reach=.62+.6*h11(floor(ang*3.5+vR*9.)+vR*31.);
    float limb=smoothstep(.17,.06,l1)*step(vLp.y,reach), l2=abs(fract(ang*9.3+vR*3.+vLp.y*1.7)-.5), twig=smoothstep(.22,.08,l2)*.55*smoothstep(.3,.62,vLp.y);
    float a=mix(max(limb,twig)*.9+.05,.2,smoothstep(.05,.28,px)); alpha=mix(1.,a,bare*crown);
    if(alpha<.1||(uA2C<.5&&alpha<fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))))) discard;
  }
  vec3 g=mix(vec3(.115,.170,.070),vec3(.185,.225,.095),r2); if(con) g=mix(vec3(.060,.112,.072),vec3(.092,.140,.084),r2);
#ifdef KINDS
  float k=floor(vK+.5);
  if(k==1.) g=mix(vec3(.185,.180,.105),vec3(.270,.245,.150),r2);
  else if(k==2.) g=mix(vec3(.130,.185,.095),vec3(.175,.215,.120),r2)*(.82+.18*step(.5,fract(atan(vLp.x,vLp.z)*2.6)));
  else if(k==3.) g=vLp.y<.3&&length(vLp.xz)<.14?vec3(.26,.21,.16):mix(vec3(.125,.180,.070),vec3(.190,.215,.095),r2);
  else if(k==4.) g=mix(vec3(.235,.265,.085),vec3(.330,.330,.110),r2);
  else if(k==5.) g=mix(vec3(.150,.185,.085),vec3(.215,.235,.125),r2);
  float lk=floor(vL+.5);
  if(lk==1.&&!(vLp.y<.3&&length(vLp.xz)<.14)) g=mix(vec3(.150,.185,.115),vec3(.195,.225,.145),r2);
  else if(lk==2.) g=mix(vec3(.165,.200,.130),vec3(.215,.240,.165),r2);
  else if(lk==3.) g=mix(vec3(.205,.225,.160),vec3(.255,.270,.205),r2);
  else if(lk==4.) g=mix(vec3(.075,.135,.045),vec3(.105,.165,.060),r2);
  else if(lk==5.) g=mix(vec3(.050,.095,.060),vec3(.075,.120,.070),r2);
  else if(lk==6.) g=mix(vec3(.140,.160,.110),vec3(.175,.190,.135),r2);
#endif
  vec3 fall=r3<.28?vec3(.62,.20,.07):r3<.55?vec3(.70,.40,.08):r3<.78?vec3(.66,.52,.12):vec3(.42,.30,.12); vec3 spr=mix(vec3(.42,.50,.20),vec3(.82,.55,.60),step(.9,r3));
  if(!con){ g=mix(g,fall,uAutumn*smoothstep(0.,.35,uAutumn+.35-r2*.5)); g=mix(g,spr,uSpring*.6); g=mix(g,mix(vec3(.20,.17,.15),vec3(.27,.23,.20),r2),bare); }
  float ao=mix(.42,1.,smoothstep(.05,.85,vY)); vec3 alb=mix(g,vec3(.86,.89,.93),uSnow*smoothstep(.1,.8,N.y)*(con?.75:.5)); alb*=.9+.2*h21(floor(vLp.xy*9.)+vR*77.);
  vec3 c=lit(alb,N,vW,ao); float back=pow(max(dot(normalize(vW-cameraPosition),uSunDir),0.),3.); c+=g*uSunCol*back*.35*(1.-bare);
  c+=vec3(1.,.72,.42)*alb*uLamps*.10*(1.-vY);
  if(uXray>.01) c=mix(c,c*.25,uXray);
  gl_FragColor=vec4(fog(c,vW,cameraPosition),alpha);
}`;
export const treeUniforms = { uKeep: { value: 1 }, uA2C: { value: 1 } };
export const treeMaterial = new THREE.ShaderMaterial({ uniforms: { ...U, ...treeUniforms }, vertexShader: COMMON_VERT + V_BODY, fragmentShader: FRAG, alphaToCoverage: true });
export const treeDepth = new THREE.ShaderMaterial({
  uniforms: { ...U, ...treeUniforms }, vertexShader: COMMON_VERT + V_BODY,
  fragmentShader: 'precision highp float; uniform float uLeaf; varying vec3 vLp; varying float vR; void main(){ if(vR<=.86&&vLp.y>.2&&fract(52.9829*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))<(1.-uLeaf)*.72) discard; }', colorWrite: false,
});
/** Turn the kinds on, once, before the first tree is drawn. */
export function useKinds() { for (const m of [treeMaterial, treeDepth]) { m.defines = { ...m.defines, KINDS: 1 }; m.needsUpdate = true; } }
/** The two arms of a saguaro, out and then up. Sideways they are in widths of its column and upward in its height; +10 and +20 tell them from the crown. */
function arms(): number[] {
  const out: number[] = [];
  for (const [side, lo, hi, mark] of [[1, 0.42, 0.76, 10], [-1, 0.52, 0.86, 20]]) {
    const across = new THREE.CylinderGeometry(0.62, 0.62, 2.9, 5, 1, true).toNonIndexed(), up = new THREE.CylinderGeometry(0.42, 0.66, 1, 6, 1).toNonIndexed(), a = across.getAttribute('position'), b = up.getAttribute('position');
    for (let i = 0; i < a.count; i++) out.push(side * (a.getY(i) + 1.45), mark + lo - a.getX(i) * 0.055, side * a.getZ(i));
    for (let i = 0; i < b.count; i++) out.push(side * (2.6 + b.getX(i)), mark + lo - 0.03 + (b.getY(i) + 0.5) * (hi - lo), side * b.getZ(i));
  }
  return out;
}
export function treeGeometry(detail: number, kinds = false): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(detail ? 0.62 : 0.68, detail), p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setXYZ(i, p.getX(i) * 1.55, 0.58 + y * 0.68, p.getZ(i) * 1.55); }
  const t = new THREE.CylinderGeometry(0.07, 0.11, 0.34, 5, 1, true).toNonIndexed(); t.translate(0, 0.1, 0);
  if (!detail) return new THREE.BufferGeometry().setAttribute('position', p);
  const a = p.array as Float32Array, b = t.getAttribute('position').array as Float32Array, c = kinds ? arms() : [], out = new Float32Array(a.length + b.length + c.length); out.set(a); out.set(b, a.length); out.set(c, a.length + b.length);
  const r = new THREE.BufferGeometry(); r.setAttribute('position', new THREE.BufferAttribute(out, 3)); return r;
}

export const lampMaterial = new THREE.ShaderMaterial({
  uniforms: { ...U }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  vertexShader: COMMON_VERT + `uniform float uPx; varying float vA; void main(){ vec4 w=modelMatrix*vec4(position.xyz,1.); w.y+=7.5; vec4 mv=viewMatrix*w; gl_Position=projectionMatrix*mv; float s=2.4/(uPx*-mv.z); gl_PointSize=clamp(s,1.6,22.); vA=min(1.,s/1.6); }`,
  fragmentShader: `precision highp float; uniform float uLamps; varying float vA; void main(){ vec2 p=gl_PointCoord*2.-1.; float d=dot(p,p); if(d>1.) discard; gl_FragColor=vec4(vec3(1.,.70,.40)*(exp(-d*5.)*1.2+exp(-d*28.)*3.2)*uLamps*vA,1.); }`,
});
