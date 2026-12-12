#!/usr/bin/env node
/*
 * Tests zu uiq-tracker #112 (v519.2): Cache-First des Morning Briefings.
 *
 * Laedt US_HOLIDAYS, isTradingDayUTC(), BRIEFING_SESSION_CUTOFF_UTC, briefingReferenceDayUTC()
 * und _briefingCacheUsable() direkt aus index.html (Klammer-Abgleich nach Name) und fuehrt
 * sie in einer vm-Sandbox aus. Kein Netz. Jeder Lauf in drei Zeitzonen (UTC, Europe/Berlin,
 * America/New_York); die Ergebnisse muessen gleich sein.
 *   C1 Referenztag identisch mit referenceTradingDay() aus ko-watchdog.js (WATCHDOG_PATH,
 *      Standard ../ko-aggregator/workers/ko-watchdog/ko-watchdog.js) fuer jede halbe Stunde
 *      15.12.2025–31.12.2027 (Gueltigkeit der Client-Feiertagsliste).
 *   C2 Kanonischer Freitagsstand (referenceDay 2026-12-11) gilt Sa 12.12., So 13.12. und
 *      Mo 14.12. bis 21:29 UTC; ab Mo 21:30 UTC nicht mehr.
 *   C3 role 'late'/'rejected', aelterer referenceDay, fehlendes Briefing -> nicht verwendbar.
 *   C3b Vorhandenes, aber unvollstaendiges briefingMeta ({}, nur role, null, falscher Typ)
 *      ist nie verwendbar, auch bei generated = heute (REVIEW-03).
 *   C4 Altbestand ohne das Feld briefingMeta: bisherige Regel (generated = heutiger UTC-Tag).
 *   C5 Hinweis "Kein verifizierter Marktstand …" nur bei Inhalten mit briefingMeta ohne gueltigen
 *      Stand (Entscheidung Axel 11.12.2026).
 *   C6 Ersatztext-Vorrang (REVIEW-05): Briefing > Fehlversuch > Hinweis; Hinweis auch bei
 *      Inhalt mit briefingMeta, aber ok=false/ohne Briefing.
 * Aufruf: node tests/briefing-cache-112.test.js     Exit 1 bei jedem Fehler.
 * Gegenprobe: INDEX_PATH=<index.html v519.1> node tests/briefing-cache-112.test.js (muss scheitern)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const indexPath = process.env.INDEX_PATH || path.join(__dirname, '..', 'index.html');
const watchdogPath = process.env.WATCHDOG_PATH ||
  path.join(__dirname, '..', '..', 'ko-aggregator', 'workers', 'ko-watchdog', 'ko-watchdog.js');
const TZS = ['UTC', 'Europe/Berlin', 'America/New_York'];

if (!process.env.CACHE112_CHILD) {
  const outs = {};
  let failed = 0;
  for (const tz of TZS) {
    const r = spawnSync(process.execPath, [__filename], {
      env: Object.assign({}, process.env, { TZ: tz, CACHE112_CHILD: '1', INDEX_PATH: indexPath, WATCHDOG_PATH: watchdogPath }),
      encoding: 'utf8'
    });
    process.stdout.write(`--- TZ=${tz}\n` + r.stdout + (r.stderr || ''));
    if (r.status !== 0) failed++;
    outs[tz] = (r.stdout.match(/^RESULT (.*)$/m) || [])[1];
  }
  const same = TZS.every(tz => outs[tz] && outs[tz] === outs[TZS[0]]);
  console.log(same ? 'OK    Ergebnisse in allen Zeitzonen gleich' : 'FAIL  Ergebnisse je Zeitzone verschieden');
  if (!same) failed++;
  console.log(failed ? `\n${failed} Fehler` : '\nalle bestanden');
  process.exit(failed ? 1 : 0);
}

// ---------------------------------------------------------------------------
const src = fs.readFileSync(indexPath, 'utf8');
function grab(name, kind) {
  const start = kind === 'var' ? src.indexOf('var ' + name + ' =') : src.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('nicht gefunden: ' + name);
  if (kind === 'var') return src.slice(start, src.indexOf(';', start) + 1);
  let i = src.indexOf('{', start), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(start, i + 1);
}
const code = [grab('US_HOLIDAYS', 'var'), grab('isTradingDayUTC'), grab('BRIEFING_SESSION_CUTOFF_UTC', 'var'),
  grab('briefingReferenceDayUTC'), grab('_briefingCacheUsable'), grab('_briefingCacheNotice'), grab('_briefingMissingText')].join('\n');
const sb = {};
vm.createContext(sb);
vm.runInContext(code + '\nthis.R = briefingReferenceDayUTC; this.U = _briefingCacheUsable; this.N = _briefingCacheNotice; this.M = _briefingMissingText;', sb);

// Watchdog-Funktion laden
const wsrc = fs.readFileSync(watchdogPath, 'utf8').replace(/export default/, 'const __def =');
const wsb = { console: { log() {} } };
vm.createContext(wsb);
vm.runInContext(wsrc + '\nthis.WR = referenceTradingDay;', wsb);

let fails = 0;
const results = [];
function check(name, cond, info) {
  if (cond) { console.log('OK    ' + name); } else { fails++; console.log('FAIL  ' + name + (info ? ': ' + info : '')); }
  results.push(name + '=' + (cond ? 1 : 0));
}

// C1
let t = Date.UTC(2025, 11, 15), end = Date.UTC(2028, 0, 1), n = 0;
const diffs = [];
for (; t < end; t += 30 * 60 * 1000) {
  const d = new Date(t);
  const a = sb.R(d), b = wsb.WR(d);
  if (a !== b) diffs.push(d.toISOString() + ' ' + a + '/' + b);
  n++;
}
check(`C1 Referenztag = Watchdog (${n} Zeitpunkte)`, diffs.length === 0, diffs.slice(0, 3).join('; '));

// C2
const fri = { ok: true, briefing: 'x', generated: '2026-12-11T22:05:00Z',
  briefingMeta: { referenceDay: '2026-12-11', role: 'canonical' } };
const at = s => new Date(s);
check('C2 Sa 12.12. 08:00 UTC', sb.U(fri, at('2026-12-12T08:00:00Z')) === true);
check('C2 So 13.12. 20:00 UTC', sb.U(fri, at('2026-12-13T20:00:00Z')) === true);
check('C2 Mo 14.12. 07:00 UTC', sb.U(fri, at('2026-12-14T07:00:00Z')) === true);
check('C2 Mo 14.12. 21:29 UTC', sb.U(fri, at('2026-12-14T21:29:00Z')) === true);
check('C2 Mo 14.12. 21:30 UTC -> nicht mehr', sb.U(fri, at('2026-12-14T21:30:00Z')) === false);
check('C2 Fr 11.12. 22:10 UTC', sb.U(fri, at('2026-12-11T22:10:00Z')) === true);

// C3
const late = JSON.parse(JSON.stringify(fri)); late.briefingMeta.role = 'late';
const rej = JSON.parse(JSON.stringify(fri)); rej.briefingMeta.role = 'rejected';
const old = JSON.parse(JSON.stringify(fri)); old.briefingMeta.referenceDay = '2026-12-10';
const nob = JSON.parse(JSON.stringify(fri)); delete nob.briefing;
const nok = JSON.parse(JSON.stringify(fri)); nok.ok = false;
const now = at('2026-12-12T08:00:00Z');
check('C3 role late', sb.U(late, now) === false);
check('C3 role rejected', sb.U(rej, now) === false);
check('C3 aelterer referenceDay', sb.U(old, now) === false);
check('C3 ohne Briefing', sb.U(nob, now) === false);
check('C3 ok false', sb.U(nok, now) === false);
check('C3 null', sb.U(null, now) === false);

// C3b (REVIEW-03): vorhandenes, aber unvollstaendiges briefingMeta -> nie verwendbar,
// auch wenn generated heute ist
const todayGen = { ok: true, briefing: 'x', generated: '2026-12-12T04:17:42Z' };
const at12 = at('2026-12-12T08:00:00Z');
for (const [lbl, bm] of [['{}', {}], ['nur role rejected', { role: 'rejected' }], ['nur role canonical', { role: 'canonical' }],
                          ['null', null], ['referenceDay Zahl', { role: 'canonical', referenceDay: 20261211 }]]) {
  const x = Object.assign({}, todayGen, { briefingMeta: bm });
  check('C3b briefingMeta ' + lbl, sb.U(x, at12) === false);
}

// C4
const legacy = { ok: true, briefing: 'x', generated: '2026-12-12T04:17:42Z' };
check('C4 Altbestand heute', sb.U(legacy, at('2026-12-12T08:00:00Z')) === true);
check('C4 Altbestand gestern', sb.U(legacy, at('2026-12-13T08:00:00Z')) === false);

// C5 Hinweis ohne verifizierten Stand (Entscheidung Axel 11.12.2026)
const thu = JSON.parse(JSON.stringify(fri)); thu.briefingMeta.referenceDay = '2026-12-10';
check('C5 kein Hinweis bei gueltigem Stand', sb.N(fri, at('2026-12-12T08:00:00Z')) === null);
check('C5 Hinweis bei Vortagsstand', sb.N(thu, at('2026-12-12T08:00:00Z')) ===
  'Kein verifizierter Marktstand für den Referenztag 2026-12-11 – Server-Briefing nicht verfügbar.');
check('C5 kein Hinweis bei Altbestand ohne briefingMeta', sb.N(legacy, at('2026-12-13T08:00:00Z')) === null);
check('C5 kein Hinweis ohne Snapshot', sb.N(null, at('2026-12-12T08:00:00Z')) === null);

// C6 Vorrang der Ersatztexte (REVIEW-05): Briefing > Fehlversuch > Hinweis > null
const note = 'Kein verifizierter Marktstand für den Referenztag 2026-12-11 – Server-Briefing nicht verfügbar.';
check('C6 Briefing vorhanden -> null', sb.M({ kiBriefing: 'x', kiBriefingNotice: note }) === null);
check('C6 Fehlversuch vor Hinweis', sb.M({ kiBriefingFailed: true, kiError: 'HTTP 500', kiBriefingNotice: note }) ===
  'Eigener KI-Aufruf fehlgeschlagen: HTTP 500');
check('C6 nur Hinweis', sb.M({ kiBriefingNotice: note }) === note);
check('C6 nichts -> null', sb.M({}) === null);
// Hinweis auch fuer Inhalt mit briefingMeta, aber ok=false/ohne Briefing
check('C6 Hinweis bei ok=false mit briefingMeta', sb.N({ ok: false, briefingMeta: { role: 'rejected' } }, at('2026-12-12T08:00:00Z')) === note);

console.log('RESULT ' + results.join(','));
process.exit(fails ? 1 : 0);
