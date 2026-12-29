import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { CameraRig } from '../web/src/engine/camera.ts';
import { Movements } from '../server/src/adapters/air/_movements.ts';
import { flightTime, roundTime, timeLeft } from '../shared/flight.ts';
import { picture } from '../server/src/adapters/science/wildlife.ts';

/** Just enough of an element for the camera: it keeps the handlers so a test can call them. */
function rig() {
  const on: Record<string, (e: any) => void> = {}, el: any = { addEventListener: (k: string, f: any) => { on[k] = f; }, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) };
  const flat = (r: THREE.Ray, o = new THREE.Vector3()) => (r.direction.y >= 0 ? null : r.at(-r.origin.y / r.direction.y, o)), c = new CameraRig(el, flat, () => 0); c.resize(800, 600);
  const at = { x: 0, z: 0 }, run = (s = 2) => { for (let i = 0; i < s * 60; i++) c.update(1 / 60); }, ev = (x: number, y: number, o = {}) => ({ clientX: x, clientY: y, pointerId: 1, button: 0, preventDefault() {}, ...o });
  const drag = (x: number, y: number, o = {}) => { on.pointerdown(ev(400, 300, o)); for (let i = 1; i <= 10; i++) on.pointermove(ev(400 + (x * i) / 10, 300 + (y * i) / 10, o)); on.pointerup(ev(400 + x, 300 + y, o)); };
  return { c, on, at, run, ev, drag, go: (hold: boolean) => { c.startFollow(() => new THREE.Vector3(at.x, 0, at.z), hold); c.goal.dist = 240; c.goal.tilt = 38; c.goal.az = 0; run(3); } };
}
beforeAll(() => { vi.stubGlobal('addEventListener', () => {}); });

describe('riding along', () => {
  it('goes on through a pan, and keeps the view as far aside as it was moved', () => {
    const { c, at, run, drag, go } = rig(); go(true); drag(-120, 0); run(); expect(c.follow).not.toBeNull(); const aside = c.pose.x; expect(aside).toBeGreaterThan(5);
    at.x = 5000; at.z = -900; run(4); expect(c.pose.x - 5000).toBeCloseTo(aside, 0); expect(c.pose.z + 900).toBeCloseTo(0, 0);
  });
  it('goes on through a turn, a zoom and a pinch, and counts how far it was turned', () => {
    const { c, on, ev, run, drag, go } = rig(); go(true); drag(100, 0, { button: 2 }); expect(c.turned).toBeCloseTo(-28, 0); on.wheel(ev(400, 300, { deltaY: -400, deltaMode: 0 })); run(); expect(c.pose.dist).toBeLessThan(200);
    on.pointerdown(ev(300, 300)); on.pointerdown(ev(500, 300, { pointerId: 2 })); on.pointermove(ev(550, 300, { pointerId: 2 })); expect(c.follow).not.toBeNull();
  });
  it('turns the view aside with the vehicle, so what is seen beside it stays beside it', () => { const { c, run, drag, go } = rig(); go(true); drag(-120, 0); run(); const r = c.pose.x; c.goal.az = 90; run(3); expect(c.pose.z).toBeCloseTo(r, 0); expect(c.pose.x).toBeCloseTo(0, 0); });
  it('a plain follow still lets go when the map is dragged', () => { const { c, drag, go } = rig(); let lost = 0; c.onFollowLost = () => lost++; go(false); drag(-120, 0); expect(c.follow).toBeNull(); expect(lost).toBe(1); });
  it('a new follow starts straight behind', () => { const { c, run, drag, go } = rig(); go(true); drag(-120, 0); go(true); run(); expect(c.pose.x).toBeCloseTo(0, 0); expect(c.turned).toBe(0); });
});

describe('takeoffs and landings, from the track', () => {
  const S = 1000, T = 1.8e12;
  it('sees the change between ground and air', () => { const m = new Movements(); m.see('a', T, true, 900); expect(m.see('a', T + 20 * S, false, 2500).off).toBe(T + 20 * S); m.see('b', T, false, 3000, 'arr'); const b = m.see('b', T + 10 * S, true, 800); expect(b.on).toBe(T + 10 * S); expect(b.off).toBeUndefined(); });
  it('takes the first climb where the runway is out of reach, and keeps that time', () => { const m = new Movements(); m.see('a', T, false, 4000, 'dep'); m.see('a', T + 5 * S, false, 4600, 'dep'); expect(m.see('a', T + 400 * S, false, 40000).off).toBe(T); });
  it('says nothing of a plane passing over, one long unseen, or a landing elsewhere', () => { const m = new Movements(); m.see('a', T, false, 9000); expect(m.see('a', T + S, false, 8000)).toMatchObject({ off: undefined, on: undefined }); expect(m.see('a', T + 3600 * S, true, 500).on).toBeUndefined(); m.see('c', T, false, 30000); expect(m.see('c', T + S, true, 30000).on).toBeUndefined(); });
  it('forgets after some hours', () => { const m = new Movements(); m.see('a', T, false, 4000, 'dep'); m.tidy(T + 7 * 3600 * S); expect(m.see('a', T + 7 * 3600 * S, false, 90000).off).toBeUndefined(); });
});

describe('estimated flight times', () => {
  const MIN = 60e3;
  it('are near those of real flights: about an hour to Los Angeles, two and a half to Chicago', () => { expect(flightTime(595e3) / MIN).toBeGreaterThan(45); expect(flightTime(595e3) / MIN).toBeLessThan(75); expect(flightTime(2315e3) / MIN).toBeGreaterThan(155); expect(flightTime(2315e3) / MIN).toBeLessThan(200); });
  it('fall to nothing at the runway and never go below it', () => { expect(timeLeft(0, 70)).toBe(0); expect(timeLeft(5000, 70)).toBeLessThan(1.3 * MIN); expect(timeLeft(5000, 0)).toBeLessThan(1.3 * MIN); });
  it('are given to five minutes, or ten when hours away', () => { const n = 1.8e12; expect(roundTime(n + 7 * MIN, n) % (5 * MIN)).toBe(0); expect(roundTime(n + 200 * MIN, n) % (10 * MIN)).toBe(0); });
});

describe('a picture of wildlife', () => {
  const own = (c: string | null) => ({ photos: [{ url: 'https://x.org/photos/1/square.jpg', license_code: c }], taxon: { default_photo: { medium_url: 'https://x.org/photos/2/medium.jpg', license_code: 'cc-by-nc', attribution: '(c) A. Maker, some rights reserved (CC BY-NC)' } } });
  it('is the sighting’s own where its license allows, with no name beside the place', () => { const p = picture(own('cc-by-nc'))!; expect(p).toMatchObject({ image: 'https://x.org/photos/1/medium.jpg', imageOf: 'sighting' }); expect(p.attribution).toContain('CC BY-NC'); expect(p.attribution).not.toContain('Maker,'); expect(picture(own('cc0'))!.attribution).toContain('CC0'); });
  it('is the species’ when all rights are reserved, and says so', () => { const p = picture(own(null))!; expect(p.imageOf).toBe('species'); expect(p.attribution).toContain('not of this sighting'); expect(p.attribution).toContain('A. Maker'); });
  it('is left out when neither may be shown', () => { expect(picture({ photos: [], taxon: null })).toBeUndefined(); expect(picture(undefined)).toBeUndefined(); expect(picture({ photos: [{ license_code: 'cc-by', url: 'javascript:1' }] })).toBeUndefined(); });
});
