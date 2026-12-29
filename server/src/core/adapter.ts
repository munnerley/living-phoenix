import type { CityEvent, Entity, EnvReading, Basis } from '../../../shared/model.ts';
import { CITY } from '../../../shared/city.ts';

export interface FetchOpts {
  headers?: Record<string, string>;
  method?: string;
  body?: string;
  /** default 20000 */
  timeoutMs?: number;
  /** default 30 MB */
  maxBytes?: number;
}

export interface AdapterContext {
  /** Fetchers add a generic UA, timeouts, size caps, gzip and conditional requests.
   *  On HTTP 304 they transparently return the previous parsed body. Non-2xx throws HttpError
   *  (429/503 Retry-After is honoured by the scheduler). */
  json<T = any>(url: string, opts?: FetchOpts): Promise<T>;
  text(url: string, opts?: FetchOpts): Promise<string>;
  buffer(url: string, opts?: FetchOpts): Promise<Buffer>;

  /** Replace this adapter's entities (within `scope`, default '') with exactly this list. */
  setEntities(list: Entity[], scope?: string): void;
  /** Add or update without removing others. Pair with `expires`. For streams. */
  upsertEntities(list: Entity[]): void;
  /** Replace this adapter's events (within `scope`) with exactly this list. */
  setEvents(list: CityEvent[], scope?: string): void;
  upsertEvents(list: CityEvent[]): void;
  /** City-wide value that shapes the world, e.g. env('weather', {...}) */
  env(key: string, value: unknown, t?: number, basis?: Basis): void;
  getEnv(key: string): EnvReading | undefined;

  /** Small persistent per-adapter KV (SQLite), e.g. geocode or route caches. */
  cacheGet<T = any>(key: string): T | undefined;
  cacheSet(key: string, value: unknown, ttlMs?: number): void;

  /** Server-side secret from the environment. Only names listed in `requires`/`optional`. */
  secret(name: string): string | undefined;
  /** Call when a stream receives data so health stays fresh. */
  alive(): void;
  log(msg: string): void;
  signal: AbortSignal;
}

/** A vehicle's way along its trip, for the panel. Times are the agency's own predictions. */
export interface TripView {
  /** when the agency's predictions were fetched, epoch ms */ t: number;
  /** the next stop's place in the trip, and how many stops the trip has; left out when the agency does not number them one by one */ at?: number; of?: number;
  /** seconds behind the timetable at the next stop, less than 0 when ahead */ delay?: number;
  /** the stops ahead, the next one first */ stops: { name: string; t?: number }[];
}

export interface Adapter {
  /** Must equal the id of a record in a registry file: registry/*.json here, or the city's own */
  id: string;
  /** poll period; streams use it as the staleness yardstick */
  intervalMs: number;
  /** env vars without which the adapter stays dormant */
  requires?: string[];
  optional?: string[];
  /** Periodic pull. Throw on failure; the scheduler backs off exponentially. */
  poll?(ctx: AdapterContext): Promise<void>;
  /** Long-lived connection. Resolve/throw when it ends; the scheduler reconnects with backoff. */
  stream?(ctx: AdapterContext): Promise<void>;
  /** What is known of one vehicle's trip, asked for when a visitor selects it (/api/trip). */
  trip?(ctx: AdapterContext, vehicle: Entity): Promise<TripView | null>;
  /** considered stale after this long without success; default 4 × intervalMs */
  staleAfterMs?: number;
}

/** Use in each adapter file: `export default defineAdapter({...})` (an array is fine too). */
export const defineAdapter = <T extends Adapter | Adapter[]>(a: T): T => a;

export class HttpError extends Error {
  constructor(public status: number, public url: string, public retryAfterMs?: number, body = '') {
    super(`HTTP ${status} ${new URL(url).host}${body ? ': ' + body.slice(0, 160) : ''}`);
  }
}

// ---- helpers adapters share --------------------------------------------------------------

export const MPS_PER_KNOT = 0.514444;
export const FT = 0.3048;

/** Parse many timestamp shapes to epoch ms; NaN-safe (returns undefined). */
export function ts(v: unknown): number | undefined {
  if (v == null || v === '') return undefined;
  if (typeof v === 'number') return v > 1e12 ? v : v * 1000;
  const n = Date.parse(String(v));
  return Number.isFinite(n) ? n : undefined;
}

/** Epoch ms for a wall-clock time in the city's own zone ("2026-11-30 19:05" / "2026-11-30T19:05:00"). */
export function localTime(s: string): number | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s.trim());
  if (!m) return undefined;
  const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  let guess = utc;
  for (let i = 0; i < 2; i++) guess = utc - localOffsetMs(guess);
  return guess;
}
const fmt = new Intl.DateTimeFormat('en-US', {
  timeZone: CITY.tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
});
export function localOffsetMs(t: number): number {
  const p: Record<string, string> = {};
  for (const { type, value } of fmt.formatToParts(new Date(t))) p[type] = value;
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(t / 1000) * 1000;
}
/** YYYY-MM-DD in the city. */
export function localDate(t = Date.now()): string {
  return new Date(t + localOffsetMs(t)).toISOString().slice(0, 10);
}

/** Strip tags/entities and collapse whitespace. */
export function plain(html: unknown, max = 400): string {
  const s = String(html ?? '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;|&rsquo;|&#8217;/g, '’').replace(/&ndash;|&#8211;/g, '–').replace(/&mdash;|&#8212;/g, '—')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(+n, 0x10ffff))).replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

/** Remove things that look like personal data from free text written by the public. */
export function redact(s: string): string {
  return s
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '[phone]')
    .replace(/\b(?:MA\s+)?(?:licen[cs]e\s+plate|plate|registration|reg\.?)\s*(?:#|no\.?|number|:)\s*:?\s*[A-Z0-9]{4,8}\b/gi, '[plate]');
}

/** Minimal RFC-4180 CSV → objects. */
export function csv(text: string): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = [], f = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n') { row.push(f.endsWith('\r') ? f.slice(0, -1) : f); rows.push(row); row = []; f = ''; }
    else f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift()?.map((h) => h.trim().replace(/^﻿/, '')) ?? [];
  return rows.filter((r) => r.length > 1 || r[0]).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

/** Tiny tolerant XML helpers for feeds: every <tag ...>inner</tag> at any depth. */
export function xmlAll(xml: string, tag: string): { attrs: Record<string, string>; inner: string }[] {
  const re = new RegExp(`<${tag}(\\s[^>]*?)?(?:/>|>([\\s\\S]*?)</${tag}>)`, 'g');
  const out = []; let m;
  while ((m = re.exec(xml))) {
    const attrs: Record<string, string> = {};
    for (const a of (m[1] ?? '').matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = a[2] ?? a[3] ?? '';
    out.push({ attrs, inner: m[2] ?? '' });
  }
  return out;
}
export function xmlText(xml: string, tag: string): string {
  const n = xmlAll(xml, tag)[0];
  return n ? n.inner.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1').trim() : '';
}

/** Minimal iCalendar → events (no RRULE expansion). */
export function ical(text: string): { summary: string; description: string; location: string; url: string; uid: string; start?: number; end?: number }[] {
  const lines = text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out: any[] = []; let cur: any = null;
  const un = (s: string) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1');
  const time = (key: string, v: string) => {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?/.exec(v); if (!m) return undefined;
    if (m[7]) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
    return localTime(`${m[1]}-${m[2]}-${m[3]} ${m[4] ?? '00'}:${m[5] ?? '00'}:${m[6] ?? '00'}`);
  };
  for (const l of lines) {
    if (l === 'BEGIN:VEVENT') { cur = { summary: '', description: '', location: '', url: '', uid: '' }; continue; }
    if (l === 'END:VEVENT') { if (cur) out.push(cur); cur = null; continue; }
    if (!cur) continue;
    const i = l.indexOf(':'); if (i < 0) continue;
    const key = l.slice(0, i), v = l.slice(i + 1), k = key.split(';')[0];
    if (k === 'SUMMARY') cur.summary = un(v); else if (k === 'DESCRIPTION') cur.description = un(v);
    else if (k === 'LOCATION') cur.location = un(v); else if (k === 'URL') cur.url = v; else if (k === 'UID') cur.uid = v;
    else if (k === 'DTSTART') cur.start = time(key, v); else if (k === 'DTEND') cur.end = time(key, v);
  }
  return out;
}

export function distM(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const k = Math.PI / 180, x = (bLon - aLon) * k * Math.cos(((aLat + bLat) / 2) * k), y = (bLat - aLat) * k;
  return Math.hypot(x, y) * 6371008.8;
}
export function bearing(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const k = Math.PI / 180, y = Math.sin((bLon - aLon) * k) * Math.cos(bLat * k);
  const x = Math.cos(aLat * k) * Math.sin(bLat * k) - Math.sin(aLat * k) * Math.cos(bLat * k) * Math.cos((bLon - aLon) * k);
  return (Math.atan2(y, x) / k + 360) % 360;
}
