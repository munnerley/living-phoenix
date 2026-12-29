import type { CameraRig } from '../engine/camera.ts';
import { h } from './dom.ts';

/** how long one press waits for a second, in ms */
const TWICE = 280;
/** Tells one press from two: a second within TWICE of the first makes it a double, and then the single does not happen. */
export function presses(one: () => void, two: () => void) { let t: ReturnType<typeof setTimeout> | null = null; return () => { if (t) { clearTimeout(t); t = null; two(); } else t = setTimeout(() => { t = null; one(); }, TWICE); }; }

/** The compass: its needle points north. One press turns the view north; two look straight down, and two more look across the city again. */
export class Compass {
  private dial = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); el: HTMLButtonElement; private was = '';
  constructor(private rig: CameraRig) {
    const s = this.dial, p = (d: string, fill: string) => { const e = document.createElementNS(s.namespaceURI, 'path'); e.setAttribute('d', d); e.setAttribute('style', `fill:${fill};stroke:none`); s.append(e); };
    s.setAttribute('viewBox', '-20 -20 40 40'); s.setAttribute('aria-hidden', 'true'); p('M0-11 4.200 1.500H-4.200z', '#e8604c'); p('M0 14 4.200 1.500H-4.200z', '#f2eee5'); p('M-2.600-12.500V-18.500H-1.300L1.300-14.700V-18.500H2.600V-12.500H1.300L-1.300-16.300V-12.500z', '#f2eee5');
    this.el = h('button', { class: 'compass', onclick: presses(() => rig.look({ az: 0 }), () => rig.flip()) }, s as any);
  }
  tick() {
    const { az, tilt } = this.rig.pose, down = this.rig.overhead, now = `rotateX(${((89 - tilt) * 0.6).toFixed(0)}deg) rotate(${(-az).toFixed(1)}deg)`; if (now !== this.was) { this.was = now; this.dial.style.transform = now; }
    const say = `Click: north up (N)\nDouble-click: ${down ? '3D view' : 'straight down'} (V)`; if (this.el.title !== say) { this.el.title = say; this.el.setAttribute('aria-label', `Compass. Press for north up, twice for ${down ? 'the 3D view' : 'a view straight down'}`); }
  }
}
