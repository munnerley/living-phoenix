import { CITY } from './city.ts';
/**
 * How numbers and times are written for this city. "us" (the default) is °F, mph, feet, knots and a 12-hour clock with
 * the month first; "metric" is °C, km/h, metres and a 24-hour clock with the day first ("Thursday 10 December, 10:31"),
 * the way it is done in the Netherlands and most of Europe. The language stays English.
 */
export const METRIC = CITY.units === 'metric';
/** the locale used for dates, times and digit grouping */
export const LOCALE = METRIC ? 'en-GB' : 'en-US';
/** hour and minute as this city writes them: "10:31" or "10:31 AM" */
export const HM: Intl.DateTimeFormatOptions = METRIC ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : { hour: 'numeric', minute: '2-digit' };
const r = Math.round;
/** an air temperature: "8°" (°C) or "46°" (°F) */
export const temp = (c: number) => `${r(METRIC ? c : c * 1.8 + 32)}°`;
/** a temperature difference, without the sign */
export const tempDiff = (c: number) => `${r(METRIC ? c : c * 1.8)}°`;
/** a speed over land or in the wind: "21 km/h" or "13 mph" */
export const speed = (mps: number) => (METRIC ? `${r(mps * 3.6)} km/h` : `${r(mps * 2.237)} mph`);
/** a height or length: "45 m" or "148 ft" */
export const height = (m: number) => (METRIC ? `${r(m)} m` : `${r(m * 3.281)} ft`);
/** an aircraft's altitude, to the nearest 10 m or 100 ft */
export const altitude = (m: number) => (METRIC ? `${(r(m / 10) * 10).toLocaleString(LOCALE)} m` : `${(r(m / 0.3048 / 100) * 100).toLocaleString(LOCALE)} ft`);
/** an aircraft's speed: km/h or knots */
export const airSpeed = (mps: number) => (METRIC ? `${r(mps * 3.6)} km/h` : `${r(mps / 0.5144)} kt`);
/** a vessel's speed: km/h or knots, one decimal */
export const boatSpeed = (mps: number) => (METRIC ? `${(mps * 3.6).toFixed(1)} km/h` : `${(mps / 0.5144).toFixed(1)} kt`);
/** a floor area given in square feet: "1,200 m²" or "12,900 sq ft" */
export const areaSqFt = (sqft: number) => (METRIC ? `${r(sqft * 0.0929).toLocaleString(LOCALE)} m²` : `${r(sqft).toLocaleString(LOCALE)} sq ft`);
/** a stretch of land in square metres: "12 acres" or "4.9 hectares" */
export const land = (m2: number) => { const v = m2 / (METRIC ? 1e4 : 4046.86), u = METRIC ? 'hectare' : 'acre', n = v < 0.1 ? 'less than 0.1' : (v < 9.95 ? +v.toFixed(1) : r(v)).toLocaleString(LOCALE); return `${n} ${u}${n === '1' ? '' : 's'}`; };
/** how far away something is: "4.3 miles" or "6.9 km", and "25 miles" from ten up */
export const distance = (m: number) => { const d = METRIC ? m / 1000 : m / 1609.344, u = METRIC ? 'km' : 'miles'; return d < 0.1 ? `less than 0.1 ${u}` : `${d < 9.95 ? d.toFixed(1) : r(d)} ${u}`; };
