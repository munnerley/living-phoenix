/** Off the main thread: reads the squares of road lines and the tiles of traffic, and finds the speed of the traffic on each piece of road. */
import { Flow, flowLines, reachOf, type FlowLine } from '../../../shared/flow.ts';
import { toX, toZ } from '../../../shared/geo.ts';
import { decodeTile } from '../engine/codec.ts';
import { ribbon, speeds, type Ribbon } from './ribbon.ts';

export type Ask = { t: 'square'; key: string; url: string; part: 'M' | 'S'; cx: number; cz: number } | { t: 'drop'; key: string } | { t: 'flow'; z: number; add: [x: number, y: number, body: ArrayBuffer][]; keep: string[] };
export type Told = { t: 'square'; key: string; error?: string; cx: number; cz: number; base: number; unit: number; r?: Pick<Ribbon, 'pos' | 'off' | 'kind' | 'index'>; flow?: Uint8Array } | { t: 'flow'; list: [string, Uint8Array][]; lines: number; known: number; pieces: number };

const post = postMessage as unknown as (m: Told, t?: Transferable[]) => void;
const squares = new Map<string, Pick<Ribbon, 'kind' | 'seg' | 'of' | 'at'>>(), tiles = new Map<string, FlowLine[]>(); let flow = new Flow([]);
onmessage = async (e: MessageEvent<Ask>) => {
  const m = e.data;
  if (m.t === 'drop') { squares.delete(m.key); return; }
  if (m.t === 'flow') {
    for (const [x, y, b] of m.add) try { tiles.set(`${m.z}/${x}/${y}`, flowLines(new Uint8Array(b), m.z, x, y, toX, toZ)); } catch { /* a tile that is broken is one that is missing */ }
    const keep = new Set(m.keep); for (const k of tiles.keys()) if (!keep.has(k)) tiles.delete(k);
    flow = new Flow([...tiles.values()].flat(), reachOf(m.z)); let known = 0, pieces = 0; const list: [string, Uint8Array][] = [];
    for (const [k, s] of squares) { const f = speeds(s, flow); list.push([k, f.data]); known += f.known; pieces += s.of.length; }
    post({ t: 'flow', list, lines: flow.size, known, pieces }, list.map((l) => l[1].buffer)); return;
  }
  let { cx, cz } = m;
  try {
    const res = await fetch(m.url); if (!res.ok) throw new Error(String(res.status)); const { head, s } = decodeTile(await res.arrayBuffer()), far = !!head.at, unit = far ? head.unit : 1 / 16; if (far) { cx = head.at[0]; cz = -head.at[1]; }
    const r = s[m.part + 'p'] ? ribbon(s[m.part + 'p'], s[m.part + 'n'], s[m.part + 'a'], cx, cz, unit, far ? 300 : m.part === 'S' ? 120 : 80, s[m.part + 'w']) : ribbon(new Int16Array(0), new Uint16Array(0), new Uint8Array(0), cx, cz, unit, 80);
    squares.set(m.key, { kind: r.kind.slice(), seg: r.seg, of: r.of, at: r.at }); const f = speeds(r, flow).data;
    post({ t: 'square', key: m.key, cx, cz, base: far ? 0 : head.base, unit, r: { pos: r.pos, off: r.off, kind: r.kind, index: r.index }, flow: f }, [r.pos.buffer, r.off.buffer, r.kind.buffer, r.index.buffer, f.buffer]);
  } catch (err) { post({ t: 'square', key: m.key, error: String(err), cx, cz, base: 0, unit: 1 }); }
};
