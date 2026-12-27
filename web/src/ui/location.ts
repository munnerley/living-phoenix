import { inBounds } from '../../../shared/model.ts';
import { toLat, toLon, toX, toZ } from '../../../shared/geo.ts';
import { CITY } from '../../../shared/city.ts';
import { distance } from '../../../shared/units.ts';
import type { Pose } from '../engine/camera.ts';
import { AREA, cityLine, whereabouts, findPlaces, framed, Returns, spoken, type Card, type ListPlace, type Spot, type Topic } from '../live/conditions.ts';
import { h, svg } from './dom.ts';

/**
 * The location panel: what the city's feeds say about one place. The place is picked by tapping the map, from a list that
 * works from the keyboard, or from the device's own location, which is asked for only when its button is pressed.
 *
 * It is not a modal: the map stays live behind it. Closing it puts the view, the card that was open and the keyboard focus
 * back as they were. What each subject says is decided in web/src/live/conditions.ts.
 */
export interface Around {
  topics: Topic[]; /** the real time, also while the map plays back the past */ now(): number; places(): ListPlace[]; area(x: number, z: number): string | null;
  goal(): Pose; fly(p: Partial<Pose>): void;
  /** mark the place on the map: a pin, or the marker of the station itself */ mark(spot: Spot | null, id?: string): void;
  /** anything the readings need said about them all: the page is offline, the map shows another day */ note(): string;
  /** put away what else is open, and return a way to bring it back, which gives the button to return the focus to if it is there again */ clear(): () => HTMLElement | null;
}
const NARROW = 760, TITLE = 'Conditions near a place';
const line = (cls: string) => h('p', { class: cls, hidden: true }), say = (e: HTMLElement, s: string | undefined) => { if (e.textContent !== (s ?? '')) e.textContent = s ?? ''; e.hidden = !s; };

/** One reading. Its elements stay and only their text changes, so a minute passing never takes the focus off the link. */
class CardView {
  private head = h('h3'); private big = h('p', { class: 'score' }); private sub = h('em'); private num = h('span'); private back = line('back'); private warn = line('warn'); private care = line('care'); private rows = h('dl'); private link = h('a', { target: '_blank', rel: 'noopener noreferrer' }); private key = '';
  el = h('section', { class: 'cond' }, this.head, this.big, this.back, this.warn, this.care, this.rows, h('p', { class: 'acts' }, this.link));
  constructor() { this.big.append(this.num, this.sub); }
  show(c: Card, returned: boolean) {
    say(this.head, c.title); say(this.num, c.headline); say(this.sub, c.sub); this.big.classList.toggle('old', c.state !== 'current'); say(this.back, returned ? 'Readings are back.' : ''); say(this.warn, c.warning); say(this.care, c.caution);
    const key = JSON.stringify(c.rows); if (key !== this.key) { this.key = key; this.rows.replaceChildren(...c.rows.map(([k, v]) => h('div', { class: 'row' }, h('dt', {}, k), h('dd', {}, v)))); }
    this.link.parentElement!.hidden = !c.link; if (c.link && this.link.href !== c.link.url) { this.link.href = c.link.url; } if (c.link) say(this.link, c.link.text);
  }
}

export class LocationPanel {
  spot: Spot | null = null; private home: { x: number; z: number } | null = null;
  private name = h('h2', { id: 'loc-h', tabIndex: -1 }, TITLE); private where = h('p', { class: 'where' }); private live = h('p', { class: 'sr', role: 'status' }); private hint = h('p', { class: 'say' }); private note = line('care');
  private input = h('input', { id: 'loc-q', type: 'search', placeholder: 'Search for a place', autocomplete: 'off', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': 'loc-l', 'aria-autocomplete': 'list' });
  private list = h('ul', { id: 'loc-l', role: 'listbox', 'aria-label': 'Places', hidden: true }); private found: ListPlace[] = []; private at = -1;
  private mine = h('button', { class: 'mine', type: 'button', onclick: () => this.locate() }, 'Use my location');
  private body = h('div'); private views: CardView[] = [];
  el = h('section', { class: 'panel loc', role: 'dialog', 'aria-labelledby': 'loc-h', hidden: true },
    h('button', { class: 'x', 'aria-label': 'Close conditions', onclick: () => this.close() }, svg('M6 6l12 12M18 6L6 18', 14)), this.name, this.where,
    h('div', { class: 'pick' }, h('label', { htmlFor: 'loc-q', class: 'sr' }, 'Find a place'), this.input, this.list, this.mine), this.hint, this.note, this.body, this.live);
  private before: { pose: Pose; back: () => HTMLElement | null; focus: Element | null } | null = null; private returns = new Returns(); private said = ''; private ask = 0;

  constructor(private around: Around, private button: HTMLElement) {
    button.setAttribute('aria-expanded', 'false'); button.setAttribute('aria-haspopup', 'dialog'); button.hidden = true; this.mine.hidden = !('geolocation' in navigator) || !isSecureContext;
    this.input.addEventListener('input', () => this.search(true)); this.input.addEventListener('click', () => this.search(true)); this.input.addEventListener('blur', () => this.fold());
    this.input.addEventListener('keydown', (e) => this.key(e)); this.list.addEventListener('pointerdown', (e) => e.preventDefault());         // a press on the list must not take the focus from the field, which would fold it
    this.el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); this.close(); } });
  }
  get isOpen() { return !this.el.hidden; }
  /** Whether this city has any feed the panel can show. */
  get offered() { return this.around.topics.some((t) => t.on()); }

  /** Show the panel, empty or at a place. The view it will go back to is the one at the first opening. */
  open(spot?: Spot, id?: string) {
    if (!this.offered) return; const focus = document.activeElement;
    if (!this.isOpen) { const g = this.around.goal(); this.before = { pose: { ...g }, back: this.around.clear(), focus: focus && focus !== document.body ? focus : null }; this.spot = null; this.el.hidden = false; this.button.setAttribute('aria-expanded', 'true'); this.input.value = ''; this.fold(); this.told(''); }
    if (spot) { this.choose(spot, id); this.name.focus({ preventScroll: true }); return; }
    this.draw(); // the field at once with a mouse or a keyboard; by touch that would bring up the keys before anyone asked for them
    if (matchMedia('(pointer: coarse)').matches) this.name.focus({ preventScroll: true }); else { this.input.focus({ preventScroll: true }); this.search(true); }
  }
  /** Take it away. `restore` puts the view, the card and the focus back; without it the visitor has gone on to something else on the map. */
  close(restore = true) {
    if (!this.isOpen) return; const b = this.before; this.before = null; this.ask++; this.el.hidden = true; this.button.setAttribute('aria-expanded', 'false'); this.spot = null; this.around.mark(null);
    if (restore && b) { this.around.fly(b.pose); const again = b.back(), to = again ?? (b.focus instanceof HTMLElement && b.focus.isConnected && b.focus.offsetParent ? b.focus : this.button); to.focus({ preventScroll: true }); }
  }
  /** Whether a view would give away the visitor's own location. The address bar holds the view, so main.ts leaves such a view out of it. */
  hides(x: number, z: number) { return !!this.home && Math.hypot(this.home.x - x, this.home.z - z) < 5000; }
  toggle() { if (this.isOpen) this.close(); else this.open(); }

  /** A tap on the ground or on a building while the panel is open. The view stays where it is: the place is already in sight. */
  tap(x: number, z: number, name = '') { this.choose({ lat: toLat(z), lon: toLon(x), name: name || 'Point on the map', ref: name || 'this point', where: cityLine(this.around.area(x, z)) }); }
  private choose(s: Spot, id?: string) {
    this.ask++; this.spot = s; this.fold(); this.input.value = ''; this.told(''); this.around.mark(inBounds(s.lat, s.lon) ? s : null, id); this.said = ''; this.draw(); this.el.scrollTop = 0;
    const c = this.cards()[0]; if (c) this.live.textContent = spoken(s, c);
  }
  /** Bring a place into the part of the map the panel leaves free. */
  private show(s: Spot) {
    if (!inBounds(s.lat, s.lon)) return; const g = this.around.goal(), dist = Math.min(g.dist, 5200), at = { x: toX(s.lon), z: toZ(s.lat) };
    this.around.fly({ ...(innerWidth > NARROW ? at : framed(at, { ...g, dist }, { h: innerHeight, top: 60, bottom: this.el.getBoundingClientRect().top })), dist });
  }
  private told(s: string) { this.hint.textContent = s || (this.spot ? '' : `Tap the map, or choose from the list.${this.mine.hidden ? '' : ' Your exact location stays on this page: it is not sent or saved.'}`); this.hint.hidden = !this.hint.textContent; }

  // ---- the device's own location, once, after a press on its button
  private locate() {
    const ask = ++this.ask; this.told('Asking your browser for your location…'); this.live.textContent = 'Asking your browser for your location.';
    const no = (s: string) => { if (ask !== this.ask) return; this.told(s); this.live.textContent = s; };
    navigator.geolocation.getCurrentPosition((p) => {
      if (ask !== this.ask) return; const { latitude: lat, longitude: lon, accuracy: m } = p.coords, area = inBounds(lat, lon) ? cityLine(this.around.area(toX(lon), toZ(lat))) : `Outside ${CITY.region}`;
      this.home = { x: toX(lon), z: toZ(lat) }; const s: Spot = { lat, lon, name: 'Your location', ref: 'you', where: m > 500 ? `${area}, to within about ${distance(m)}` : area }; this.choose(s); this.show(s);
    }, (e) => no(e.code === 1 ? 'Your browser did not share your location. Choose a place from the list or tap the map.' : 'Your location could not be found just now. Choose a place from the list or tap the map.'), { enableHighAccuracy: false, maximumAge: 60e3, timeout: 15e3 });
  }

  // ---- the list: a combobox. The focus stays in the field, and the arrows move through the places
  private search(open: boolean) {
    this.found = findPlaces(this.input.value, this.around.places()); this.at = -1; this.input.removeAttribute('aria-activedescendant');
    this.list.replaceChildren(...this.found.map((p, i) => h('li', { id: `loc-${i}`, role: 'option', 'aria-selected': 'false', onclick: () => this.take(p) }, h('span', {}, p.name), h('em', {}, this.about(p)))));
    if (!this.found.length) this.list.append(h('li', { class: 'hint', role: 'option', 'aria-disabled': 'true' }, 'No place by that name on this map.'));
    this.list.hidden = !open; this.input.setAttribute('aria-expanded', String(open)); this.list.scrollTop = 0;
    if (open) this.live.textContent = this.found.length ? `${this.found.length} ${this.found.length === 1 ? 'place' : 'places'}. Use the arrow keys.` : 'No place by that name on this map.';
  }
  private about(p: ListPlace) { const w = whereabouts(p, this.around.area(p.x, p.z)); return p.kind === AREA ? w : `${p.kind} · ${w}`; }
  private fold() { this.list.hidden = true; this.input.setAttribute('aria-expanded', 'false'); this.input.removeAttribute('aria-activedescendant'); this.at = -1; }
  private move(to: number) {
    const n = this.found.length; if (!n) return; this.list.children[this.at]?.setAttribute('aria-selected', 'false'); this.at = (to + n) % n;
    const li = this.list.children[this.at]; li.setAttribute('aria-selected', 'true'); li.scrollIntoView({ block: 'nearest' }); this.input.setAttribute('aria-activedescendant', li.id);
  }
  private key(e: KeyboardEvent) {
    const shut = this.list.hidden;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (shut) this.search(true); this.move(e.key === 'ArrowDown' ? this.at + 1 : this.at < 0 ? this.found.length - 1 : this.at - 1); }
    else if (e.key === 'Enter') { const p = this.found[Math.max(0, this.at)]; if (!shut && p) { e.preventDefault(); this.take(p); } }
    else if (e.key === 'Escape' && (!shut || this.input.value)) { e.stopPropagation(); e.preventDefault(); this.input.value = ''; this.fold(); }         // first the list, and only then the panel
  }
  private take(p: ListPlace) {
    const s: Spot = { lat: toLat(p.z), lon: toLon(p.x), name: p.name, where: whereabouts(p, this.around.area(p.x, p.z)) }; this.choose(s); this.show(s);
    if (matchMedia('(pointer: coarse)').matches) this.name.focus({ preventScroll: true });
  }

  // ---- drawing
  private cards(): Card[] { const s = this.spot, now = this.around.now(); return s ? this.around.topics.filter((t) => t.on()).flatMap((t) => t.cards(s, now)) : []; }
  /** Called about once a second: the ages move on, and a feed may go out or come back. */
  tick() { this.button.hidden = !this.offered; if (!this.isOpen) return; if (!this.offered) { this.close(); return; } this.draw(); }
  private draw() {
    const s = this.spot, now = this.around.now(); say(this.name, s?.name ?? TITLE); say(this.where, s?.where); say(this.note, s ? this.around.note() : ''); this.el.classList.toggle('empty', !s);
    const cards = this.cards(); while (this.views.length < cards.length) { const v = new CardView(); this.views.push(v); this.body.append(v.el); }
    let back = false; this.views.forEach((v, i) => { v.el.hidden = !cards[i]; if (cards[i]) { const r = this.returns.see(cards[i].title, cards[i].state, now); back ||= r; v.show(cards[i], r); } });
    // a change of state is said aloud, the passing of a minute is not
    const said = cards.map((c) => c.state).join() + (back ? '+' : ''); if (s && this.said && said !== this.said && cards[0]) this.live.textContent = (back ? 'Readings are back. ' : '') + spoken(s, cards[0]); if (s) this.said = said;
  }
}
