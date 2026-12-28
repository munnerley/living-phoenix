import { inflateSync } from 'node:zlib';

/**
 * Just enough of NetCDF-4 (HDF5) for the files that NOAA makes from its GOES satellites: numbers in one or two dimensions, whole or in
 * tiles, shuffled and deflated, with their scale and offset. Only the start of a file and the tiles asked for are read: half a megabyte of four.
 */
export type Read = (from: number, to: number) => Promise<Buffer>;
export interface Var { shape: number[]; tile: number[]; type: string; size: number; /** where the whole of it is, or its tiles */ at: number; tiled: boolean; filters: number[]; scale: number; offset: number; fill?: number }
const HEAD = 256 * 1024, NONE = 0xffffffffffffffffn;

export class NetCdf {
  private constructor(private head: Buffer, private read: Read) {}
  static async open(read: Read): Promise<NetCdf> { const b = await read(0, HEAD); if (b.length < 1000 || b.toString('latin1', 1, 4) !== 'HDF') throw new Error('not a NetCDF-4 file'); return new NetCdf(b, read); }
  private u(at: number, n: number): number { if (at < 0 || at + n > this.head.length) throw new Error('NetCDF: a part lies outside what was read'); if (n < 8) return this.head.readUIntLE(at, n); const v = this.head.readBigUInt64LE(at); return v === NONE ? -1 : Number(v); }

  /** The messages of an object's header: what it is, how large, where. */
  private messages(at: number): { type: number; at: number; size: number }[] {
    const f = this.u(at + 5, 1); let o = at + 6 + (f & 0x20 ? 16 : 0) + (f & 0x10 ? 4 : 0); const n = 1 << (f & 3), parts = [[o + n, o + n + this.u(o, n)]], out: { type: number; at: number; size: number }[] = [];
    for (let k = 0; k < parts.length && k < 40; k++) for (o = parts[k][0]; o + 4 <= parts[k][1]; ) {
      const type = this.u(o, 1), size = this.u(o + 1, 2), d = o + 4 + (f & 4 ? 2 : 0);
      if (type === 0x10) { const a = this.u(d, 8); parts.push([a + 4, a + this.u(d + 8, 8) - 4]); } else out.push({ type, at: d, size }); o = d + size;
    }
    return out;
  }
  /** A variable's header, by the link that carries its name. */
  private find(name: string): number {
    const key = Buffer.concat([Buffer.from([name.length]), Buffer.from(name)]);
    for (let i = this.head.indexOf(key); i >= 0; i = this.head.indexOf(key, i + 1)) { const o = i + key.length; if (o + 8 > this.head.length) break; const a = this.u(o, 8); if (a > 0 && a + 4 <= this.head.length && this.head.toString('latin1', a, a + 4) === 'OHDR') return a; }
    throw new Error('NetCDF: no ' + name);
  }
  private number(at: number, kind: number, size: number, signed: boolean): number { const b = this.head; return kind === 1 ? (size === 8 ? b.readDoubleLE(at) : b.readFloatLE(at)) : signed ? b.readIntLE(at, size) : b.readUIntLE(at, size); }
  /** An attribute message with the name asked for, as a number. */
  private value(at: number, name: string): number | undefined {
    if (this.u(at, 1) !== 3) return undefined; const nn = this.u(at + 2, 2), nt = this.u(at + 4, 2), ns = this.u(at + 6, 2); if (this.head.toString('latin1', at + 9, at + 9 + nn - 1) !== name) return undefined;
    const t = at + 9 + nn, kind = this.u(t, 1) & 15; return kind > 1 ? undefined : this.number(t + nt + ns, kind, this.u(t + 4, 4), !!(this.u(t + 1, 1) & 8));
  }
  /** The same where a variable has so many attributes that they are kept in a heap of their own. */
  private inHeap(heap: number, name: string): number | undefined {
    const h = this.head, key = Buffer.from(name + '\0'), first = this.u(heap + 112, 8), blocks: [number, number][] = [], rows = this.u(heap + 140, 2), width = this.u(heap + 110, 2), root = this.u(heap + 132, 8), bits = this.u(heap + 128, 2);
    if (!rows) blocks.push([root, first]); else for (let r = 0, o = root + 13 + Math.ceil(bits / 8); r < rows; r++) for (let c = 0; c < width; c++, o += 8) { const a = this.u(o, 8); if (a > 0) blocks.push([a, first * 2 ** Math.max(0, r - 1)]); }
    for (const [a, n] of blocks) for (let i = h.indexOf(key, a); i >= 0 && i < a + n; i = h.indexOf(key, i + 1)) { const v = i - 9 >= a ? this.value(i - 9, name) : undefined; if (v !== undefined) return v; }
    return undefined;
  }
  private attribute(ms: { type: number; at: number }[], name: string): number | undefined {
    for (const m of ms) if (m.type === 0x0c) { const v = this.value(m.at, name); if (v !== undefined) return v; }
    for (const m of ms) if (m.type === 0x15) { const f = this.u(m.at + 1, 1), a = this.u(m.at + 2 + (f & 1 ? 2 : 0), 8); if (a > 0) return this.inHeap(a, name); }
    return undefined;
  }
  attr(name: string, of: string): number | undefined { return this.attribute(this.messages(this.find(of)), name); }

  about(name: string): Var {
    const ms = this.messages(this.find(name)), v: Var = { shape: [], tile: [], type: '', size: 0, at: -1, tiled: false, filters: [], scale: 1, offset: 0 };
    for (const { type, at } of ms) {
      if (type === 1) for (let i = 0, n = this.u(at + 1, 1); i < n; i++) v.shape.push(this.u(at + 4 + i * 8, 8));
      else if (type === 3) { v.size = this.u(at + 4, 4); v.type = (this.u(at, 1) & 15) === 1 ? 'f' : this.u(at + 1, 1) & 8 ? 'i' : 'u'; }
      else if (type === 8) { if (this.u(at, 1) !== 3) throw new Error('NetCDF: unknown layout'); v.tiled = this.u(at + 1, 1) === 2; if (v.tiled) { const n = this.u(at + 2, 1) - 1; v.at = this.u(at + 3, 8); for (let i = 0; i < n; i++) v.tile.push(this.u(at + 11 + i * 4, 4)); } else v.at = this.u(at + 2, 8); }
      else if (type === 11) for (let i = 0, o = at + 2, n = this.u(at + 1, 1); i < n; i++) { v.filters.push(this.u(o, 2)); o += 6 + this.u(o + 4, 2) * 4; }
    }
    // the packed ones are kept as signed or unsigned regardless of what the type says: the attribute decides
    v.scale = this.attribute(ms, 'scale_factor') ?? 1; v.offset = this.attribute(ms, 'add_offset') ?? 0; v.fill = this.attribute(ms, '_FillValue'); return v;
  }

  /** The numbers as they are stored, in a window of rows and columns (a list is one row of its length). `unsigned` reads whole numbers so. */
  async raw(name: string, win?: [r0: number, c0: number, r1: number, c1: number], unsigned = false): Promise<{ v: Var; rows: number; cols: number; data: Float64Array }> {
    const v = this.about(name), [R, C] = v.shape.length === 2 ? v.shape : [1, v.shape[0] ?? 1], [r0, c0, r1, c1] = win ?? [0, 0, R, C], rows = Math.max(0, r1 - r0), cols = Math.max(0, c1 - c0), data = new Float64Array(rows * cols).fill(NaN); if (!rows || !cols || v.at < 0) return { v, rows, cols, data };
    const num = (b: Buffer, i: number) => v.type === 'f' ? (v.size === 8 ? b.readDoubleLE(i) : b.readFloatLE(i)) : v.type === 'i' && !unsigned ? b.readIntLE(i, v.size) : b.readUIntLE(i, v.size);
    const put = (b: Buffer, tr: number, tc: number, h: number, w: number) => { for (let r = Math.max(r0, tr); r < Math.min(r1, tr + h, R); r++) for (let c = Math.max(c0, tc); c < Math.min(c1, tc + w, C); c++) data[(r - r0) * cols + c - c0] = num(b, ((r - tr) * w + c - tc) * v.size); };
    if (!v.tiled) { put(await this.part(v.at, R * C * v.size), 0, 0, R, C); return { v, rows, cols, data }; }
    const [h, w] = v.shape.length === 2 ? v.tile : [1, v.tile[0]], n = v.shape.length + 1, want: { r: number; c: number; at: number; size: number }[] = [], walk = (at: number, deep = 0) => {
      if (this.head.toString('latin1', at, at + 4) !== 'TREE' || deep > 4) throw new Error('NetCDF: bad index'); const level = this.u(at + 5, 1), used = this.u(at + 6, 2), key = 8 + n * 8;
      for (let i = 0; i < used; i++) { const k = at + 24 + i * (key + 8), child = this.u(k + key, 8); if (level) { walk(child, deep + 1); continue; } const r = v.shape.length === 2 ? this.u(k + 8, 8) : 0, c = this.u(k + 8 + (v.shape.length - 1) * 8, 8); if (r < r1 && r + h > r0 && c < c1 && c + w > c0) want.push({ r, c, at: child, size: this.u(k, 4) }); }
    };
    walk(v.at);
    for (const t of want) {
      let b = await this.part(t.at, t.size);
      for (const f of [...v.filters].reverse()) { if (f === 1) b = inflateSync(b, { maxOutputLength: 32e6 }); else if (f === 2) { const m = b.length / v.size, o = Buffer.alloc(b.length); for (let i = 0; i < m; i++) for (let k = 0; k < v.size; k++) o[i * v.size + k] = b[k * m + i]; b = o; } else throw new Error('NetCDF: unknown filter ' + f); }
      put(b, t.r, t.c, h, w);
    }
    return { v, rows, cols, data };
  }
  /** The same with scale and offset applied, and NaN where there is no value. */
  async values(name: string, win?: [number, number, number, number], unsigned = false): Promise<{ rows: number; cols: number; data: Float64Array }> {
    const { v, rows, cols, data } = await this.raw(name, win, unsigned), none = v.fill === undefined ? undefined : unsigned && v.fill < 0 ? v.fill + 2 ** (8 * v.size) : v.fill;
    for (let i = 0; i < data.length; i++) data[i] = data[i] === none ? NaN : data[i] * v.scale + v.offset; return { rows, cols, data };
  }
  private async part(at: number, n: number): Promise<Buffer> { const b = at + n <= this.head.length ? this.head.subarray(at, at + n) : await this.read(at, at + n); if (b.length < n) throw new Error('NetCDF: the file is cut short'); return b; }
}
