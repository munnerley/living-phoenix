import { readFileSync } from 'node:fs';
import { defineAdapter } from '../../../../server/src/core/adapter.ts';
import type { Entity } from '../../../../shared/model.ts';

/**
 * Light rail, streetcar and Sky Train stations, and the bus stations where many routes meet. stations.json is made from Valley
 * Metro's timetable by tools/stations.py: make it again when a line opens. The thousands of plain bus stops are left out.
 */
const ID = 'valleymetro-stations', MADE = Date.parse('2026-12-28T12:00:00-07:00');
export interface Station { name: string; at: number[]; lines: string[] }
/** "Downtown Phx Hub/1st Ave" and "Sunnyslope TC" as a rider would say them. */
export const spoken = (s: string) => s.replace(/\bPhx\b/, 'Phoenix').replace(/\bTC$/, 'Transit Center').replace(/\bCS$/, 'Central Station').replace(/\//g, ' & ');

export function stationEntities(d: { lines: Record<string, { name: string; color: string }>; stations: Station[] }): Entity[] {
  return d.stations.map(({ name, at, lines }) => {
    const on = lines.map((l) => d.lines[l]).filter(Boolean);
    return {
      id: `${ID}:${name.toLowerCase().replace(/\W+/g, '-')}`, kind: 'station', source: ID, basis: 'observed', label: spoken(name), lat: at[0], lon: at[1], t: MADE,
      props: { lines: on.length ? lines : ['bus'], names: on.length ? on.map((l) => l.name.replace(/^Valley Metro /, '')) : ['Bus station'], ...(on.length ? { colors: on.map((l) => l.color), color: on[0].color } : {}) },
    };
  });
}

/** It reads a file kept with the city and asks no one. */
export default defineAdapter({ id: ID, intervalMs: 4 * 60e3, async poll(ctx) { ctx.setEntities(stationEntities(JSON.parse(readFileSync(new URL('../../stations.json', import.meta.url), 'utf8')))); } });
