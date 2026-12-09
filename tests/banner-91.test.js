#!/usr/bin/env node
/*
 * Tests zu uiq-tracker #91 (v519.1): Veraltet-Banner der Webapp.
 *
 * Laedt US_HOLIDAYS, US_HOLIDAYS_VALID_THROUGH, isTradingDay(), isTradingDayUTC() und
 * _checkDataFreshnessDateHeuristic() direkt aus index.html (Klammer-Abgleich nach
 * Funktionsname) und fuehrt sie in einer vm-Sandbox mit fester Uhrzeit aus. Kein Netz.
 *
 * Jeder Fall laeuft in drei Prozessen mit unterschiedlicher Zeitzone
 * (UTC, Europe/Berlin, America/New_York). Gefordert:
 *   T1 Feiertage 2027 (NYSE): kein Fehlalarm am Folgetag eines Feiertags.
 *   T2 Zeitzonenfehler: dieselben Faelle ergeben in allen drei Zeitzonen dasselbe
 *      Ergebnis (Einzelfaelle 12.12.2026 23:30 UTC und 11.07.2026 22:30 UTC aus
 *      UIQ-AUSLOESER-85 §15.1 a, dazu ein Stundenraster je eine Woche Winter/Sommer).
 *   T3 Hinweis im Banner, wenn der erwartete Tag hinter US_HOLIDAYS_VALID_THROUGH liegt.
 *   T4 isTradingDay() (Scheduler) gegenueber v519 unveraendert.
 *
 * Aufruf: node tests/banner-91.test.js            Exit 1 bei jedem Fehler.
 * Gegenprobe: INDEX_PATH=<index.html v519> node tests/banner-91.test.js  (muss scheitern)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const indexPath = process.env.INDEX_PATH || path.join(__dirname, '..', 'index.html');
const TZS = ['UTC', 'Europe/Berlin', 'America/New_York'];

// ---------------------------------------------------------------------------
// Elternprozess: startet sich selbst je Zeitzone und vergleicht die Ergebnisse.
// ---------------------------------------------------------------------------
if (!process.env.BANNER91_CHILD) {
  const outs = {};
  let failed = 0;
  for (const tz of TZS) {
    const r = spawnSync(process.execPath, [__filename], {
      env: Object.assign({}, process.env, { TZ: tz, BANNER91_CHILD: '1', INDEX_PATH: indexPath }),
      encoding: 'utf8'
    });
    if (r.status === 2) { console.log('Abbruch (' + tz + '): ' + r.stderr.trim()); process.exit(1); }
    let parsed;
    try { parsed = JSON.parse(r.stdout); } catch (e) { console.log('Ausgabe nicht lesbar (' + tz + '): ' + r.stdout + r.stderr); process.exit(1); }
    outs[tz] = parsed;
  }
  const check = (name, cond, info) => {
    if (cond) console.log('  ok   ' + name);
    else { failed++; console.log('  FAIL ' + name + (info ? ' — ' + info : '')); }
  };

  // T4 (statisch, aus dem UTC-Lauf)
  check('T4 isTradingDay() gegenueber v519 unveraendert', outs.UTC.isTradingDayUnchanged);

  // T1/T3: Soll-Werte, je Zeitzone geprueft
  for (const tz of TZS) {
    for (const c of outs[tz].cases) {
      const ok = c.expected === c.wantExpected && c.shown === c.wantShown &&
        (c.wantHint === undefined || c.hint === c.wantHint);
      check(c.id + ' [' + tz + ']', ok,
        'erwartet ' + c.wantExpected + '/' + (c.wantShown ? 'Banner' : 'kein Banner') +
        (c.wantHint !== undefined ? '/Hinweis=' + c.wantHint : '') +
        ', erhalten ' + c.expected + '/' + (c.shown ? 'Banner' : 'kein Banner') +
        (c.wantHint !== undefined ? '/Hinweis=' + c.hint : ''));
    }
  }

  // T2: Stundenraster in allen Zeitzonen identisch
  const base = JSON.stringify(outs.UTC.raster);
  for (const tz of TZS.slice(1)) {
    const same = JSON.stringify(outs[tz].raster) === base;
    let diff = 0;
    if (!same) outs[tz].raster.forEach((v, i) => { if (JSON.stringify(v) !== JSON.stringify(outs.UTC.raster[i])) diff++; });
    check('T2 Stundenraster ' + tz + ' = UTC (' + outs.UTC.raster.length + ' Stunden)', same, diff + ' Stunden abweichend');
  }

  console.log(failed ? '\n' + failed + ' Fehler' : '\nalle Pruefungen bestanden');
  process.exit(failed ? 1 : 0);
}

// ---------------------------------------------------------------------------
// Kindprozess: rechnet in der Zeitzone aus process.env.TZ.
// ---------------------------------------------------------------------------
const html = fs.readFileSync(indexPath, 'utf8');

function fnSource(name) {
  const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(');
  const m = re.exec(html);
  if (!m) { process.stderr.write('Funktion nicht gefunden: ' + name); process.exit(2); }
  let i = html.indexOf('{', m.index), depth = 0, q = null;
  for (; i < html.length; i++) {
    const c = html[i], n = html[i + 1];
    if (q) { if (c === '\\') { i++; continue; } if (c === q) q = null; continue; }
    if (c === '/' && n === '/') { i = html.indexOf('\n', i); continue; }
    if (c === '/' && n === '*') { i = html.indexOf('*/', i) + 1; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return html.slice(m.index, i + 1); }
  }
  process.stderr.write('Funktionsende nicht gefunden: ' + name); process.exit(2);
}
function varBlock(name) {
  const m = new RegExp('^var\\s+' + name + '\\s*=[\\s\\S]*?;\\s*$', 'm').exec(html);
  return m ? m[0] : null;
}

const hasUTC = /function\s+isTradingDayUTC\s*\(/.test(html);
let src = varBlock('US_HOLIDAYS') + '\n' +
  (varBlock('US_HOLIDAYS_VALID_THROUGH') || "var US_HOLIDAYS_VALID_THROUGH = '9999-12-31';") + '\n' +
  fnSource('isTradingDay') + '\n' +
  (hasUTC ? fnSource('isTradingDayUTC') + '\n' : '') +
  fnSource('_checkDataFreshnessDateHeuristic');

// Feste Uhrzeit: new Date() ohne Argument liefert NOW.
let NOW = 0;
const RealDate = Date;
class FakeDate extends RealDate {
  constructor(...a) { if (a.length === 0) super(NOW); else super(...a); }
  static now() { return NOW; }
}
const ctx = { Date: FakeDate, console };
vm.createContext(ctx);
vm.runInContext(src, ctx);

function run(nowIso, lastTradingDay) {
  NOW = RealDate.parse(nowIso);
  const banner = { style: { display: '' }, innerHTML: '' };
  ctx.__meta = { last_trading_day: lastTradingDay };
  ctx.__banner = banner;
  vm.runInContext('_checkDataFreshnessDateHeuristic(__meta, __banner)', ctx);
  const m = /erwartet: (\d{4}-\d{2}-\d{2})/.exec(banner.innerHTML);
  // Erwarteten Tag auch ohne Banner bestimmen: Probe mit sehr altem Datenstand.
  const probe = { style: { display: '' }, innerHTML: '' };
  ctx.__probe = probe;
  vm.runInContext("_checkDataFreshnessDateHeuristic({last_trading_day:'1900-01-01'}, __probe)", ctx);
  const pm = /erwartet: (\d{4}-\d{2}-\d{2})/.exec(probe.innerHTML);
  return {
    shown: banner.style.display === 'block',
    expected: pm ? pm[1] : (m ? m[1] : null),
    hint: /Feiertagsliste nur bis/.test(probe.innerHTML)
  };
}

// T1/T3-Faelle: Zeitpunkt (UTC), Datenstand, Soll-erwarteter Tag, Soll-Banner
const cases = [
  // T1 Feiertage 2027 (je 10:00 UTC am Folgetag, Datenstand = letzter Handelstag davor)
  { id: 'T1 01.01.2027 Neujahr (Sa 02.01.)', now: '2027-01-02T10:00:00Z', ltd: '2026-12-31', wantExpected: '2026-12-31', wantShown: false },
  { id: 'T1 18.01.2027 MLK (Di 19.01.)', now: '2027-01-19T10:00:00Z', ltd: '2027-01-15', wantExpected: '2027-01-15', wantShown: false },
  { id: 'T1 15.02.2027 Washington (Di 16.02.)', now: '2027-02-16T10:00:00Z', ltd: '2027-02-12', wantExpected: '2027-02-12', wantShown: false },
  { id: 'T1 26.03.2027 Karfreitag (Sa 27.03.)', now: '2027-03-27T10:00:00Z', ltd: '2027-03-25', wantExpected: '2027-03-25', wantShown: false },
  { id: 'T1 31.05.2027 Memorial (Di 01.06.)', now: '2027-06-01T10:00:00Z', ltd: '2027-05-28', wantExpected: '2027-05-28', wantShown: false },
  { id: 'T1 18.06.2027 Juneteenth beob. (Sa 19.06.)', now: '2027-06-19T10:00:00Z', ltd: '2027-06-17', wantExpected: '2027-06-17', wantShown: false },
  { id: 'T1 05.07.2027 Independence beob. (Di 06.07.)', now: '2027-07-06T10:00:00Z', ltd: '2027-07-02', wantExpected: '2027-07-02', wantShown: false },
  { id: 'T1 06.09.2027 Labor (Di 07.09.)', now: '2027-09-07T10:00:00Z', ltd: '2027-09-03', wantExpected: '2027-09-03', wantShown: false },
  { id: 'T1 25.11.2027 Thanksgiving (Fr 26.11.)', now: '2027-11-26T10:00:00Z', ltd: '2027-11-24', wantExpected: '2027-11-24', wantShown: false },
  { id: 'T1 24.12.2027 Weihnachten beob. (Sa 25.12.)', now: '2027-12-25T10:00:00Z', ltd: '2027-12-23', wantExpected: '2027-12-23', wantShown: false },
  // Gegencheck: ein Feiertag wird nicht faelschlich uebersprungen, wenn Daten fehlen
  { id: 'T1 Lauf fuer Do 31.12.2026 fehlt (Sa 02.01.)', now: '2027-01-02T10:00:00Z', ltd: '2026-12-30', wantExpected: '2026-12-31', wantShown: true },
  // T2 Einzelfaelle aus UIQ-AUSLOESER-85 §15.1 a (Freitagslauf fehlt)
  { id: 'T2 Sa 12.12.2026 23:30 UTC, Fr-Lauf fehlt', now: '2026-12-12T23:30:00Z', ltd: '2026-12-10', wantExpected: '2026-12-11', wantShown: true },
  { id: 'T2 Sa 11.07.2026 22:30 UTC, Fr-Lauf fehlt', now: '2026-07-11T22:30:00Z', ltd: '2026-07-09', wantExpected: '2026-07-10', wantShown: true },
  { id: 'T2 Mo 14.12.2026 23:30 UTC, Daten Fr aktuell', now: '2026-12-14T23:30:00Z', ltd: '2026-12-11', wantExpected: '2026-12-11', wantShown: false },
  // Stichzeit 03:37 UTC unveraendert
  { id: 'Stichzeit Di 15.12.2026 03:36 UTC', now: '2026-12-15T03:36:00Z', ltd: '2026-12-11', wantExpected: '2026-12-11', wantShown: false },
  { id: 'Stichzeit Di 15.12.2026 03:37 UTC', now: '2026-12-15T03:37:00Z', ltd: '2026-12-11', wantExpected: '2026-12-14', wantShown: true },
  // T3 Gueltigkeitsgrenze
  { id: 'T3 kein Hinweis innerhalb der Liste (Mi 29.12.2027)', now: '2027-12-29T10:00:00Z', ltd: '2027-12-20', wantExpected: '2027-12-28', wantShown: true, wantHint: false },
  { id: 'T3 Hinweis jenseits der Liste (Mi 05.01.2028)', now: '2028-01-05T10:00:00Z', ltd: '2027-12-20', wantExpected: '2028-01-04', wantShown: true, wantHint: true }
];

const outCases = cases.map(c => {
  const r = run(c.now, c.ltd);
  return Object.assign({ id: c.id, wantExpected: c.wantExpected, wantShown: c.wantShown, wantHint: c.wantHint }, r);
});

// Stundenraster: je eine Woche Winter und Sommer, je Stunde der erwartete Tag
const raster = [];
for (const start of ['2026-12-07T00:30:00Z', '2026-07-06T00:30:00Z']) {
  const t0 = RealDate.parse(start);
  for (let h = 0; h < 7 * 24; h++) {
    const iso = new RealDate(t0 + h * 3600e3).toISOString();
    raster.push([iso, run(iso, '1900-01-01').expected]);
  }
}

// T4: isTradingDay() wortgleich zu v519
const V519_IS_TRADING_DAY = "function isTradingDay(date) {\n  var day = date.getDay(); // 0=So, 6=Sa\n  if (day === 0 || day === 6) return false;\n  // ISO-Datum für Feiertagsvergleich\n  var iso = date.toISOString().slice(0, 10);\n  return US_HOLIDAYS.indexOf(iso) === -1;\n}";
const isTradingDayUnchanged = fnSource('isTradingDay') === V519_IS_TRADING_DAY;

process.stdout.write(JSON.stringify({ cases: outCases, raster, isTradingDayUnchanged }));
