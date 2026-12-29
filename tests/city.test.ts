import { describe, expect, it } from 'vitest';
import { Color, Matrix4 } from 'three';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { ADAPTER_DIRS, loadAdapters, loadRegistry, REGISTRY_DIRS, ROOT, tilesCity, tilesDir } from '../server/src/core/load.ts';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CENTER } from '../shared/model.ts';
import { check, CITY, ENGINE } from '../shared/city.ts';
import { phenology, sunMoon } from '../web/src/engine/sky.ts';
import { toLat, toLon, toX, toZ } from '../shared/geo.ts';
import { Fleet, Path, aircraftModel, onRails, skyY } from '../web/src/live/fleet.ts';
import { decodeHeight, decodeTile } from '../web/src/engine/codec.ts';
import { palette } from '../web/src/engine/ground.ts';
import { KINDS, LOOKS } from '../web/src/engine/trees.ts';
import { MODELS, modelOf, treeModel } from '../web/src/engine/treemodels.ts';
import { Landmarks } from '../web/src/engine/landmarks.ts';
import { LAYERS, layerOfEvent } from '../web/src/live/layers.ts';

describe('registry', async () => {
  const reg = loadRegistry(), ad = await loadAdapters();
  it('has unique ids and required fields', () => { expect(new Set(reg.map((r) => r.id)).size).toBe(reg.length); const bad = reg.filter((r) => !r.name || !r.provider || !r.license || !['live', 'near-real-time', 'scheduled', 'historical', 'static', 'simulated'].includes(r.class) || !['integrated', 'needs-key', 'baked', 'verified', 'restricted', 'unavailable', 'rejected'].includes(r.status)); expect(bad.map((r) => r.id)).toEqual([]); });
  it('describes every adapter', () => { const ids = new Set(reg.map((r) => r.id)); expect(ad.filter((a) => !ids.has(a.id)).map((a) => a.id)).toEqual([]); });
  it('never claims an integration that has no adapter', () => { const ids = new Set(ad.map((a) => a.id)); expect(reg.filter((r) => r.status === 'integrated' && !ids.has(r.id) && !ids.has((r.adapter ?? '').split(/[\s,\n]/)[0])).map((r) => r.id)).toEqual([]); });
  it('requires keys for everything marked needs-key', () => { expect(reg.filter((r) => r.status === 'needs-key').map((r) => r.id).filter((id) => { const a = ad.find((x) => x.id === id); return a && !a.requires?.length; })).toEqual([]); });
  it('polls no faster than every 4 seconds', () => expect(ad.filter((a) => a.poll && a.intervalMs < 4000).map((a) => a.id)).toEqual([]));
});

// The loader forgives: a feed file that fails to load, or a registry file that is not JSON, is logged and skipped so
// one bad file cannot stop a running city. Here nothing is forgiven, so such a file cannot be merged unnoticed.
describe('files', () => {
  const tsFiles = (d: string) => (existsSync(d) ? (readdirSync(d, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')).map((f) => join(d, f)) : []);
  it('loads every feed file', async () => {
    const bad: string[] = [];
    for (const d of ADAPTER_DIRS) for (const f of tsFiles(d)) { if (/(^|[\\/])_|\.test\.ts$/.test(f.slice(d.length))) continue; try { await import(pathToFileURL(f).href); } catch (e) { bad.push(`${f.slice(ROOT.length)}: ${(e as Error).message.split('\n')[0]}`); } }
    expect(bad).toEqual([]);
  });
  it('reads every registry file as JSON, a list of records', () => {
    const bad: string[] = [];
    for (const d of REGISTRY_DIRS) for (const f of existsSync(d) ? readdirSync(d).filter((x) => x.endsWith('.json')) : []) { try { const j = JSON.parse(readFileSync(join(d, f), 'utf8')); if (!f.startsWith('_') && !Array.isArray(j)) bad.push(`${f}: not a list`); } catch (e) { bad.push(`${f}: ${(e as Error).message}`); } }
    expect(bad).toEqual([]);
  });
  it('gives every feed of the city one name', async () => {
    const ids: string[] = [];
    for (const f of tsFiles(ADAPTER_DIRS[0])) { if (/(^|[\\/])_/.test(f.slice(ADAPTER_DIRS[0].length))) continue; const m = await import(pathToFileURL(f).href); for (const a of [m.default].flat().filter(Boolean)) ids.push(a.id); }
    expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
  });
  it('keeps the engine free of any one city: nothing in it imports from cities/', () => {
    const bad = ['server/src', 'shared', 'web/src'].flatMap((d) => tsFiles(join(ROOT, d))).filter((f) => /from\s+['"][^'"]*\/cities\//.test(readFileSync(f, 'utf8'))).map((f) => f.slice(ROOT.length));
    expect(bad).toEqual([]);
  });
  it('has a valid city file for every city in the repository', () => {
    const bad: string[] = [];
    for (const id of readdirSync(join(ROOT, 'cities'))) { const f = join(ROOT, 'cities', id, 'city.json'); if (!existsSync(f)) continue; try { check(JSON.parse(readFileSync(f, 'utf8')), id); } catch (e) { bad.push((e as Error).message); } }
    expect(bad).toEqual([]);
  });
  const cities = () => readdirSync(join(ROOT, 'cities')).filter((id) => existsSync(join(ROOT, 'cities', id, 'city.json'))).map((id) => JSON.parse(readFileSync(join(ROOT, 'cities', id, 'city.json'), 'utf8')));
  it('gives every city its own words: a title or description does not name another city here, and no two descriptions match', () => {
    const all = cities(), names = (o: any, c: any) => !c.name.toLowerCase().includes(o.name.toLowerCase()) && new RegExp(`\\b${o.name.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')}\\b`, 'i').test(`${c.title} ${c.description}`);
    expect(all.flatMap((c) => all.filter((o) => o.id !== c.id && names(o, c)).map((o) => `cities/${c.id}/city.json: the title or description names ${o.name}`))).toEqual([]);
    expect(all.filter((c) => all.some((o) => o.id !== c.id && o.description === c.description)).map((c) => c.id)).toEqual([]);
  });
  it('keeps a maker and a signup in a city folder, never in the engine', () => {
    const words = cities().flatMap((c) => [c.by?.name, c.by?.url, c.newsletter?.action]).filter(Boolean) as string[];
    const bad = ['server/src', 'shared', 'web/src'].flatMap((d) => tsFiles(join(ROOT, d))).concat(join(ROOT, 'web/index.html'), join(ROOT, 'web/vite.config.ts')).filter((f) => { const s = readFileSync(f, 'utf8'); return words.some((w) => s.includes(w)) || /buttondown/i.test(s); }).map((f) => f.slice(ROOT.length));
    expect(bad).toEqual([]);
  });
  it('refuses a signup or a credit it cannot use', () => {
    const base = JSON.parse(readFileSync(join(ROOT, 'cities/seattle/city.json'), 'utf8')), ok = (extra: object) => { try { check({ ...base, ...extra }, 'seattle'); return true; } catch { return false; } };
    expect(ok({})).toBe(true);
    expect(ok({ by: { name: 'A Maker', url: 'https://example.org' }, home: 'https://seattle.example.org', newsletter: { action: 'https://example.org/subscribe', label: 'News', tag: 'living-seattle', credit: ['Sent by Example', 'https://example.org'] }, credit: false })).toBe(true);
    expect(ok({ by: { url: 'https://example.org' } })).toBe(false);
    expect(ok({ by: { name: 'A Maker', url: 'javascript:alert(1)' } })).toBe(false);
    expect(ok({ newsletter: { action: 'http://example.org/subscribe', label: 'News' } })).toBe(false);
    expect(ok({ newsletter: { action: 'https://example.org/subscribe' } })).toBe(false);
    expect(ok({ home: 'boston.example.org' })).toBe(false);
    expect(ok({ credit: 'no' })).toBe(false);
  });
  it('takes the three kinds of seasons and no other', () => {
    const base = JSON.parse(readFileSync(join(ROOT, 'cities/seattle/city.json'), 'utf8')), ok = (seasons: unknown) => { try { check({ ...base, seasons }, 'seattle'); return true; } catch { return false; } };
    for (const s of [undefined, 'north', 'south', 'evergreen']) expect(ok(s)).toBe(true);
    for (const s of ['tropical', 'South', true, '']) expect(ok(s)).toBe(false);
  });
  it('takes desert ground and no other', () => {
    const base = JSON.parse(readFileSync(join(ROOT, 'cities/seattle/city.json'), 'utf8')), ok = (ground: unknown) => { try { check({ ...base, ground }, 'seattle'); return true; } catch { return false; } };
    for (const g of [undefined, 'desert']) expect(ok(g)).toBe(true);
    for (const g of ['Desert', 'sand', true, '']) expect(ok(g)).toBe(false);
  });
  it('lets a place inland say so, and takes nothing else for it', () => {
    const base = JSON.parse(readFileSync(join(ROOT, 'cities/seattle/city.json'), 'utf8')), ok = (coast: unknown) => { try { check({ ...base, coast }, 'seattle'); return true; } catch { return false; } };
    expect([undefined, false, true, 'no'].map(ok)).toEqual([true, true, false, false]);
  });
  it('may have layers start on or off, each said as true or false', () => {
    const base = JSON.parse(readFileSync(join(ROOT, 'cities/seattle/city.json'), 'utf8')), ok = (layers: unknown) => { try { check({ ...base, layers }, 'seattle'); return true; } catch { return false; } };
    expect([undefined, {}, { traffic: false }, { traffic: 'off' }, ['traffic'], null].map(ok)).toEqual([true, true, true, false, false, false]);
  });
  it('takes other colors for rail lines beside live traffic', () => {
    const base = JSON.parse(readFileSync(join(ROOT, 'cities/seattle/city.json'), 'utf8')), ok = (trafficRail: unknown) => { try { check({ ...base, trafficRail }, 'seattle'); return true; } catch { return false; } };
    expect([undefined, {}, { B: '#c060ff' }].map(ok)).toEqual([true, true, true]); expect([null, [], 'B', { B: 'purple' }, { B: 1 }].map(ok)).toEqual([false, false, false, false, false]);
  });
  it('dries open country in a desert, and only there', () => {
    const plain = palette(false), dry = palette(true), green = (c: string) => { const n = parseInt(c.slice(1), 16); return ((n >> 8) & 255) > (n >> 16); };
    expect(dry.map(([n]) => n)).toEqual(plain.map(([n]) => n));
    expect(dry.filter(([, c], i) => c !== plain[i][1]).map(([n]) => n)).toEqual(['rock', 'aerodrome', 'scrub', 'reserve', 'street', 'avenue', 'highway']);
    const light = (l: [string, string][], n: string) => parseInt(l.find((p) => p[0] === n)![1].slice(1, 3), 16); for (const n of ['street', 'avenue', 'highway']) expect(light(dry, n)).toBeLessThan(light(plain, n)); // on pale ground a road has to be darker to be seen
    for (const n of ['scrub', 'reserve']) { expect(green(plain.find((p) => p[0] === n)![1])).toBe(true); expect(green(dry.find((p) => p[0] === n)![1])).toBe(false); }
  });
  it('numbers the kinds of tree as the bake does', () => { const m = /^KINDS = \[(.*)\]$/m.exec(readFileSync(join(ROOT, 'tools/bake/fetch_trees.py'), 'utf8'))!; expect(m[1].split(', ').map((s) => s.replaceAll("'", ''))).toEqual(KINDS); });
  it('has a model for every kind and look of tree, by the same rule in the bake', () => {
    for (const k of KINDS) expect(MODELS[modelOf(KINDS.indexOf(k), 0)]).toBe(k === 'any' ? 'broadleaf' : k);
    for (const l of LOOKS.slice(1)) expect(MODELS[modelOf(6, LOOKS.indexOf(l))]).toBe(l);
    const py = readFileSync(join(ROOT, 'tools/bake/crowns.py'), 'utf8'); for (const n of ['GREEN', 'LIGHT', 'FULL']) expect(new RegExp(`\\b${n} = np\\.array\\(\\[([^\\]]*)\\]`).exec(py)![1].split(',')).toHaveLength(MODELS.length);
    expect(py).toContain('np.where(look > 0, 6 + look, np.where((kind == 0) | (kind == 6), 0, np.where(kind == 7, 6, kind)))');
  });
  it('has a tallest and a widest for every model of tree, and draws none taller than it was measured', () => {
    const py = readFileSync(join(ROOT, 'tools/bake/crowns.py'), 'utf8'), of = (n: string) => new RegExp(`\\b${n} = np\\.array\\(\\[([^\\]]*)\\]`).exec(py)![1].split(',').map(Number);
    for (const n of ['TALL', 'WIDE']) { expect(of(n)).toHaveLength(MODELS.length); expect(of(n).every((v) => v > 1 && v < 35)).toBe(true); }
    const short = /SHORT\[13\]=float\[13\]\(([^)]*)\)/.exec(readFileSync(join(ROOT, 'web/src/engine/treemodels.ts'), 'utf8'))![1].split(',').map(Number); expect(short).toHaveLength(MODELS.length); expect(short.every((v) => v > .5 && v <= 1)).toBe(true);
  });
  it('lists landmarks that have a model, a place inside the city and a believable size', () => {
    for (const c of readdirSync(join(ROOT, 'cities'))) {
      const dir = join(ROOT, 'cities', c); if (!existsSync(dir + '/landmarks.json')) continue; const l = JSON.parse(readFileSync(dir + '/landmarks.json', 'utf8')) as any[], b = JSON.parse(readFileSync(dir + '/city.json', 'utf8')).bounds;
      expect(new Set(l.map((m) => m.name)).size).toBe(l.length);
      for (const m of l) {
        expect(existsSync(`${dir}/landmarks/${m.model}.npz`), m.name).toBe(true); expect(m.scale).toHaveLength(3); for (const v of m.scale) { expect(Math.abs(v), m.name).toBeGreaterThan(.5); expect(Math.abs(v), m.name).toBeLessThan(1.5); }
        const [w, s, e, n] = Array.isArray(b) ? b : [b.west ?? b.w, b.south ?? b.s, b.east ?? b.e, b.north ?? b.n]; expect(m.at[0] > s && m.at[0] < n && m.at[1] > w && m.at[1] < e, m.name).toBe(true); if (m.state) { expect(m.state.open).toBeTruthy(); expect(m.state.close).toBeTruthy(); }
        for (const p of m.bend ?? []) expect(p, m.name).toHaveLength(4); for (const w of m.words ?? []) expect(w, m.name).toHaveLength(6); if (m.words) expect(m.scale[0] * m.scale[1], `${m.name}: only a mirrored model needs its words turned back`).toBeLessThan(0);
      }
    }
  });
  it('lists hospitals, schools, airfields, malls, churches, parks and golf courses that have a model and a place inside the city', () => {
    const file: Record<string, string> = { Hospital: 'hospitals', School: 'schools', 'Higher education': 'colleges', 'Early years': 'preschools', Specialist: 'specialist', Aviation: 'airfields', Retail: 'retail', Church: 'churches', Park: 'parks', Golf: 'golf' };
    for (const c of readdirSync(join(ROOT, 'cities'))) {
      const dir = join(ROOT, 'cities', c); if (!existsSync(dir + '/campuses.json')) continue; const l = JSON.parse(readFileSync(dir + '/campuses.json', 'utf8')) as any[], b = JSON.parse(readFileSync(dir + '/city.json', 'utf8')).bounds, [w, s, e, n] = Array.isArray(b) ? b : [b.west ?? b.w, b.south ?? b.s, b.east ?? b.e, b.north ?? b.n];
      expect(l.length).toBeGreaterThan(0); expect(new Set(l.map((m) => m.id)).size).toBe(l.length); expect(l.filter((m) => !file[m.kind] || !(m.at[0] > s && m.at[0] < n && m.at[1] > w && m.at[1] < e) || typeof m.name !== 'string' || /[;·]/.test(m.name)).map((m) => m.id)).toEqual([]);
      for (const k of new Set(l.map((m) => m.kind))) expect(existsSync(`${dir}/campuses/${file[k]}.npz`), k).toBe(true);
    }
  });
  it('numbers every runway for the way it lies, and keeps runways and helipads to a believable size', () => {
    for (const c of readdirSync(join(ROOT, 'cities'))) {
      const dir = join(ROOT, 'cities', c); if (!existsSync(dir + '/airfields.json')) continue; const f = JSON.parse(readFileSync(dir + '/airfields.json', 'utf8')) as any, b = JSON.parse(readFileSync(dir + '/city.json', 'utf8')).bounds, [w, s, e, n] = Array.isArray(b) ? b : [b.west ?? b.w, b.south ?? b.s, b.east ?? b.e, b.north ?? b.n];
      const inside = (p: number[]) => p[0] > s && p[0] < n && p[1] > w && p[1] < e; expect(f.runways.length).toBeGreaterThan(0); expect(f.pads.filter((p: any) => !inside(p.at) || !(p.r > 2 && p.r < 40))).toEqual([]);
      for (const r of f.runways) {
        expect(r.line.length).toBeGreaterThan(1); expect(r.line.every(inside), r.ref).toBe(true); if (r.width) { expect(r.width).toBeGreaterThan(2); expect(r.width).toBeLessThan(65); } if (!r.ref) continue;
        const [x, y] = r.ref.split('/').map((q: string) => parseInt(q, 10)), [p, q] = [r.line[0], r.line.at(-1)], way = Math.atan2((q[1] - p[1]) * Math.cos(p[0] * Math.PI / 180), q[0] - p[0]) * 180 / Math.PI;
        expect(Math.abs(x - y), r.ref).toBe(18); expect(Math.abs(((way - x * 10) % 180 + 270) % 180 - 90), `${r.ref} lies at ${way.toFixed()}`).toBeLessThan(25);  // the numbers go by the compass, up to twenty degrees from true north
      }
    }
  });
  it('holds the water behind a dam above its foot, and below the top of its crest', () => {
    for (const c of readdirSync(join(ROOT, 'cities'))) {
      const f = join(ROOT, 'cities', c, 'infrastructure.json'); if (!existsSync(f)) continue; for (const d of (JSON.parse(readFileSync(f, 'utf8')).places ?? []).filter((p: any) => p.crest)) { expect(d.crest.length, d.name).toBeGreaterThan(1); expect(d.holds, d.name).toBeGreaterThan(d.z); expect(d.holds - d.z, d.name).toBeLessThan(70); expect(d.back, d.name).toBeGreaterThan(0); }
    }
  });
  it('lists bridges, stations and rocks that have a model and a place inside the city', () => {
    for (const c of readdirSync(join(ROOT, 'cities'))) {
      const dir = join(ROOT, 'cities', c); if (!existsSync(dir + '/infrastructure.json')) continue; const l = JSON.parse(readFileSync(dir + '/infrastructure.json', 'utf8')), b = JSON.parse(readFileSync(dir + '/city.json', 'utf8')).bounds, [w, s, e, n] = Array.isArray(b) ? b : [b.west ?? b.w, b.south ?? b.s, b.east ?? b.e, b.north ?? b.n], all = [...l.bridges, ...l.interchanges, ...l.guideways, ...l.places];
      for (const m of all) { expect(m.name).toBeTruthy(); if (m.model) expect(existsSync(`${dir}/infrastructure/${m.model}.npz`), m.name).toBe(true); for (const v of m.scale ?? []) { expect(v, m.name).toBeGreaterThan(.3); expect(v, m.name).toBeLessThan(1.5); }
        for (const p of [...(m.at ? [m.at] : []), ...(m.line ?? []), ...(m.along ?? []), ...(m.box ? [m.box.slice(0, 2), m.box.slice(2)] : [])]) expect(p[0] > s && p[0] < n && p[1] > w && p[1] < e, m.name).toBe(true); }
      const names = all.filter((m: any) => !m.quiet).map((m: any) => m.name); expect(new Set(names).size).toBe(names.length); for (const m of l.places) if (m.quiet && m.rail === undefined) expect(m.model, m.name).toBeTruthy();
    }
  });
  it('opens and closes a building, and stops when it is there', () => {
    const l = new Landmarks(); l.know([{ n: 'Hall', x: 0, z: 0, open: 'Open', close: 'Close' }]); const s = l.states.get('Hall')!; expect(l.update(1)).toBe(false);
    const sec = { lp: new Int16Array(9), ln: new Uint8Array(12), lc: new Uint8Array(12), li: Uint32Array.from([0, 1, 2]) }, [m] = l.build([{ n: 'Hall', at: [1, 2, 3], v: [0, 3], i: [0, 3], top: 9, move: [[10, 0, 0]], secs: 4 }], sec, 100, 200); expect(m.position.toArray()).toEqual([101, 2, 203]);
    s.to = 1; expect(l.update(2)).toBe(true); expect(s.moves[1].x).toBeCloseTo(5); expect(s.moves[0].length()).toBe(0); l.update(9); expect(s.at).toBe(1); expect(s.moves[1].x).toBe(10); expect(l.update(1)).toBe(false);
    s.to = 0; l.update(9); expect(s.moves[1].x).toBe(0); l.update(1); expect(l.names.has('Hall')).toBe(true);
  });
  it('keeps every tree model whole and light enough to draw by the thousand', () => {
    for (const m of MODELS) {
      const [fine, plain] = [true, false].map((f) => treeModel(m, f)), n = (g: typeof fine) => g.getAttribute('position').count / 3; expect(n(fine)).toBeLessThan(900); expect(n(plain)).toBeLessThan(300);
      for (const g of [fine, plain]) for (const a of ['position', 'off', 'normal', 'part']) { const v = g.getAttribute(a); expect(v.count).toBe(g.getAttribute('position').count); expect((v.array as Float32Array).every(Number.isFinite)).toBe(true); }
    }
  });
  it('credits the engine and the list of cities by https addresses', () => { for (const u of [ENGINE.repo, ENGINE.world[1]]) expect(new URL(u).protocol).toBe('https:'); });
});

describe('sky', () => {
  it('knows the moon phase', () => { expect(sunMoon(Date.parse('2026-11-24T14:54:00Z')).illum).toBeGreaterThan(0.98); expect(sunMoon(Date.parse('2026-12-09T00:52:00Z')).illum).toBeLessThan(0.03); });
  // the northern values are the ones the calendar gave before a city could choose, to the last digit
  it('keeps the northern calendar as it was', () => {
    const at = (m: number, d: number) => phenology(Date.UTC(2026, m, d), 'north');
    expect(at(0, 15)).toEqual({ leaf: 0, autumn: 0, spring: 0, grass: 0 });
    expect(at(3, 25)).toEqual({ leaf: 0.12261962890625, autumn: 0, spring: 0.8819241982507289, grass: 0.8902910645226949 });
    expect(at(4, 10)).toEqual({ leaf: 0.76806640625, autumn: 0, spring: 0.8787704446453521, grass: 1 });
    expect(at(6, 1)).toEqual({ leaf: 1, autumn: 0, spring: 0, grass: 1 });
    expect(at(9, 20)).toEqual({ leaf: 1, autumn: 1, spring: 0, grass: 1 });
    expect(at(10, 15)).toEqual({ leaf: 0.3267860777529005, autumn: 1, spring: 0, grass: 0.7605125 });
    expect(at(11, 8)).toEqual({ leaf: 0, autumn: 1, spring: 0, grass: 0.16362656249999996 });
  });
  it('keeps an evergreen city green all year', () => { for (const m of [0, 3, 6, 9, 11]) expect(phenology(Date.UTC(2026, m, 8), 'evergreen')).toEqual({ leaf: 1, autumn: 0, spring: 0, grass: 1 }); });
  it('gives a southern city the northern calendar six months on', () => {
    expect(phenology(Date.UTC(2026, 0, 1), 'south')).toEqual(phenology(Date.UTC(2026, 6, 3), 'north'));
    expect(phenology(Date.UTC(2026, 3, 20), 'south')).toEqual(phenology(Date.UTC(2026, 9, 20), 'north'));
    expect(phenology(Date.UTC(2026, 0, 15), 'south').leaf).toBe(1); expect(phenology(Date.UTC(2026, 6, 15), 'south').leaf).toBe(0);
  });
});

describe('geometry', () => {
  it('round-trips coordinates', () => { const lon = CENTER.lon + 0.0553, lat = CENTER.lat + 0.0089; expect(toLon(toX(lon))).toBeCloseTo(lon, 9); expect(toLat(toZ(lat))).toBeCloseTo(lat, 9); expect(toX(CENTER.lon)).toBe(0); });
  it('projects onto a path and back', () => { const p = new Path(Float32Array.from([0, 0, 5, 0, 100, 0, 5, 1, 100, 100, 9, 0])); expect(p.len).toBe(200); const [s, d] = p.project(50, 4); expect(s).toBeCloseTo(50); expect(d).toBeCloseTo(4); const o = p.at(150, { x: 0, y: 0, z: 0, tx: 0, tz: 0, u: 0 }); expect([o.x, o.z, o.y]).toEqual([100, 50, 7]); });
  it('picks plausible aircraft', () => { expect(aircraftModel('B789')).toBe('wide'); expect(aircraftModel('A321')).toBe('narrow'); expect(aircraftModel('E75L')).toBe('regional'); expect(aircraftModel('', 'A7')).toBe('heli'); expect(skyY(200)).toBe(200); expect(skyY(10000)).toBeLessThan(2500); });
  it('gives every switchable event a layer', () => { expect(layerOfEvent({ kind: 'sports', source: 'x' } as any)?.id).toBe('sports'); expect(new Set(LAYERS.map((l) => l.id)).size).toBe(LAYERS.length); });
});

const city = tilesDir();
// only when tiles are installed, and only if they are this city's
describe('aircraft in the scene', () => {
  // Sky Harbor stands 346 m above the sea, and South Mountain about 800
  it('draws a low approach at its true height, however high the airport stands', () => {
    for (const field of [0, 5, 346, 1650]) for (const up of [20, 100, 249]) expect(skyY(field + up, field, field)).toBeCloseTo(field + up);
  });
  it('is never under the ground, and climbs whenever the aircraft does', () => {
    for (const g of [0, 300, 346, 450, 800]) { let last = -1; for (let alt = 0; alt < 12000; alt += 10) { const y = skyY(alt, g, 346); expect(y).toBeGreaterThan(g); expect(y).toBeGreaterThanOrEqual(last); last = y; } }
  });
  it('clears a mountain, and still brings cruising traffic down into the scene', () => {
    expect(skyY(1500, 800, 346)).toBeGreaterThanOrEqual(1050); expect(skyY(11000, 346, 346)).toBeLessThan(3000);
  });
  it('leaves no outgrown batch behind to cast shadows', () => {
    const en = { casters: [] as any[], scene: { add() {} } }, f = new Fleet(en as any), m = new Matrix4(), c = new Color(), b = (f as any).b('narrow', false);
    for (let i = 0; i < 300; i++) b.add(m, c, 0, 0); b.flush();
    expect(b.mesh.count).toBe(300); expect(en.casters.length).toBe(1); expect(en.casters[0] === b.mesh).toBe(true); expect(b.mesh.parent).toBeTruthy();
  });
});

describe.skipIf(!existsSync(city + '/meta.json') || tilesCity() !== CITY.id)('baked city', () => {
  const meta = existsSync(city + '/meta.json') ? JSON.parse(readFileSync(city + '/meta.json', 'utf8')) : null;
  it('lists only tiles that exist', () => { for (const k of ['g', 'b', 'm', 't', 'f', 'l']) { const have = new Set(readdirSync(`${city}/${k}`)); expect(meta.tiles[k].filter(([x, y]: number[]) => !have.has(`${x}_${y}.bin.gz`))).toEqual([]); } });
  it('holds every landmark whole, with the parts that move', () => {
    const list = join(ROOT, 'cities', CITY.id, 'landmarks.json'); if (!meta.marks || !existsSync(list)) return; const l = JSON.parse(readFileSync(list, 'utf8')) as any[], found = new Map<string, any>();
    for (const m of l) { const f = `${city}/b/${Math.floor(toX(m.at[1]) / 1000)}_${Math.floor(-toZ(m.at[0]) / 1000)}.bin.gz`; const z = gunzipSync(readFileSync(f)), { head, s } = decodeTile(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer);
      for (const k of head.marks ?? []) { if (k.of) continue; if (k.n !== 'Boarding bridges') found.set(k.n, k);  // those are in stands.json
        for (let i = k.v[0] * 3; i < (k.v[0] + k.v[1]) * 3; i += 3) if (Math.abs(s.lp[i]) >= 32767 || Math.abs(s.lp[i + 2]) >= 32767) throw new Error(`${k.n} is cut off at the edge of its tile`);
        expect(s.lp.length).toBeGreaterThanOrEqual((k.v[0] + k.v[1]) * 3); let top = 0, part = 0; for (let i = k.i[0]; i < k.i[0] + k.i[1]; i++) top = Math.max(top, s.li[i]); for (let i = k.v[0]; i < k.v[0] + k.v[1]; i++) part = Math.max(part, s.ln[i * 4 + 3]); expect(top, k.n).toBe(k.v[1] - 1); expect(part, k.n).toBe(k.move?.length ?? 0); expect(part).toBeLessThanOrEqual(8); } }
    expect([...found.keys()].sort()).toEqual(l.map((m) => m.name).sort()); expect(meta.marks.map((m: any) => m.n).sort()).toEqual(l.filter((m) => m.state).map((m) => m.name).sort());
  });
  it('holds every bridge, station and rock it lists, with something to click on', () => {
    const list = join(ROOT, 'cities', CITY.id, 'infrastructure.json'); if (!meta.infrastructure || !existsSync(list)) return; const l = JSON.parse(readFileSync(list, 'utf8')), all = [...l.bridges, ...l.interchanges, ...l.guideways, ...l.places].filter((m: any) => !m.quiet), drawn = new Set<string>(), click = new Set<string>();
    for (const [x, y] of meta.infrastructure) { const z = gunzipSync(readFileSync(`${city}/b/${x}_${y}.bin.gz`)), { head, s } = decodeTile(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer), k = (head.marks ?? []).filter((m: any) => m.of && !m.site); expect(k).toHaveLength(1); expect(s.lp.length).toBeGreaterThanOrEqual((k[0].v[0] + k[0].v[1]) * 3); for (const n of k[0].of) drawn.add(n); for (const n of Object.values(head.names ?? {}) as string[]) click.add(n); }
    const want = [...new Set(all.map((m: any) => m.name))].sort(); expect(want.filter((n) => !drawn.has(n as string))).toEqual([]); expect(want.filter((n) => !click.has(n as string))).toEqual([]);
  });
  it('says of the roads how busy they are, where the city has counts', () => {
    if (!CITY.traffic) return; const busy: number[] = [], silent: string[] = []; let cars = 0, roads = 0, crossings = 0;
    for (const [x, y] of meta.tiles.g.filter((_: any, i: number) => i % 200 === 0)) {
      const z = gunzipSync(readFileSync(`${city}/g/${x}_${y}.bin.gz`)), { s } = decodeTile(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer); let mute = 0, road = false, bare = false;
      for (const a of [s.oa, s.sa]) for (let i = 0; i < (a?.length ?? 0); i += 4) { if (a[i] >= 64) { cars++; road = true; busy.push(Math.floor((a[i] - 64) / 3) + 1); } else if (a[i] >= 30 && a[i] <= 32) { if (a[i + 3] === 255) bare = true; else mute++; } }  // 255: the bare middle of a crossing, where no car is drawn
      if (mute) silent.push(`${x}_${y}: ${mute}`); roads += +road; crossings += +bare;
    }
    expect(silent).toEqual([]); if (JSON.parse(readFileSync(join(ROOT, 'cities', CITY.id, 'bake.json'), 'utf8')).junctions) expect(crossings, 'tiles where streets meet as one').toBeGreaterThan(roads / 2); expect(cars).toBeGreaterThan(1000); expect(new Set(busy).size).toBeGreaterThan(10); expect(Math.max(...busy)).toBeLessThanOrEqual(64);
  });
  it('stands hospitals, schools, churches and what is in the parks where they are, with something to click on', () => {
    const list = join(ROOT, 'cities', CITY.id, 'campuses.json'); if (!meta.mats.includes('court') || !existsSync(list)) return; const have = new Set(readdirSync(`${city}/b`)), seen = new Map<string, Set<string>>();
    const names = (x: number, y: number) => {
      const f = `${x}_${y}.bin.gz`; let s = seen.get(f); if (s || !have.has(f)) return s ?? new Set<string>(); const z = gunzipSync(readFileSync(`${city}/b/${f}`)), { head } = decodeTile(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer), click = new Set(Object.values(head.names ?? {}) as string[]);
      s = new Set<string>((head.marks ?? []).filter((m: any) => m.site).flatMap((m: any) => m.of).filter((n: string) => click.has(n))); seen.set(f, s); return s;
    };
    const l = (JSON.parse(readFileSync(list, 'utf8')) as any[]).filter((m, i) => m.name && m.stands !== 0 && (m.kind === 'Hospital' || i % 6 === 0)), lost = l.filter((m) => { const x = Math.floor(toX(m.at[1]) / 1000), y = Math.floor(-toZ(m.at[0]) / 1000); for (let r = 0; r <= (m.kind === 'Park' || m.kind === 'Golf' ? 8 : 1); r++) for (let a = -r; a <= r; a++) for (let b = -r; b <= r; b++) if (Math.max(Math.abs(a), Math.abs(b)) === r) for (const n of names(x + a, y + b)) if (n.includes(m.name) || m.name.includes(n)) return false; return true; });  // the buildings of a mountain park may be far from its middle
    expect(lost.map((m) => m.name)).toEqual([]);
  }, 60000);
  it('cuts nothing off where the numbers of a tile end', () => {  // the bake keeps a place as its offset from the tile's middle, in 16 bits: a road or a bridge that reached further was cut off there
    const cut: string[] = [], at = (v: Int16Array | undefined, step: number) => { for (let i = 0; i < (v?.length ?? 0); i += step) if (Math.abs(v![i]) >= 32767 || Math.abs(v![i + 2]) >= 32767) return true; return false; };
    const read = (k: string, x: number, y: number) => { const z = gunzipSync(readFileSync(`${city}/${k}/${x}_${y}.bin.gz`)); return decodeTile(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer).s; };
    for (const [x, y] of meta.tiles.g) { const s = read('g', x, y); if (at(s.sp, 4) || at(s.op, 4)) cut.push(`g ${x}_${y}`); }
    for (const [x, y] of meta.infrastructure ?? []) if (at(read('b', x, y).lp, 3)) cut.push(`b ${x}_${y}`);
    expect(cut).toEqual([]);
  }, 60000);
  it('draws a field as grass though the maps call it a running track', () => {  // the recreation field south of Creativity Commons in Tempe was brick red around its pitches
    if (CITY.id !== 'phoenix') return; const z = gunzipSync(readFileSync(`${city}/g/13_-4.bin.gz`)), { s } = decodeTile(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer);
    const on = (x: number, southing: number) => { let top = -1; const a = (x - 13500) * 16, b = (southing - 3500) * 16; for (let i = 0; i < s.oi.length; i += 3) { const [p, q, r] = [0, 1, 2].map((k) => s.oi[i + k] * 4), side = (u: number, v: number) => (s.op[v] - s.op[u]) * (b - s.op[u + 2]) - (s.op[v + 2] - s.op[u + 2]) * (a - s.op[u]), e = [side(p, q), side(q, r), side(r, p)]; if (e.some((v) => v) && (e.every((v) => v >= 0) || e.every((v) => v <= 0))) top = s.oa[p]; } return meta.mats[top]; };
    expect([[13165, 3520], [13225, 3452], [13320, 3508], [13207, 3521]].map(([x, q]) => on(x, q))).toEqual(['grass', 'grass', 'grass', 'grass']);
  });
  it('decodes tiles into geometry inside their own bounds', () => { const z = gunzipSync(readFileSync(city + '/b/0_0.bin.gz')), { s } = decodeTile(z.buffer.slice(z.byteOffset, z.byteOffset + z.byteLength) as ArrayBuffer); let far = 0; for (let i = 0; i < s.p.length; i += 4) far = Math.max(far, Math.abs(s.p[i] / 16)); expect(far).toBeGreaterThan(450); expect(far).toBeLessThan(1200); expect(Math.max(...Array.from(s.i.subarray(0, 3000) as Uint16Array))).toBeLessThan(s.p.length / 4); });
});

describe('renderer portability', () => {
  const dir = ROOT + 'web/src/', src = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts')).map((f) => readFileSync(dir + f, 'utf8')).join('\n');
  it('avoids shader features that Direct3D emulates slowly or inexactly', () => { expect(src).not.toMatch(/flat varying/); expect(src).not.toMatch(/exp2\(/); });
  it('keeps the default display mode free of extra passes', async () => { const { MODES } = await import('../web/src/engine/modes.ts'); expect(MODES.default).toEqual({ id: 'default', edges: null, overlay: false, mono: false }); for (const [id, m] of Object.entries(MODES)) { expect(m.id).toBe(id); if (m.edges) { for (const c of [...m.edges.line, ...m.edges.back]) { expect(c).toBeGreaterThanOrEqual(0); expect(c).toBeLessThanOrEqual(1); } expect(m.edges.keep).toBeLessThan(1); } } });
  it('orders quality tiers sensibly', async () => { const { SETTINGS, TIERS } = await import('../web/src/engine/device.ts'); for (let i = 1; i < TIERS.length; i++) { const a = SETTINGS[TIERS[i - 1]], b = SETTINGS[TIERS[i]]; expect(b.maxPx).toBeGreaterThan(a.maxPx); expect(b.city).toBeGreaterThan(a.city); expect(b.budget).toBeGreaterThan(a.budget); } expect(SETTINGS.high.refl && SETTINGS.high.ao).toBe(true); });
});

describe('trains on their tracks', () => {
  // two tracks 4 m apart, as they are baked: each drawn the way its trains run. East on the south one, west on the north one.
  const track = (z: number, west = false) => { const p: number[] = []; for (let i = 0; i <= 40; i++) p.push(west ? 1000 - i * 25 : i * 25, z, 5, 0); return new Path(Float32Array.from(p)); }, east = track(0), west = track(-4, true), both = [east, west];
  it('takes the track that runs the way the train is heading, wherever its satellite fix lands', () => {
    for (const z of [-30, -4, -2, 0, 12]) { expect(onRails(both, 300, z, 90)?.path).toBe(east); expect(onRails(both, 300, z, 271)?.path).toBe(west); }
    const e = onRails(both, 300, -4, 88)!, w = onRails(both, 300, 0, 268)!; expect(e.s).toBeCloseTo(300); expect(w.s).toBeCloseTo(700); expect([e.sgn, w.sgn]).toEqual([1, 1]);
  });
  it('changes over when a train turns back at the end of the line, and not for a slip of its compass', () => {
    expect(onRails(both, 300, 0, 270, east, 300)?.path).toBe(west); expect(onRails(both, 300, -3, 160, east, 300)?.path).toBe(east); expect(onRails(both, 300, -3, undefined, east, 300)?.path).toBe(east);
  });
  it('runs back along a line that has only one, and leaves alone what is far from any', () => { const w = onRails([east], 300, 3, 270)!; expect(w.path).toBe(east); expect(w.sgn).toBe(-1); expect(onRails(both, 300, 131, 90)).toBeUndefined(); });
});
