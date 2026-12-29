import { defineAdapter, localDate, localTime, plain } from '../../../../server/src/core/adapter.ts';
import { inBounds, type CityEvent } from '../../../../shared/model.ts';

/**
 * Commercial building permits issued in Mesa in the last 90 days. Permits for people's homes are not asked for, nor are
 * the fields that name an applicant or contractor, the address, or the free text, which can hold names.
 */
const ID = 'mesa-permits', DAYS = 90;
const FIELDS = ['permit_number', 'issued_date', 'status', 'type_of_work', 'job_value', 'total_square_feet', 'number_of_dwelling_units', 'latitude', 'longitude'];

export function permitEvents(d: any, now = Date.now()): CityEvent[] {
  if (!Array.isArray(d)) throw new Error('unexpected answer');
  const out = new Map<string, CityEvent>();
  for (const r of d) {
    const t = localTime(String(r?.issued_date ?? '')), lat = +r?.latitude, lon = +r?.longitude, no = plain(r?.permit_number, 30); if (!no || !t || t > now || now - t > (DAYS + 1) * 864e5 || !inBounds(lat, lon)) continue;
    const n = (k: string) => { const v = +r[k]; return v > 0 ? Math.round(v).toLocaleString('en-US') : undefined; }, value = n('job_value'), area = n('total_square_feet'), homes = n('number_of_dwelling_units'), work = plain(r.type_of_work, 80);
    out.set(no, {
      id: `${ID}:${no}`, source: ID, kind: 'permit', basis: 'historical', severity: 0, title: `Commercial building permit${work && work !== 'Other Commercial' ? `: ${work}` : ''}`, lat, lon, place: 'Mesa', t, expires: now + 3 * 864e5,
      url: 'https://data.mesaaz.gov/d/m2kk-w2hz', props: { issued: localDate(t), ...(r.status ? { status: plain(r.status, 60) } : {}), ...(value ? { jobValue: '$' + value } : {}), ...(area ? { area: area + ' sq ft' } : {}), ...(homes ? { homes } : {}), permit: no },
    });
  }
  return [...out.values()];
}

export default defineAdapter({
  id: ID,
  intervalMs: 6 * 3600e3,
  staleAfterMs: 3 * 864e5,
  async poll(ctx) {
    const now = Date.now(), q = new URLSearchParams({ $select: FIELDS.join(), $where: `permit_type='COM' AND latitude IS NOT NULL AND issued_date>='${localDate(now - DAYS * 864e5)}'`, $order: 'issued_date DESC', $limit: '1000' });
    ctx.setEvents(permitEvents(await ctx.json(`https://data.mesaaz.gov/resource/m2kk-w2hz.json?${q}`), now));
  },
});
