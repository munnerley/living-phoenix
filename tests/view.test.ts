import { beforeAll, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { CameraRig } from '../web/src/engine/camera.ts';
import { bands } from '../web/src/live/closures.ts';
import { presses } from '../web/src/ui/compass.ts';

const rig = () => { const c = new CameraRig({ addEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) } as any, () => null, () => 0); c.resize(800, 600); return { c, run: () => { for (let i = 0; i < 180; i++) c.update(1 / 60); } }; };
beforeAll(() => { vi.stubGlobal('addEventListener', () => {}); });

describe('the compass', () => {
  it('turns the view north the short way, and leaves it where it is', () => { const { c, run } = rig(); c.snap({ x: 40, z: 50, az: 350, tilt: 40, dist: 900 }); c.look({ az: 0 }); expect(c.goal.az).toBe(360); run(); expect(c.pose).toMatchObject({ x: 40, z: 50 }); expect(c.pose.tilt).toBeCloseTo(40); c.snap({ az: -190 }); c.look({ az: 0 }); expect(c.goal.az).toBe(-360); });
  it('looks straight down, and back at the slant it had', () => { const { c, run } = rig(); c.snap({ az: 20, tilt: 33 }); expect(c.overhead).toBe(false); c.flip(); expect(c.overhead).toBe(true); run(); expect(c.pose.tilt).toBeCloseTo(89, 0); expect(c.pose.az).toBeCloseTo(20); c.flip(); run(); expect(c.pose.tilt).toBeCloseTo(33, 0); });
  it('has a slant to go to when the page opened straight down', () => { const { c } = rig(); c.snap({ tilt: 89 }); c.flip(); expect(c.goal.tilt).toBe(45); });
  it('does not end a ride or a follow', () => { const { c } = rig(); let lost = 0; c.onFollowLost = () => lost++; c.startFollow(() => new THREE.Vector3()); c.look({ az: 0 }); c.flip(); expect(c.follow).not.toBeNull(); expect(lost).toBe(0); });
  it('stops a flight under way at the view asked for', () => { const { c, run } = rig(); c.snap({ az: 90, tilt: 40 }); c.flyTo({ x: 500, az: 120 }, 3); c.look({ az: 0 }); run(); expect(Math.abs(c.pose.az % 360)).toBeCloseTo(0, 0); });
  it('tells one press from two', () => { vi.useFakeTimers(); const got: string[] = [], p = presses(() => got.push('one'), () => got.push('two')); p(); vi.advanceTimersByTime(400); p(); vi.advanceTimersByTime(100); p(); vi.advanceTimersByTime(900); p(); vi.advanceTimersByTime(400); expect(got).toEqual(['one', 'two', 'one']); vi.useRealTimers(); });
});

describe('closed and restricted streets', () => {
  const xz = (lat: number, lon: number): [number, number] => [lon, -lat], flat = () => 10;
  it('are bands along the street, two points at each step', () => { const b = bands([{ path: [[0, 0], [0, 100]], full: true }], xz, flat); expect(b.at.length / 3).toBe(6); expect(b.index.length).toBe(12); expect(b.at.slice(0, 3)).toEqual([0, 12.5, 0]); expect(b.way.slice(0, 2)).toEqual([1, 0]); expect(b.inf.filter((_, i) => i % 3 === 1)).toEqual([0, 0, 50, 50, 100, 100]); });
  it('go on counting around a corner, so that dashes do not start again', () => { const b = bands([{ path: [[0, 0], [0, 40], [30, 40]], full: false }], xz, flat); expect(b.inf.filter((_, i) => i % 3 === 1)).toEqual([0, 0, 40, 40, 40, 40, 70, 70]); });
  it('say whether there is a way through, and which is being read about', () => { const kind = (full: boolean, on: boolean) => bands([{ path: [[0, 0], [0, 9]], full, on }], xz, flat).inf[2]; expect([kind(false, false), kind(true, false), kind(false, true), kind(true, true)]).toEqual([0, 1, 2, 3]); });
  it('leave out what is no line', () => { for (const path of [null, [], [[0, 0]], [[0, 0], [0, 0]], [[0, 0], ['x', 3]], [null, [0, 1]]]) expect(bands([{ path: path as any, full: true }], xz, flat).index).toEqual([]); });
});
