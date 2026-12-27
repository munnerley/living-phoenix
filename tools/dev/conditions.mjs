// CITY=phoenix TILES_DIR=... node tools/dev/conditions.mjs [folder for pictures]   (after CITY=phoenix npm run build)
// Walks the location panel in a real browser: by keyboard, by touch at 360 px, by device location, and through a good reading, an old one, an outage and the recovery.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
const ROOT = fileURLToPath(new URL('../..', import.meta.url)), out = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'conditions-')); mkdirSync(out, { recursive: true });
const fails = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms)), kids = []; process.on('exit', () => kids.forEach((k) => k.kill()));
/** Each part has a server of its own, so they run at the same time and none sees another's outage. */
async function serve(port) {
  const work = mkdtempSync(join(tmpdir(), 'conditions-data-')), MODE_FILE = join(work, 'mode'), mode = (m) => writeFileSync(MODE_FILE, m); mode('good');
  const srv = spawn(process.execPath, ['--import', 'tsx', '--import', pathToFileURL(join(ROOT, 'tools/dev/station-replay.mjs')).href, 'server/src/main.ts'], { cwd: ROOT, stdio: 'ignore', env: { ...process.env, NODE_ENV: 'production', PORT: String(port), HOST: '127.0.0.1', MODE_FILE, DATA_DIR: relative(ROOT, work), DISABLE_ADAPTERS: '^(?!(nws-observations|weather-now)$)' } }); kids.push(srv);
  for (let i = 0; i < 80; i++) { try { if ((await fetch(`http://localhost:${port}/api/health`)).ok) return { url: `http://localhost:${port}/`, mode }; } catch { /* starting */ } await sleep(250); } throw new Error(`no server on ${port}`);
}
// CHROMIUM=<path> uses another build than the one Playwright asks for
const b = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : { channel: 'chromium' }), headless: true, args: ['--use-angle=' + (process.platform === 'darwin' ? 'metal' : 'gl'), '--ignore-gpu-blocklist', '--enable-gpu'] });
const open = async (o, url) => {
  const c = await b.newContext(o), p = await c.newPage(); p.errs = []; p.on('pageerror', (e) => p.errs.push(e.message)); await p.addInitScript(() => { localStorage.setItem('lb.met', 'true'); });
  await p.goto(url + '#46,-177,5200,20,30'); await p.waitForFunction(() => window.lb?.app && !document.querySelector('.boot'), null, { timeout: 60000 }); await p.waitForSelector('#b-near:not([hidden])', { timeout: 15000 }); await p.waitForFunction(() => window.lb.live.entities.size > 0); return p;
};
const text = (p) => p.locator('.loc').innerText(), focus = (p) => p.evaluate(() => { const e = document.activeElement; return e?.id || e?.className || e?.tagName; }), goal = (p) => p.evaluate(() => { const g = window.lb.e.rig.goal; return [g.x, g.z, g.dist, g.az, g.tilt].map(Math.round).join(); });
const until = async (p, re, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (re.test(await text(p))) return true; await sleep(200); } return false; };
const pic = (p, n) => p.screenshot({ path: join(out, n + '.png') });
const parts = {
  async keyboard({ url }, ok) {
  const p = await open({ viewport: { width: 1280, height: 800 } }, url); const before = await goal(p); let i = 0;
  while ((await focus(p)) !== 'b-near' && i++ < 30) await p.keyboard.press('Tab'); ok('the button is reached with Tab', (await focus(p)) === 'b-near');
  await p.keyboard.press('Enter'); ok('Enter opens the panel with the focus in the search field', (await focus(p)) === 'loc-q'); ok('the button says that it is open', (await p.getAttribute('#b-near', 'aria-expanded')) === 'true');
  await p.keyboard.type('encanto'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); ok('the arrows move through the list while the focus stays', (await p.getAttribute('#loc-q', 'aria-activedescendant')) === 'loc-1' && (await focus(p)) === 'loc-q'); await pic(p, 'keyboard-list');
  await p.keyboard.press('Enter'); await sleep(300); let t = await text(p); ok('Enter chooses the place and shows its reading', /Encanto Park/.test(t) && /67°F/.test(t) && /MST, 23 min ago/.test(t) && /miles from Encanto Park/.test(t) && /National Weather Service/.test(t), t);
  ok('the reading is said to a screen reader', /^Encanto Park, Encanto, Phoenix\. 67°F, Clear\. Observed .* MST, 23 min ago, .* miles from Encanto Park\.$/.test(await p.locator('.loc [role=status]').innerText()), await p.locator('.loc [role=status]').innerText());
  await sleep(3500); await pic(p, 'keyboard-reading'); ok('the view has gone to the place', (await goal(p)) !== before);
  for (let k = 0; k < 6 && !(await p.evaluate(() => document.activeElement?.matches('.loc a'))); k++) await p.keyboard.press('Tab'); ok('the source link is reached with Tab', (await p.evaluate(() => document.activeElement?.href)) === 'https://www.weather.gov/wrh/timeseries?site=KPHX');
  await sleep(2200); ok('the focus stays on the link while the panel keeps itself up to date', await p.evaluate(() => !!document.activeElement?.matches('.loc a')));
  await p.keyboard.press('Escape'); await sleep(200); ok('Escape closes it', await p.locator('.loc').isHidden()); ok('the focus is back on the button', (await focus(p)) === 'b-near'); ok('the earlier view is back', (await goal(p)) === before, `${await goal(p)} not ${before}`);
  await p.keyboard.press('c'); ok('C opens it too', await p.locator('.loc').isVisible()); await p.keyboard.type('mes'); await p.keyboard.press('Escape'); ok('the first Escape puts away the list only', (await p.locator('.loc').isVisible()) && (await p.locator('#loc-l').isHidden())); await p.keyboard.press('Escape'); ok('the second one closes the panel', await p.locator('.loc').isHidden());
    ok('no errors on the page', !p.errs.length, p.errs.join('; ')); await p.context().close();
  },
  async mouse({ url }, ok) {
    const p = await open({ viewport: { width: 1280, height: 800 } }, url); let t;
  await p.evaluate(() => { const e = [...window.lb.live.entities.values()][0]; window.lb.app.fly(e.lon, e.lat, 1500); }); await sleep(5000);
  const mark = await p.evaluate(() => { const m = window.lb.world.shown.find((x) => x.id === 'nws-observations:KPHX'); return m ? [m.sx, m.sy] : null; }); ok('the station has a marker on the map', !!mark);
  if (mark) { await p.mouse.click(...mark); await sleep(400); t = await text(p); ok('its marker opens the panel at the station', /Phoenix Sky Harbor International Airport/.test(t) && /At this place/.test(t), t); await sleep(700); await pic(p, 'station-marker'); await p.keyboard.press('Escape'); ok('without an opener the focus goes to the button', (await focus(p)) === 'b-near'); }
  await p.evaluate(() => { window.lb.app.select({ t: 'place', name: 'Chase Field', kind: 'Stadium', x: 720, z: 330 }, true); }); await sleep(1500); await p.locator('.panel:not(.loc) .here').click(); await sleep(300); ok('a card leads to the conditions there', /Chase Field/.test(await text(p)));
  await p.keyboard.press('Escape'); await sleep(200); ok('closing brings the card back, with the focus on its button', (await p.locator('.panel:not(.loc)').isVisible()) && (await focus(p)) === 'here');
  ok('no errors on the page', !p.errs.length, p.errs.join('; ')); await p.context().close();
  },
  async location({ url }, ok) {
  const HOME = { latitude: 33.51234, longitude: -112.12345, accuracy: 900 };
  let p = await open({ viewport: { width: 1280, height: 800 }, permissions: ['geolocation'], geolocation: HOME }, url); const sent = []; p.on('request', (r) => sent.push(r.url() + (r.postData() ?? ''))); ok('the location is not asked for on opening', !(await p.evaluate(() => { window.asked = 0; const g = navigator.geolocation, f = g.getCurrentPosition.bind(g); g.getCurrentPosition = (...a) => { window.asked++; f(...a); }; return 0; })));
  await p.click('#b-near'); await sleep(500); ok('nor when the panel opens', (await p.evaluate(() => window.asked)) === 0); await p.click('.mine'); ok('its button uses it', await until(p, /Your location[\s\S]*miles from you/, 5000), await text(p)); await sleep(4500); await pic(p, 'device-location');
  ok('the address bar does not take the view there', (await p.evaluate(() => location.hash)) === '#46,-177,5200,20,30', await p.evaluate(() => location.hash)); ok('no request carries it', !sent.some((u) => /33\.51|112\.12/.test(u))); ok('nothing keeps it', !(await p.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))).match(/33\.51|112\.12/)); await p.context().close();
  p = await open({ viewport: { width: 1280, height: 800 } }, url); await p.click('#b-near'); await p.click('.mine'); ok('a refusal is said, and the list still works', await until(p, /did not share your location/, 8000)); await p.fill('#loc-q', 'Tempe'); await p.keyboard.press('Enter'); ok('a place can still be chosen', await until(p, /miles from Tempe/, 3000)); await p.context().close();
  p = await open({ viewport: { width: 1280, height: 800 }, permissions: ['geolocation'], geolocation: { latitude: 35.2, longitude: -111.65 } }, url); await p.click('#b-near'); await p.click('.mine'); ok('a location off the map gets no reading', await until(p, /Outside this map/, 5000)); await p.context().close();
  },
  async phone({ url, mode }, ok) {
    let t;
  const p = await open({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, url); const first = await goal(p); await p.tap('#b-near'); await sleep(300); ok('by touch the keys do not come up unasked', (await focus(p)) === 'loc-h'); await pic(p, '360-open');
  await p.touchscreen.tap(180, 200); await sleep(500); t = await text(p); ok('a tap on the map is the place', /°F/.test(t) && /(from this point|from .+)/.test(t), t); await sleep(600); await pic(p, '360-good');
  const box = await p.evaluate(() => { const l = document.querySelector('.loc'), r = l.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, wide: l.scrollWidth > l.clientWidth, page: document.documentElement.scrollWidth, small: [...l.querySelectorAll('button,a,input')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 44).map((e) => e.textContent || e.id || e.className), rail: [...document.querySelectorAll('.rail .ib')].filter((e) => e.offsetParent).map((e) => Math.round(e.getBoundingClientRect().width)) }; });
  ok('it fits in 360 px', box.left >= 0 && box.right <= 360 && !box.wide && box.page <= 360, JSON.stringify(box)); ok('what is pressed is at least 44 px high', !box.small.length, box.small.join()); ok('the map stays in sight above it', box.top > 250, String(box.top));
  await p.fill('#loc-q', 'papago park'); await p.keyboard.press('Enter'); await sleep(4500); const pin = await p.evaluate(() => { const s = window.lb.app.near.spot, w = window.lb.world.marks.get('@pin'); const v = window.lb.e.rig.focus.clone().set(w.x, w.y, w.z).project(window.lb.e.rig.cam); return { name: s.name, y: ((1 - v.y) / 2) * innerHeight }; }), top = await p.evaluate(() => document.querySelector('.loc').getBoundingClientRect().top); ok('a place from the list lands above the panel, not under it', pin.y > 60 && pin.y < top, JSON.stringify({ ...pin, top })); await pic(p, '360-list-place');
  const says = () => p.locator('.loc [role=status]').innerText(), header = () => p.locator('.mast p').last().innerText();
  ok('the header gives the reading of the station', /^67° · Clear/.test(await header()), await header());
  mode('old'); ok('old: the last reading is dated and called old', await until(p, /last reported 5 h ago/)); await sleep(1200); ok('old: the header goes back to the model', /^56° · Cloudy/.test(await header()), await header()); ok('old: said aloud', /last reported 5 h ago/.test(await says()), await says()); await pic(p, '360-old'); await p.evaluate(() => window.lb.world.invalidate());
  mode('good'); await until(p, /23 min ago/); ok('a newer reading takes its place', !/last reported/.test(await text(p))); await sleep(1200); ok('and the header follows', /^67°/.test(await header()), await header());
  mode('outage'); ok('outage: the service is named, and the last reading stays with its time', (await until(p, /National Weather Service is not answering[\s\S]*67°F|67°F[\s\S]*National Weather Service is not answering/)) && /MST, 2\d min ago/.test(await text(p)), await text(p)); ok('outage: the header keeps a reading that is still fresh', /^67°/.test(await header()), await header()); ok('outage: said aloud', /is not answering/.test(await says()), await says()); await pic(p, '360-outage');
  mode('good'); ok('recovery: the panel says that readings are back', await until(p, /Readings are back/)); ok('recovery: the warning is gone', !/not answering/.test(await text(p))); ok('recovery: said aloud', /^Readings are back\./.test(await says()), await says()); await pic(p, '360-recovery');
  await p.tap('.loc .x'); await sleep(1800); ok('closing brings back the view it started from', (await goal(p)) === first, `${await goal(p)} not ${first}`); ok('and the focus', (await focus(p)) === 'b-near'); ok('no errors on the phone page', !p.errs.length, p.errs.join('; ')); await p.context().close();
  },
};
await Promise.all(Object.entries(parts).map(async ([name, run], i) => {
  const lines = [], ok = (what, cond, more = '') => { lines.push(`${cond ? 'ok  ' : 'FAIL'} ${what}${cond || !more ? '' : ` (${more})`}`); if (!cond) fails.push(what); };
  try { await run(await serve(8806 + i), ok); } catch (e) { ok(String(e), false); } console.log(`\n${name}\n${lines.join('\n')}`);
}));
await b.close(); console.log(`\n${fails.length ? `${fails.length} failed` : 'all well'}; pictures in ${out}`); process.exit(fails.length ? 1 : 0);
