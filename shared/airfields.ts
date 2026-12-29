/** When the runway lights of an airfield are lit, by the hours its tower keeps and what is published to happen outside them. */
export interface Hours { /** 0 is Sunday; left out, every day */ days?: number[]; /** "05-15", "08-15": these hours hold only between those dates */ season?: [string, string]; from: string; to: string }
export interface Airfield {
  name: string;
  /** the runway, or the middle one, from end to end: [lat, lon] twice */
  line: [[number, number], [number, number]];
  /** how far from that line the airfield's lights reach, metres. One that comes later in the list goes over an earlier one: a single runway with hours of its own */
  r: number;
  /** what this entry is called in the panel, where it is not the whole field: "Runway 04L/22R" */
  part?: string;
  /** when someone is there to run the lights. Left out, always; an empty list, never */
  open?: Hours[];
  /** what the lights do outside those hours. "pilot": dark until a pilot calls for them by radio */
  then?: 'on' | 'low' | 'pilot' | 'off';
}
export interface Lights { /** 0 is dark, 1 is full */ level: number; state: 'open' | 'on' | 'low' | 'pilot' | 'off' }

const min = (s: string) => +s.slice(0, 2) * 60 + +s.slice(3, 5);
/** The hours that hold on a day; a season's own come before those of the rest of the year. */
export function hoursOn(f: Airfield, day: number, date: string): Hours[] {
  const on = (f.open ?? []).filter((h) => !h.days || h.days.includes(day)), own = on.filter((h) => h.season && date >= h.season[0] && date <= h.season[1]);
  return own.length ? own : on.filter((h) => !h.season);
}
/** `day` 0 is Sunday, `hour` runs from 0 to 24 and `date` is "MM-DD", all where the airfield is. */
export function lightsOf(f: Airfield, day: number, hour: number, date: string): Lights {
  if (!f.open || hoursOn(f, day, date).some((h) => hour * 60 >= min(h.from) && hour * 60 < min(h.to))) return { level: 1, state: 'open' };
  const then = f.then ?? 'off'; return { level: then === 'on' ? 1 : then === 'low' ? 0.35 : 0, state: then };
}
