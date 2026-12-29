import { inflateRawSync } from 'node:zlib';
import { csv } from '../../core/adapter.ts';

/** Just enough protobuf for GTFS-realtime: fields by number, each a list of varints, 32/64-bit values or byte slices. */
type Field = number | Buffer;
export function pb(buf: Buffer): Map<number, Field[]> {
  const out = new Map<number, Field[]>(); let i = 0;
  // ten bytes long means a negative number, whose exact value a double loses on the way
  const varint = () => {
    const from = i; let r = 0, m = 1, b; do { if (i >= buf.length) throw new Error('truncated protobuf'); b = buf[i++]; r += (b & 127) * m; m *= 128; } while (b & 128);
    if (i - from < 10) return r; let v = 0n; for (let k = i - 1; k >= from; k--) v = (v << 7n) | BigInt(buf[k] & 127); return Number(BigInt.asIntN(64, v));
  };
  while (i < buf.length) {
    const tag = varint(), no = Math.floor(tag / 8), wt = tag & 7; let v: Field;
    if (wt === 0) v = varint();
    else if (wt === 1) { v = buf.subarray(i, i + 8); i += 8; }
    else if (wt === 2) { const n = varint(); if (i + n > buf.length) throw new Error('truncated protobuf'); v = buf.subarray(i, i + n); i += n; }
    else if (wt === 5) { v = buf.readFloatLE(i); i += 4; }
    else throw new Error('bad protobuf wire type ' + wt);
    (out.get(no) ?? out.set(no, []).get(no)!).push(v);
  }
  return out;
}
const msg = (m: Map<number, Field[]> | undefined, n: number) => { const v = m?.get(n)?.[0]; return Buffer.isBuffer(v) ? pb(v) : undefined; };
const str = (m: Map<number, Field[]> | undefined, n: number) => { const v = m?.get(n)?.[0]; return Buffer.isBuffer(v) ? v.toString('utf8') : undefined; };
const num = (m: Map<number, Field[]> | undefined, n: number) => { const v = m?.get(n)?.[0]; return typeof v === 'number' ? v : undefined; };

export interface RtVehicle { id: string; label?: string; trip?: string; route?: string; lat: number; lon: number; bearing?: number; speed?: number; t?: number; status?: number; stop?: string; occupancy?: number }
/** GTFS-realtime VehiclePositions. */
export function vehiclePositions(buf: Buffer): { t?: number; vehicles: RtVehicle[] } {
  const feed = pb(buf), head = msg(feed, 1), vehicles: RtVehicle[] = [];
  for (const e of feed.get(2) ?? []) {
    if (!Buffer.isBuffer(e)) continue;
    const ent = pb(e), v = msg(ent, 4), pos = msg(v, 2), trip = msg(v, 1), desc = msg(v, 8);
    const lat = num(pos, 1), lon = num(pos, 2); if (lat == null || lon == null || (!lat && !lon)) continue;
    const t = num(v, 5);
    vehicles.push({
      id: str(desc, 1) ?? str(ent, 1) ?? '', label: str(desc, 2), trip: str(trip, 1), route: str(trip, 5), lat, lon, bearing: num(pos, 3), speed: num(pos, 5),
      t: t ? t * 1000 : undefined, status: num(v, 4), stop: str(v, 7), occupancy: num(v, 9),
    });
  }
  const t = num(head, 3);
  return { t: t ? t * 1000 : undefined, vehicles };
}

export interface RtStop { /** place in the trip, as the agency numbers it */ seq?: number; stop?: string; /** when it is expected there, epoch ms: the departure, or the arrival where that is all there is */ t?: number; /** seconds behind the timetable, less than 0 when ahead */ delay?: number; skipped?: boolean }
/** GTFS-realtime trip updates: the stops each trip is still to make (some agencies list those behind it too), by trip id. */
export function tripUpdates(buf: Buffer): Map<string, RtStop[]> {
  const out = new Map<string, RtStop[]>();
  for (const e of pb(buf).get(2) ?? []) {
    if (!Buffer.isBuffer(e)) continue;
    const u = msg(pb(e), 3), id = str(msg(u, 1), 1); if (!u || !id) continue;
    const stops: RtStop[] = [];
    for (const x of u.get(2) ?? []) {
      if (!Buffer.isBuffer(x)) continue;
      const s = pb(x), arr = msg(s, 2), dep = msg(s, 3), t = num(dep, 2) ?? num(arr, 2), rel = num(s, 5);
      stops.push({ seq: num(s, 1), stop: str(s, 4), t: t ? t * 1000 : undefined, delay: num(dep, 1) ?? num(arr, 1), ...(rel === 1 ? { skipped: true } : {}) });
    }
    if (stops.length) out.set(id, stops);
  }
  return out;
}

export interface RtAlert { id: string; /** when it holds, epoch ms; an open end is left out */ periods: { start?: number; end?: number }[]; routes: string[]; stops: string[]; effect?: number; severity?: number; title: string; text: string; url?: string }
/** GTFS-realtime service alerts, in the agency's own words (English where it writes in more than one language). */
export function serviceAlerts(buf: Buffer): { t?: number; alerts: RtAlert[] } {
  const feed = pb(buf), head = msg(feed, 1), alerts: RtAlert[] = [], many = (m: Map<number, Field[]> | undefined, n: number) => (m?.get(n) ?? []).filter((v) => Buffer.isBuffer(v)).map((v) => pb(v as Buffer));
  const said = (m: Map<number, Field[]> | undefined) => { const l = many(m, 1); return str(l.find((x) => /^en\b/i.test(str(x, 2) ?? '')) ?? l[0], 1)?.trim() ?? ''; };
  const ms = (v?: number) => (v ? v * 1000 : undefined), set = (l: (string | undefined)[]) => [...new Set(l.filter((x): x is string => !!x))];
  for (const ent of many(feed, 2)) {
    const a = msg(ent, 5), id = str(ent, 1); if (!a || !id) continue; const who = many(a, 5);
    alerts.push({ id, periods: many(a, 1).map((p) => ({ start: ms(num(p, 1)), end: ms(num(p, 2)) })), routes: set(who.map((w) => str(w, 2) ?? str(msg(w, 4), 5))), stops: set(who.map((w) => str(w, 5))), effect: num(a, 7), severity: num(a, 14), title: said(msg(a, 10)), text: said(msg(a, 11)), url: said(msg(a, 8)) || undefined });
  }
  const t = num(head, 3);
  return { t: t ? t * 1000 : undefined, alerts };
}

/** Read selected files from a GTFS zip (central directory, stored or deflated; no zip64). */
export function unzip(buf: Buffer, names: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  let e = buf.length - 22; while (e >= 0 && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a zip file');
  let p = buf.readUInt32LE(e + 16); const n = buf.readUInt16LE(e + 10);
  for (let k = 0; k < n && buf.readUInt32LE(p) === 0x02014b50; k++) {
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), off = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    if (names.includes(name)) {
      const data = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28), body = buf.subarray(data, data + size);
      out[name] = (method === 8 ? inflateRawSync(body, { maxOutputLength: 50e6 }) : body).toString('utf8');
    }
    p += 46 + nl + xl + cl;
  }
  return out;
}

export interface GtfsRoute { name: string; color?: string; /** route_short_name, the number or letter riders use */ short?: string; /** GTFS route_type */ type?: number }
export function gtfsRoutes(zip: Buffer): Record<string, GtfsRoute> {
  const f = unzip(zip, ['routes.txt']), out: Record<string, GtfsRoute> = {};
  for (const r of csv(f['routes.txt'] ?? '')) out[r.route_id] = { name: r.route_long_name || r.route_short_name, color: /^[0-9a-f]{6}$/i.test(r.route_color) ? '#' + r.route_color : undefined, short: r.route_short_name || undefined, type: r.route_type === '' || r.route_type == null ? undefined : +r.route_type };
  return out;
}
/** Where each stop is, and its name. */
export type GtfsStops = Record<string, { name: string; lat: number; lon: number }>;
export function gtfsStops(zip: Buffer): GtfsStops {
  const f = unzip(zip, ['stops.txt']), out: GtfsStops = {};
  for (const r of csv(f['stops.txt'] ?? '')) { const lat = parseFloat(r.stop_lat), lon = parseFloat(r.stop_lon); if (lat && lon) out[r.stop_id] = { name: r.stop_name, lat, lon }; }
  return out;
}
