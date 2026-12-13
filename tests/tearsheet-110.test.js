#!/usr/bin/env node
/*
 * Tests zu uiq-tracker #110, Schritt 3-C (v520): Morning-Tearsheet aus einem Datenstand.
 * Konzept 04 (Abnahme Axel 12.12.2026) §3–§9.
 *
 * Laedt die Tearsheet-Funktionen (_ts*), briefingReferenceDayUTC() und _briefingCacheUsable()
 * direkt aus index.html (Klammer-Abgleich nach Name) und fuehrt sie in einer vm-Sandbox aus.
 * Kein Netz, kein DOM. Jeder Lauf in zwei Zeitzonen (UTC, Europe/Berlin); Ergebnisse gleich.
 *   E1 Gueltiger Snapshot: Ampeln, Regime, Faktoren nur vom Server (abweichende Client-Werte
 *      wirken nicht, B3/B14); Kopf mit Referenztag/Handelstag/Erzeugung (B1); keine Meldung.
 *   E2 Vertrag K/G: jedes Pflichtfeld einzeln verletzt -> kein Datenstand, keine Ampeln,
 *      Meldung "unvollständig".
 *   E3 Block T: {} / _error / einzelnes ungueltiges Unterfeld -> nur betroffene Zeilen "—",
 *      Ampeln und KI-Text bleiben, Nebenhinweis sichtbar; String-Faktoren bleiben erhalten.
 *   E4 VVIX/SKEW zeigen das Server-Label (Rohwert + Z/Perzentil), nicht den Z-Wert allein (B8).
 *   E5 DIX: dixSource *_fallback -> keine SqueezeMetrics-DIX-Zeile, GEX bleibt; FINRA-Proxy mit
 *      Stand; fehlende Quelle -> "—". PCR mit Quelle und Signal. Treasury mit Server-Bezeichnung.
 *   E6 Meldungsvorrang: eigener KI-Fehler > nicht abrufbar/uebersprungen > unvollstaendig >
 *      nicht verifiziert; Nebenhinweis steht neben einer Hauptmeldung, nie an ihrer Stelle.
 *   E7 Ohne Snapshot: keine Ampeln (auch wenn der KI-Text Ampel-Zeichen enthaelt), Live-Werte
 *      gekennzeichnet, Herkunftszeile "Eigenes Briefing"; aelterer eigener Stand mit Datum.
 *   E8 Projektion rekursiv eingefroren (auch Arrays/verschachtelte Objekte).
 *   E9 JSON-Export nur aus der Projektion (keine KoMarketState-Werte), mit Metadaten; Render
 *      maskiert HTML; null erscheint als "—", 0 als 0.
 *   E10 Zeitachse: Fr nach Schluss, Sa, So, Mo vor/nach 21:30 UTC (Winter- und Sommerzeitwoche),
 *      US-Feiertag, Jahreswechsel; Liste nach 2027: kein Fehler, Feiertag 2028 wird nicht erkannt
 *      (dokumentiertes Verhalten, Pflege ueber #91).
 *   E11 Unbekannter Strategieschluessel: Anzeige mit Rohname, Konsolenwarnung.
 *   E12 Laufreihenfolge (Client-Sicht): aelterer Handelstag / late-Rolle nicht zulaessig.
 *   E3 (v520-Nachtrag, REVIEW-06): Wertebereiche je Feld (PCR > 0, Prozent 0–100, Zaehler ganzzahlig >= 0),
 *      einzelnes fehlendes Pflichtfeld -> Nebenhinweis; optionale Felder (dixSource, Sektor-Werte) nicht.
 *   E14 Fehler-Fallback des Tearsheets maskiert den KI-Text (XSS).
 *   E15 Sektor-RS-Zeile des eigenen Prompts: fehlender Wert "n/v", nie 0.
 *   E16 Gespeicherter KI-Fehl-/Hinweiszustand laesst sich ueber openCachedBriefing wieder oeffnen.
 *   E17 Startseiten-Vorschau maskiert den KI-Text vor dem Basis-Markdown.
 *   E16b Wartepfad von openCachedBriefing ohne MCM-Kontext (Timer-Attrappen).
 *   E18 Ein Cache-Schluessel nach lokalem Kalendertag fuer alle Stellen; ko-home.js-Pin v1.0.2.
 *   E20 Einmalige Uebernahme eines am heutigen lokalen Tag unter dem UTC-Schluessel gespeicherten Eintrags.
 *   E19 Dark-Pool-Box: nur DIX-Proxy 0..100 mit bekannter FINRA-Quelle, mit Stand.
 *   E13 VERHALTENS-GEGENPROBE: showMorningTearsheet() und saveTearsheetJSON() mit Attrappen fuer
 *      DOM, KoMarketState (abweichende Client-Ampel), _kvMasterData und Blob. Prueft die bekannten
 *      Fehler: Ampeln weichen von strategyGates ab (B3/B14), Kopf zeigt Renderzeit statt Handelstag
 *      (B1), JSON enthaelt KoMarketState-Werte, DIX-Quelle finra_regsho_csv ohne Stand. Laeuft in
 *      beiden Staenden; am Stand v519.2 muss E13 scheitern (nicht nur am Fehlen neuer Funktionen).
 * Aufruf: node tests/tearsheet-110.test.js     Exit 1 bei jedem Fehler.
 * Gegenprobe: INDEX_PATH=<index.html v519.2> node tests/tearsheet-110.test.js (muss scheitern)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');

const indexPath = process.env.INDEX_PATH || path.join(__dirname, '..', 'index.html');
const TZS = ['UTC', 'Europe/Berlin'];

if (!process.env.TS110_CHILD) {
  const outs = {};
  let failed = 0;
  for (const tz of TZS) {
    const r = spawnSync(process.execPath, [__filename], {
      env: Object.assign({}, process.env, { TZ: tz, TS110_CHILD: '1', INDEX_PATH: indexPath }), encoding: 'utf8'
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
  if (kind === 'var') {
    let i = src.indexOf('=', start) + 1, depth = 0;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === '{' || c === '[' || c === '(') depth++;
      else if (c === '}' || c === ']' || c === ')') depth--;
      else if (c === ';' && depth === 0) break;
    }
    return src.slice(start, i + 1);
  }
  let i = src.indexOf('{', src.indexOf(')', start)), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) break; }
  }
  return src.slice(start, i + 1);
}
// E13 laeuft zuerst und unabhaengig vom Laden der neuen Funktionen (Gegenprobe gegen v519.2)
function grabOpt(name, kind) { try { return grab(name, kind); } catch (e) { return ''; } }
let fails = 0;
const results = [];
function ok(cond, msg) { results.push((cond ? 1 : 0) + msg); if (!cond) { fails++; console.log('FAIL  ' + msg); } else console.log('OK    ' + msg); }
{
  const html = [], blobs = [];
  const sb2 = {
    console: { warn() {}, log() {} },
    document: { getElementById: () => null, body: { insertAdjacentHTML: (w, h) => html.push(h), style: {} },
                createElement: () => ({ click() {} }) },
    URL: { createObjectURL: () => 'blob:' },
    Blob: function (parts) { blobs.push(parts.join('')); },
    KoMarketState: { _lastRegime: 'BULL_QUIET', _lastMetrics: { vvix_raw: 1, term_structure: 'CONTANGO' },
      STRATEGY_LABELS: { ko: 'KO-Zertifikat' }, STRATEGY_ORDER: ['ko'],
      getStrategyGates: () => ({ label: 'Bull', action: 'Offensiv', color: 'green', description: '', strategies: { ko: { color: 'green', active: true } } }) },
    _kvMasterData: { meta: { last_trading_day: '2026-12-11', generated: '2026-12-12T11:46:38Z' }, market: {} },
    _sektorData: []
  };
  sb2.window = sb2;
  sb2.window._alphaData = { market: { dixGex: { dixEtfBasket: 54.81, dixEtfBasketSource: 'finra_regsho_csv', dixEtfBasketDate: '2026-12-11' } } };
  vm.createContext(sb2);
  const names = ['US_HOLIDAYS', 'US_HOLIDAYS_VALID_THROUGH', 'BRIEFING_SESSION_CUTOFF_UTC', 'TS_REGIMES', 'TS_GATE_VALUES',
    'TS_MAX_FUTURE_MS', 'TS_MAX_AGE_DAYS', 'TS_BLOCK_SCHEMA', 'TS_SECTOR_SCHEMA', 'TS_FACTOR_ROWS'].map(v => grabOpt(v, 'var'));
  const fns = ['isTradingDayUTC', 'briefingReferenceDayUTC', '_briefingCacheUsable', '_briefingCacheNotice', '_briefingMissingText',
    '_escHtml112', '_tsFinite', '_tsIsoDayOk', '_tsIsoTsMs', '_tsContractCore', '_tsClean', '_tsBlock', '_tsFactorRow',
    '_tsDeepFreeze', '_tsBuildProjection', '_tsEsc', '_tsRenderHtml', '_tsInputFromResults', '_tsExportObject',
    'showMorningTearsheet', 'saveTearsheetJSON'].map(f => grabOpt(f));
  let loaded = true;
  try { vm.runInContext(names.concat(fns).join('\n'), sb2); } catch (e) { loaded = false; console.log('   E13 Ladefehler: ' + e.message); }
  const SNAP = { ok: true, briefing: 'Text', generated: '2026-12-12T11:46:38Z', last_trading_day: '2026-12-11',
    briefingMeta: { referenceDay: '2026-12-11', role: 'canonical' }, regime: 'STRESS_UNSTABLE',
    strategyGates: { action: 'Defensiv', strategies: { ko: 'red' }, downgrades: [] },
    marketContext: { factors: { vix: { value: 23.25, signal: 'caution' } } },
    tearsheet: { version: 1, dixGex: { dixEtfBasket: 54.81, dixEtfBasketSource: 'finra_regsho_csv', dixEtfBasketDate: '2026-12-11' } } };
  let h = '', j = '';
  if (loaded) {
    try {
      // Uhr der Sandbox auf So 13.12.2026 09:00 UTC (Referenztag Fr 11.12.)
      vm.runInContext('(function(){var _D=Date;var T=_D.parse("2026-12-13T09:00:00Z");Date=function(a){return arguments.length?new _D(a):new _D(T);};Date.now=function(){return T;};Date.parse=_D.parse;Date.UTC=_D.UTC;Date.prototype=_D.prototype;})();', sb2);
      sb2.showMorningTearsheet({ date: '2026-12-13', time: '10:00', kiBriefing: 'Text', kiBriefingOrigin: 'server',
        serverSnapshot: SNAP, serverSnapshotStatus: 'ok' });
      h = html.join('');
      sb2.KoMarketState._lastRegime = 'POST_PANIC_REVERSION';
      sb2.saveTearsheetJSON();
      j = blobs.join('');
    } catch (e) { console.log('   E13 Laufzeitfehler: ' + e.message); }
  }
  ok(/🔴 KO-Zertifikat/.test(h) && !/🟢 KO-Zertifikat/.test(h), 'E13 Gegenprobe B3/B14: Ampel laut strategyGates, nicht Client');
  ok(/Handelstag 2026-12-11/.test(h) && /erzeugt 2026-12-12 11:46:38 UTC/.test(h), 'E13 Gegenprobe B1: Kopf mit Handelstag/Erzeugung');
  ok(j.length > 0 && !/POST_PANIC_REVERSION|BULL_QUIET|vvix_raw/.test(j), 'E13 Gegenprobe: JSON ohne KoMarketState-Werte');
  ok(/DIX-Proxy \(FINRA Off-Exchange-Short-Volume-Quote\)<\/td>[^<]*<td[^>]*>54\.81 % · Stand 2026-12-11/.test(h), 'E13 Gegenprobe: DIX-Quelle finra_regsho_csv mit Stand');
}

const VARS = ['US_HOLIDAYS', 'US_HOLIDAYS_VALID_THROUGH', 'BRIEFING_SESSION_CUTOFF_UTC', 'TS_REGIMES', 'TS_GATE_VALUES',
  'TS_MAX_FUTURE_MS', 'TS_MAX_AGE_DAYS', 'TS_BLOCK_SCHEMA', 'TS_SECTOR_SCHEMA', 'TS_FACTOR_ROWS'];
const FNS = ['isTradingDayUTC', 'briefingReferenceDayUTC', '_briefingCacheUsable', '_escHtml112', '_tsFinite',
  '_tsIsoDayOk', '_tsIsoTsMs', '_tsContractCore', '_tsClean', '_tsBlock', '_tsFactorRow', '_tsDeepFreeze',
  '_tsBuildProjection', '_tsEsc', '_tsRenderHtml', '_tsExportObject'];
const warnings = [];
const sb = { console: { warn: (...a) => warnings.push(a.join(' ')), log() {} } };
vm.createContext(sb);
try { vm.runInContext(VARS.map(v => grab(v, 'var')).concat(FNS.map(f => grab(f))).join('\n') +
  '\nthis.P = _tsBuildProjection; this.H = _tsRenderHtml; this.X = _tsExportObject; this.R = briefingReferenceDayUTC;' +
  ' this.K = _tsContractCore;', sb); } catch (e) {
  ok(false, 'Laden der Tearsheet-Funktionen: ' + e.message);
  console.log('RESULT ' + results.join(','));
  process.exit(1);
}

const clone = o => JSON.parse(JSON.stringify(o));

const R = '2026-12-11';
const NOW = new Date('2026-12-13T09:00:00Z');   // Sonntag -> Referenztag Fr 11.12.
const LABELS = { ko: 'KO-Zertifikat', csp_wheel: 'CSP/Wheel', dividend: 'Dividend Growth' };
function snap() {
  return {
    ok: true, briefing: 'Marktlage: defensiv.', generated: '2026-12-12T11:46:38Z', last_trading_day: R,
    briefingMeta: { referenceDay: R, role: 'canonical', canonicalKey: 'daily_market_snapshot:' + R },
    regime: 'STRESS_UNSTABLE',
    strategyGates: { action: 'Defensiv positionieren', strategies: { ko: 'red', csp_wheel: 'amber', dividend: 'green' },
                     downgrades: [{ strategy: 'csp_wheel', from: 'green', to: 'amber', factor: 'vix' }] },
    marketContext: { factors: {
      vix: { value: 23.25, signal: 'caution' },
      vvix: { value: 0.4, signal: 'ok', label: 'VVIX: 106.25 Indexpunkte (Z-Score 0.40)' },
      skew: { value: 70, signal: 'ok', label: 'SKEW: 140.92 Indexpunkte (Perzentil 70)' },
      fear_greed: { value: 30, signal: 'caution' }, treasury_stress: { value: 42, signal: 'caution' },
      intermarket_score: { value: 'steigend', signal: null }, ndx_breadth: { value: 38, signal: 'risk' },
      bull_indicator: { value: 0, signal: 'ok' } } },
    tearsheet: { version: 1,
      vixTerm: { vix: 23.25, vix3m: 24.22, ratio_3m_spot: 1.042, structure: 'CONTANGO', signal: 'ERHÖHT' },
      pcr: { pcr: 1.11, source: 'vix_proxy', proxy: true, signal: 'ÜBERVERKAUFT', date: 'proxy' },
      dixGex: { dix: 43.67, gex: 1.066, date: R, source: 'squeezemetrics', dixSource: null, proxy: false,
                dixEtfBasket: 54.81, dixEtfBasketDate: R, dixEtfBasketSource: 'finra_regsho_csv', dixEtfBasketSize: 4 },
      iosMarket: { iosMarketScore: 49, iosMarketRating: 'NO', iosMarketDecision: 'DEFENSIV', iosMarketMode: 'DEFENSIV',
                   iosMarketTrend: 15, iosMarketBreadth: 20, iosMarketRisk: 4, iosMarketMom: 7, iosMarketRotation: 3 },
      distributionDays: { dd_spy: 8, dd_qqq: 8, dd_max: 8, dd_score: 33, dd_alert: true, dd_severity: 'Danger', dd_lookback: 25 },
      sectorRS: { SEC_A: { rs5: 0.18, rs20: -3.34, rs60: -9.63, trend: 'steigend' }, SEC_B: { rs5: -1, rs20: 2, rs60: null, trend: 'fallend' } } }
  };
}
// Client-Werte, die bewusst abweichen (duerfen im Server-Fall nicht erscheinen)
const LIVE = { vix: { value: 99, signal: 'risk' }, fear_greed: { value: 88, signal: 'ok' } };
function proj(s, extra) {
  return sb.P(Object.assign({ snap: s, snapStatus: s ? 'ok' : 'none', now: NOW, referenceDay: sb.R(NOW),
    kiText: s ? s.briefing : null, kiOrigin: s ? 'server' : null, liveFactors: LIVE, labels: LABELS }, extra || {}));
}
const fval = (p, id) => (p.factors.find(f => f.id === id) || {}).value;

// ── E1 ──
{
  ok(sb.R(NOW) === R, 'E1 Referenztag So 13.12. = Fr 11.12.');
  const p = proj(snap());
  ok(p.origin === 'server' && p.datenstand === true && p.headline === null, 'E1 Server-Stand, Datenstand, keine Meldung');
  ok(JSON.stringify(p.gates.strategies.map(s => [s.key, s.color])) === JSON.stringify([['ko', 'red'], ['csp_wheel', 'amber'], ['dividend', 'green']]),
     'E1 Ampeln exakt laut strategyGates');
  ok(p.gates.note === 'Ampeln laut Server-Regelwerk (Track Record)' && p.gates.downgrades.length === 1, 'E1 Hinweis Server-Regelwerk, Downgrades');
  ok(fval(p, 'vix') === '23.25' && fval(p, 'fear_greed') === '30', 'E1 abweichende Client-Werte wirken nicht (B3/B14)');
  ok(p.regime === 'STRESS_UNSTABLE' && p.referenceDay === R && p.tradingDay === R && p.generated === '2026-12-12T11:46:38Z', 'E1 Zeitachse getrennt');
  const h = sb.H(p);
  ok(/Referenztag 2026-12-11 · Handelstag 2026-12-11 · erzeugt 2026-12-12 11:46:38 UTC/.test(h) && /angezeigt 2026-12-13 09:00 UTC/.test(h),
     'E1 Kopf: Datenstand statt Renderzeit (B1), Renderzeit getrennt');
  ok(h.indexOf('id="ts-gates"') > 0 && h.indexOf('id="ts-partial"') < 0 && h.indexOf('id="ts-headline"') < 0, 'E1 Render: Ampeln, kein Nebenhinweis');
  ok(!/Dark Pool|QQQ Markov|Shiller|CAPE|DIX Z|GEX \(AAPL|Teildaten|Minimaldaten/.test(h), 'E1 entfallene Zeilen fehlen');
}
// ── E2 ──
{
  const cases = [
    ['ok false', s => { s.ok = false; }], ['briefing leer', s => { s.briefing = ' '; }],
    ['Datum unmoeglich', s => { s.last_trading_day = '2026-02-30'; s.briefingMeta.referenceDay = '2026-02-30'; }],
    ['Handelstag != referenceDay', s => { s.last_trading_day = '2026-12-10'; }],
    ['generated ohne Z', s => { s.generated = '2026-12-12T11:46:38'; }], ['generated nur Datum', s => { s.generated = '2026-12-12'; }],
    ['generated ungueltig', s => { s.generated = '2026-12-12T25:61:00Z'; }],
    ['generated Zukunft', s => { s.generated = '2026-12-13T09:11:00Z'; }],
    ['generated vor Handelstag', s => { s.generated = '2026-12-10T23:00:00Z'; }],
    ['generated > 4 Tage', s => { s.generated = '2026-12-16T00:00:00Z'; }],
    ['regime leer', s => { s.regime = ''; }], ['regime -', s => { s.regime = '-'; }], ['regime unbekannt', s => { s.regime = 'FOO'; }],
    ['strategyGates fehlt', s => { delete s.strategyGates; }], ['action fehlt', s => { delete s.strategyGates.action; }],
    ['downgrades kein Array', s => { s.strategyGates.downgrades = {}; }], ['strategies leer', s => { s.strategyGates.strategies = {}; }],
    ['Ampelwert unbekannt', s => { s.strategyGates.strategies.ko = 'blue'; }],
    ['factors fehlt', s => { delete s.marketContext; }], ['factors leer', s => { s.marketContext.factors = {}; }]
  ];
  let allOk = true;
  for (const [name, mut] of cases) {
    const s = snap(); mut(s);
    const k = sb.K(s, NOW);
    const p = proj(s);
    const good = !k.ok && p.gates === null && p.datenstand === false && p.blocks === null && p.ki === null &&
      p.headline && (p.headline.kind === 'incomplete' || p.headline.kind === 'not_verified');
    if (!good) { allOk = false; console.log('   Fall nicht korrekt: ' + name + ' -> ' + JSON.stringify(k) + ' ' + JSON.stringify(p.headline)); }
  }
  ok(allOk, 'E2 jedes K/G-Pflichtfeld einzeln verletzt -> kein Datenstand (' + cases.length + ' Faelle)');
  const s = snap(); s.strategyGates.strategies = {};
  ok(proj(s).headline.kind === 'incomplete', 'E2 zulaessiger, aber unvollstaendiger Stand -> Meldung "unvollständig"');
  ok(sb.K(snap(), new Date('2026-12-12T11:40:00Z')).ok === true, 'E2 generated bis 10 Min. in der Zukunft toleriert');
}
// ── E3 ──
{
  const a = snap(); a.tearsheet = {};
  const pa = proj(a);
  ok(pa.gates !== null && pa.ki && pa.partialNotice === true && pa.blocks.vixTerm === null && pa.blocks.sectorRS === null, 'E3 tearsheet {} -> Zeilen fehlen, Ampeln/KI bleiben');
  const b = snap(); b.tearsheet = { version: 1, _error: 'TypeError: x' };
  ok(proj(b).gates !== null && proj(b).partialNotice === true && proj(b).blocks.pcr === null, 'E3 tearsheet._error -> wie fehlend');
  const c = snap(); c.tearsheet.iosMarket.iosMarketScore = 'neunundvierzig'; c.tearsheet.pcr = 'kaputt';
  const pc = proj(c);
  ok(pc.blocks.iosMarket.iosMarketScore === null && pc.blocks.iosMarket.iosMarketTrend === 15 && pc.blocks.pcr === null &&
     pc.blocks.vixTerm.ratio_3m_spot === 1.042 && pc.partialNotice === true, 'E3 nur betroffene Werte fehlen');
  // REVIEW-06 Befund 1: Wertebereiche (Konzept 04 §3) und fehlende Pflichtfelder
  const rangeCases = [
    ['pcr', 'pcr', 0], ['pcr', 'pcr', -1], ['vixTerm', 'ratio_3m_spot', 0], ['dixGex', 'dix', 100.5], ['dixGex', 'dix', -0.1],
    ['dixGex', 'dixEtfBasket', 101], ['dixGex', 'dixEtfBasketSize', 2.5], ['iosMarket', 'iosMarketScore', 120],
    ['iosMarket', 'iosMarketScore', -1], ['distributionDays', 'dd_max', -1], ['distributionDays', 'dd_spy', 2.5],
    ['distributionDays', 'dd_lookback', 'x']
  ];
  const badRange = rangeCases.filter(([b, f, v]) => { const x = snap(); x.tearsheet[b][f] = v; const px = proj(x);
    return !(px.blocks[b][f] === null && px.partialNotice === true && px.gates !== null); });
  ok(badRange.length === 0, 'E3 Wert ausserhalb des Bereichs -> "—" und Nebenhinweis (' + rangeCases.length + ' Faelle)' + (badRange.length ? ' FEHLT: ' + JSON.stringify(badRange) : ''));
  const edge = snap(); edge.tearsheet.dixGex.dix = 0; edge.tearsheet.dixGex.dixEtfBasket = 100; edge.tearsheet.iosMarket.iosMarketScore = 0;
  edge.tearsheet.distributionDays.dd_max = 0; edge.tearsheet.dixGex.gex = -2.5;
  const pe = proj(edge);
  ok(pe.partialNotice === false && pe.blocks.dixGex.dix === 0 && pe.blocks.dixGex.dixEtfBasket === 100 && pe.blocks.dixGex.gex === -2.5 &&
     pe.blocks.distributionDays.dd_max === 0, 'E3 Grenzwerte 0/100 und negatives GEX gueltig');
  const nu = snap(); nu.tearsheet.vixTerm.ratio_3m_spot = null; const pn = proj(nu);
  ok(pn.partialNotice === true && pn.blocks.vixTerm.ratio_3m_spot === null && pn.blocks.vixTerm.vix === 23.25, 'E3 einzelnes Pflichtfeld null -> Nebenhinweis');
  const un = snap(); delete un.tearsheet.distributionDays.dd_severity;
  ok(proj(un).partialNotice === true, 'E3 einzelnes Pflichtfeld fehlt -> Nebenhinweis');
  const op = snap(); op.tearsheet.dixGex.dixSource = null; op.tearsheet.sectorRS.SEC_B.rs60 = null;
  ok(proj(op).partialNotice === false, 'E3 optionale Felder (dixSource, Sektor-Werte) null -> kein Nebenhinweis');
  // REVIEW-07: sectorRS {} und fehlende Sektor-Schluessel sind Teilfehler; explizites null nicht
  const se = snap(); se.tearsheet.sectorRS = {};
  ok(proj(se).partialNotice === true && proj(se).gates !== null, 'E3 sectorRS {} -> Nebenhinweis');
  const sk = snap(); delete sk.tearsheet.sectorRS.SEC_A.rs20;
  const pk = proj(sk);
  ok(pk.partialNotice === true && pk.blocks.sectorRS.find(r => r.sym === 'SEC_A').rs20 === null, 'E3 fehlender Sektor-Schluessel -> Nebenhinweis');
  const so = snap(); so.tearsheet.sectorRS.SEC_A = {};
  ok(proj(so).partialNotice === true, 'E3 leeres Sektorobjekt -> Nebenhinweis');
  const sx = snap(); delete sx.tearsheet.dixGex.dixSource;
  ok(proj(sx).partialNotice === false, 'E3 dixSource fehlt ganz -> kein Nebenhinweis (Konzept 04 §1)');
  const d = snap(); delete d.tearsheet;
  ok(proj(d).gates !== null && proj(d).partialNotice === true, 'E3 Block fehlt ganz (Server < v5.51.0): Ampeln bleiben, Nebenhinweis');
  ok(fval(proj(snap()), 'intermarket_score') === 'steigend', 'E3 String-Faktorwert bleibt erhalten');
  const h = sb.H(pc);
  ok(h.indexOf('id="ts-partial"') > 0 && h.indexOf('id="ts-gates"') > 0, 'E3 Render: Nebenhinweis und Ampeln');
}
// ── E4 ──
{
  const p = proj(snap());
  ok(fval(p, 'vvix') === 'VVIX: 106.25 Indexpunkte (Z-Score 0.40)' && fval(p, 'skew') === 'SKEW: 140.92 Indexpunkte (Perzentil 70)',
     'E4 VVIX/SKEW mit Rohwert und Z/Perzentil (Server-Label)');
  const s = snap(); delete s.marketContext.factors.vvix.label;
  ok(fval(proj(s), 'vvix') === null, 'E4 ohne Label kein nackter Z-Wert unter "VVIX" (B8)');
}
// ── E5 ──
{
  let h = sb.H(proj(snap()));
  ok(/DIX-Proxy \(FINRA Off-Exchange-Short-Volume-Quote\)<\/td>[^<]*<td[^>]*>54\.81 % · Stand 2026-12-11/.test(h), 'E5 FINRA-Proxy mit Stand');
  ok(/DIX \(SqueezeMetrics\)<\/td>[^<]*<td[^>]*>43\.67 %/.test(h), 'E5 SqueezeMetrics-DIX ohne Fallback angezeigt');
  ok(/PCR<\/td>[^<]*<td[^>]*>1\.11 \[VIX-Proxy, Stand Server-Lauf\] \(ÜBERVERKAUFT\)/.test(h), 'E5 PCR mit Quelle und Signal');
  // REVIEW-06 Befund 3: PCR-Stand bei echter Quelle, alte FINRA-Kennung auch im Tearsheet
  const sc = snap(); sc.tearsheet.pcr = { pcr: 0.92, source: 'cboe', proxy: false, signal: 'NEUTRAL', date: '2026-12-11' };
  ok(/PCR<\/td>[^<]*<td[^>]*>0\.92 \[CBOE\] \(NEUTRAL\) · Stand 2026-12-11/.test(sb.H(proj(sc))), 'E5 PCR (CBOE) mit Stand');
  const sd = snap(); sd.tearsheet.dixGex.dixEtfBasketSource = 'finra_regshodaily';
  ok(/DIX-Proxy \(FINRA Off-Exchange-Short-Volume-Quote\)<\/td>[^<]*<td[^>]*>54\.81 % · Stand 2026-12-11/.test(sb.H(proj(sd))), 'E5 FINRA-Kennung finra_regshodaily im Tearsheet erkannt');
  ok(/id="ts-factors-origin"[^>]*>Stand: Server-Lauf vom 2026-12-12 11:46:38 UTC; die Faktoren tragen keinen eigenen Stichtag/.test(h), 'E5 Herkunftszeile der Faktoren');
  ok(/Treasury Stress \(MCM, Server, ohne Auktionsdaten\)<\/td>[^<]*<td[^>]*>42\/100/.test(h), 'E5 Treasury mit Server-Bezeichnung');
  const s = snap(); s.tearsheet.dixGex.dixSource = 'finra_regsho_csv_fallback';
  h = sb.H(proj(s));
  ok(/DIX \(SqueezeMetrics\)<\/td>[^<]*<td[^>]*>—/.test(h) && /GEX \(SqueezeMetrics\)<\/td>[^<]*<td[^>]*>1\.066 Mrd/.test(h),
     'E5 dixSource *_fallback -> keine SqueezeMetrics-DIX-Zeile, GEX bleibt');
  const t = snap(); t.tearsheet.dixGex.source = null; t.tearsheet.dixGex.dixEtfBasketSource = null;
  h = sb.H(proj(t));
  ok(/DIX \(SqueezeMetrics\)<\/td>[^<]*<td[^>]*>—/.test(h) && /DIX-Proxy[^<]*<\/td>[^<]*<td[^>]*>—/.test(h), 'E5 fehlende Quelle -> "—"');
}
// ── E6 ──
{
  const base = { snap: null, liveFactors: LIVE };
  ok(proj(null, Object.assign({}, base, { snapStatus: 'unreadable', kiFailed: true, kiError: 'Limit' })).headline.kind === 'ki_error', 'E6 KI-Fehler vor Lesefehler');
  ok(proj(null, Object.assign({}, base, { snapStatus: 'unreadable', snapReason: 'HTTP 503' })).headline.text === 'Server-Stand nicht abrufbar (HTTP 503)', 'E6 Lesefehler');
  ok(proj(null, Object.assign({}, base, { snapStatus: 'skipped' })).headline.kind === 'skipped', 'E6 EIC uebersprungen');
  const bad = snap(); bad.regime = '-';
  ok(proj(bad, { kiFailed: true }).headline.kind === 'ki_error', 'E6 KI-Fehler vor "unvollständig"');
  ok(proj(null, base).headline.kind === 'not_verified' && /Referenztag 2026-12-11/.test(proj(null, base).headline.text), 'E6 nicht verifiziert mit Referenztag');
  const part = snap(); part.tearsheet = {};
  const pp = proj(part, { kiFailed: true });
  ok(pp.headline.kind === 'ki_error' && pp.partialNotice === true && sb.H(pp).indexOf('id="ts-partial"') > 0, 'E6 Nebenhinweis neben Hauptmeldung');
}
// ── E7 ──
{
  const p = proj(null, { kiText: '🟢 Momentum — heute bevorzugt', kiOrigin: 'client', savedAt: '2026-12-13T08:30:00Z' });
  const h = sb.H(p);
  ok(p.gates === null && h.indexOf('id="ts-gates"') < 0 && p.blocks === null, 'E7 ohne Snapshot keine Ampeln, auch bei Ampel-Zeichen im KI-Text');
  ok(p.ki.origin === 'client' && p.ki.heading === 'Eigenes Briefing (Client, kein Server-Stand)', 'E7 Herkunftszeile Eigenes Briefing');
  ok(/MESSWERTE · LIVE \(CLIENT\)/.test(h) && fval(p, 'vix') === '99' && !p.factors.some(f => f.id === 'treasury_stress'), 'E7 Live-Werte gekennzeichnet, kein Server-Treasury');
  ok(h.indexOf('Datenstand') < 0, 'E7 kein Wort "Datenstand" ohne Server-Stand');
  const o = proj(null, { kiText: 'alt', kiOrigin: 'client', savedAt: '2026-12-11T07:00:00Z' });
  ok(/älterer eigener Stand vom 2026-12-11/.test(o.ki.heading), 'E7 aelterer eigener Stand mit Datum');
  ok(proj(null, { kiText: 'x', kiOrigin: null }).ki === null, 'E7 Text ohne Herkunft wird nicht angezeigt');
}
// ── E8 ──
{
  const p = proj(snap());
  try { p.gates.strategies[0].color = 'green'; } catch (e) { /* strict */ }
  try { p.gates.strategies.push({ key: 'x' }); } catch (e) { /* frozen array */ }
  try { p.blocks.sectorRS[0].rs5 = 99; } catch (e) { /* strict */ }
  try { p.blocks.iosMarket.iosMarketScore = 99; } catch (e) { /* strict */ }
  ok(p.gates.strategies[0].color === 'red' && p.gates.strategies.length === 3 && p.blocks.sectorRS[0].rs5 !== 99 &&
     p.blocks.iosMarket.iosMarketScore === 49 && Object.isFrozen(p.blocks.sectorRS), 'E8 Projektion rekursiv eingefroren');
}
// ── E9 ──
{
  sb.KoMarketState = { _lastRegime: 'BULL_QUIET', _lastMetrics: { vix: 1 } };
  const p = proj(snap());
  sb.KoMarketState._lastRegime = 'POST_PANIC_REVERSION';
  const x = sb.X(p, NOW);
  const js = JSON.stringify(x);
  ok(x.tearsheet === p && x.tearsheet.referenceDay === R && x.tearsheet.generated && x.tearsheet.origin === 'server', 'E9 Export = Projektion mit Metadaten');
  ok(!/BULL_QUIET|POST_PANIC_REVERSION|_lastMetrics/.test(js), 'E9 keine KoMarketState-Werte im Export');
  const s = snap(); s.briefing = '<script>alert(1)</script>'; s.marketContext.factors.vix.value = null;
  const h = sb.H(proj(s));
  ok(h.indexOf('<script>alert(1)') < 0 && h.indexOf('&lt;script&gt;') > 0, 'E9 Render maskiert HTML');
  const q = snap(); q.strategyGates.strategies['x" onmouseover="alert(1)'] = 'green';
  ok(sb.H(proj(q)).indexOf('" onmouseover="') < 0, 'E9 Attribute maskiert (Anfuehrungszeichen)');
  ok(/>VIX<\/td>[^<]*<td[^>]*>—</.test(h) && /Bull Indikator<\/td>[^<]*<td[^>]*>0 \[ok\]</.test(h), 'E9 null als "—", 0 als 0');
}
// ── E10 ──
{
  const t = (iso, exp, name) => ok(sb.R(new Date(iso)) === exp, 'E10 ' + name + ' -> ' + exp);
  t('2026-12-11T21:29:00Z', '2026-12-10', 'Fr vor 21:30 UTC');
  t('2026-12-11T21:30:00Z', '2026-12-11', 'Fr ab 21:30 UTC');
  t('2026-12-12T12:00:00Z', '2026-12-11', 'Sa');
  t('2026-12-14T21:29:00Z', '2026-12-11', 'Mo vor 21:30 UTC (Winterzeit)');
  t('2026-12-14T21:30:00Z', '2026-12-14', 'Mo ab 21:30 UTC (Winterzeit)');
  t('2026-07-13T21:29:00Z', '2026-07-10', 'Mo vor 21:30 UTC (Sommerzeit)');
  t('2026-07-13T21:31:00Z', '2026-07-13', 'Mo nach 21:30 UTC (Sommerzeit)');
  t('2026-11-26T23:00:00Z', '2026-11-25', 'Thanksgiving (Feiertag)');
  t('2027-01-01T23:00:00Z', '2026-12-31', 'Neujahr 2027 (Jahreswechsel)');
  let threw = false, r28;
  try { r28 = sb.R(new Date('2028-01-17T23:00:00Z')); } catch (e) { threw = true; }
  ok(!threw && r28 === '2028-01-17', 'E10 nach 2027 kein Fehler; MLK-Tag 2028 wird als Handelstag gewertet (Liste endet 2027, #91)');
}
// ── E11 ──
{
  warnings.length = 0;
  const s = snap(); s.strategyGates.strategies.neu_x = 'green';
  const p = proj(s);
  ok(p.gates.strategies.some(x => x.key === 'neu_x' && x.label === 'neu_x') && warnings.some(w => /unbekannte Strategie/.test(w)),
     'E11 unbekannte Strategie mit Rohname und Warnung');
}
// ── E12 ──
{
  const s = snap(); s.briefingMeta.role = 'late';
  ok(proj(s).datenstand === false, 'E12 Rolle late nicht zulaessig');
  const o = snap(); o.briefingMeta.referenceDay = '2026-12-10'; o.last_trading_day = '2026-12-10';
  ok(proj(o).datenstand === false, 'E12 aelterer Handelstag im KV nicht zulaessig');
}

// ── E14 (REVIEW-06 Befund 4): Fehler-Fallback maskiert den KI-Text ──
{
  const made = [];
  const sb3 = { console: { error() {} }, showToast() {},
    showMorningTearsheet() { throw new Error('Testfehler'); },
    document: { createElement: () => { const el = { style: {} }; made.push(el); return el; }, body: { appendChild() {}, style: {} } } };
  vm.createContext(sb3);
  vm.runInContext(['_escHtml112', '_briefingMissingText', '_applyMorningResults'].map(f => grabOpt(f)).join('\n'), sb3);
  sb3._applyMorningResults({ kiBriefing: '<img src=x onerror="alert(1)">Lage' });
  const fb = made[0] && made[0].innerHTML || '';
  ok(fb.indexOf('<img') < 0 && fb.indexOf('&lt;img src=x') > 0, 'E14 Fallback-Modal maskiert KI-Text');
}
// ── E15 (REVIEW-06 Befund 2): Sektor-RS im eigenen Prompt, null nie als 0 ──
{
  const sb4 = {}; vm.createContext(sb4); vm.runInContext(grabOpt('_sektorPromptTxt'), sb4);
  const t = sb4._sektorPromptTxt ? sb4._sektorPromptTxt([{ sym: 'XLK', rs5d: null, rs1d: 0.5 }, { sym: 'XLF', rs5d: 0, rs1d: null }, { sym: 'XLE', rs5d: -1.26, rs1d: -0.4 }]) : '';
  ok(t === 'XLKn/v↑ | XLF+0.0% | XLE-1.3%↓', 'E15 Sektor-RS: fehlender Wert n/v, echte 0 bleibt 0 (' + t + ')');
}

// ── E16 (REVIEW-06 Befund 3.6): gespeicherter Fehlzustand laesst sich wieder oeffnen ──
{
  const sb5 = {}; vm.createContext(sb5); vm.runInContext(grabOpt('_cachedBriefingOpenable'), sb5);
  const f = sb5._cachedBriefingOpenable || (() => null);
  ok(f({ kiBriefing: null, kiBriefingFailed: true, kiError: 'x' }) === true && f({ kiBriefingNotice: 'Kein verifizierter Marktstand' }) === true &&
     f({ kiBriefing: 'Text' }) === true && f(null) === false && f({}) === false, 'E16 Fehl- und Hinweiszustand oeffnbar, leerer Cache nicht');
  // Verhalten: openCachedBriefing ruft showMorningTearsheet mit dem gespeicherten Fehlzustand auf
  const shown = [];
  const store = {};
  const FAILED = JSON.stringify({ kiBriefing: null, kiBriefingFailed: true, kiError: 'Timeout' });
  const sb6 = { localStorage: { getItem: k => store[k] || null }, showMorningTearsheet: r => shown.push(r), showKoToast() {},
    setTimeout() {}, Date };
  sb6.window = sb6; sb6.window._lastMseResult = { strategies: {}, _context: {} }; sb6.addEventListener = () => {}; sb6.removeEventListener = () => {};
  vm.createContext(sb6);
  vm.runInContext(['_morningCacheKey', '_cachedBriefingOpenable', 'openCachedBriefing'].map(n => grabOpt(n)).join('\n'), sb6);
  // Schluessel wie im jeweiligen Stand (alte Staende: UTC-Datum)
  store[sb6._morningCacheKey ? sb6._morningCacheKey() : 'morning_briefing_' + new Date().toISOString().slice(0, 10)] = FAILED;
  try { sb6.openCachedBriefing(); } catch (e) {}
  ok(shown.length === 1 && shown[0].kiBriefingFailed === true, 'E16 openCachedBriefing oeffnet gespeicherten KI-Fehlzustand');
}
// ── E17: Startseiten-Vorschau maskiert den KI-Text vor dem Markdown ──
{
  const sb7 = {}; vm.createContext(sb7); vm.runInContext(['_homeBriefEsc', '_homeBriefingHtml'].map(n => grabOpt(n)).join('\n'), sb7);
  const h = sb7._homeBriefingHtml ? sb7._homeBriefingHtml('## Lage\n**fest** <img src=x onerror="alert(1)">') : '<img';
  ok(h.indexOf('<img') < 0 && h.indexOf('&lt;img') >= 0 && /<strong>fest<\/strong>/.test(h) && /font-weight:700[^>]*>Lage</.test(h),
     'E17 Startseiten-Vorschau maskiert HTML, Markdown bleibt');
}

// ── E16b: Wartepfad (kein MCM-Kontext) oeffnet den Fehlzustand ueber den 3-s-Rueckfall ──
{
  const shown = [], timers = [];
  const store = {};
  const sb8 = { localStorage: { getItem: k => store[k] || null }, showMorningTearsheet: r => shown.push(r), showKoToast() {},
    setTimeout: (fn, ms) => timers.push([ms, fn]), Date };
  sb8.window = sb8; sb8.addEventListener = () => {}; sb8.removeEventListener = () => {};
  vm.createContext(sb8);
  vm.runInContext(['_morningCacheKey', '_cachedBriefingOpenable', 'openCachedBriefing'].map(n => grabOpt(n)).join('\n'), sb8);
  store[sb8._morningCacheKey ? sb8._morningCacheKey() : 'morning_briefing_' + new Date().toISOString().slice(0, 10)] =
    JSON.stringify({ kiBriefing: null, kiBriefingFailed: true });
  try { sb8.openCachedBriefing(); } catch (e) {}
  const t500 = timers.find(x => x[0] === 500), t3 = timers.find(x => x[0] === 3000);
  if (t500) t500[1]();
  const after500 = shown.length;
  if (t3) t3[1]();
  ok(after500 === 0 && shown.length === 1 && shown[0].kiBriefingFailed === true, 'E16b Wartepfad ohne MCM: 500 ms nicht, 3 s oeffnet Fehlzustand');
}
// ── E18 (REVIEW-07): ein Cache-Schluessel nach lokalem Kalendertag ──
{
  const sb9 = {}; vm.createContext(sb9); vm.runInContext(grabOpt('_morningCacheKey'), sb9);
  const k = sb9._morningCacheKey ? sb9._morningCacheKey(new Date('2026-12-12T23:30:00Z')) : '';
  const exp = process.env.TZ === 'Europe/Berlin' ? 'morning_briefing_2026-12-13' : 'morning_briefing_2026-12-12';
  ok(k === exp, 'E18 Schluessel = lokaler Kalendertag (00:30 MEZ -> 13.12., in UTC 12.12.)');
  const sites = (src.match(/'morning_briefing_' \+ today/g) || []).length;
  // REVIEW-08: nur Code zaehlen, Kommentarzeilen ausnehmen
  const codeLines = src.split('\n').filter(l => !/^\s*(\/\/|\*)/.test(l));
  const uses = codeLines.filter(l => /_morningCacheKey\(\)/.test(l)).length;
  ok(sites === 0 && uses === 5, 'E18 alle fuenf Lese-/Schreibstellen nutzen _morningCacheKey (' + uses + ' Codezeilen, ' + sites + ' alte Stellen)');
  ok(/ko-modules@ff0c243\/ko-home\.js/.test(src), 'E18 ko-home.js gepinnt auf v1.0.2 (gleicher Schluessel)');
}
// ── E19 (REVIEW-07): Dark-Pool-Box nur bei DIX-Proxy 0..100 und bekannter Quelle ──
{
  const fnSrc = (src.match(/\/\/ ── DIX-Proxy \(FINRA-ETF-Korb\)[\s\S]*?\n  \}\n/) || [''])[0];
  const run = (dg) => {
    const el = { box: { style: {} }, val: { textContent: '' } };
    const sbx = { window: { _alphaData: { market: { dixGex: dg } } },
      document: { getElementById: id => id === 'dp-finra-dix-box' ? el.box : id === 'dp-finra-dix-val' ? el.val : null } };
    sbx._alphaData = sbx.window._alphaData; vm.createContext(sbx);
    try { vm.runInContext(fnSrc, sbx); } catch (e) { return 'ERR ' + e.message; }
    return el.box.style.display + '|' + el.val.textContent;
  };
  const base = { dixEtfBasket: 54.81, dixEtfBasketSource: 'finra_regsho_csv', dixEtfBasketDate: '2026-12-11' };
  ok(run(base) === 'block|54.81% · Stand 2026-12-11', 'E19 gueltiger Wert mit Stand');
  ok(run(Object.assign({}, base, { dixEtfBasket: 101 })).startsWith('none') && run(Object.assign({}, base, { dixEtfBasket: -1 })).startsWith('none'),
     'E19 ausserhalb 0..100 -> ausgeblendet');
  ok(run(Object.assign({}, base, { dixEtfBasketSource: 'heuristik' })).startsWith('none'), 'E19 unbekannte Quelle -> ausgeblendet');
}

// ── E20 (REVIEW-08): einmalige Uebernahme alter UTC-Eintraege ──
{
  const sb10 = {}; vm.createContext(sb10);
  vm.runInContext([grabOpt('MB_CACHE_MIGRATED_KEY', 'var')].concat(['_morningCacheKey', '_morningCacheMigrateLegacy'].map(n => grabOpt(n))).join('\n'), sb10);
  const mk = (store) => ({ getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } });
  const M = sb10._morningCacheMigrateLegacy || (() => 'fehlt');
  const berlin = process.env.TZ === 'Europe/Berlin';
  // 00:40 MEZ am 14.12. = 23:40Z am 13.12.; alter Eintrag unter UTC-Schluessel 2026-12-13
  const now = new Date('2026-12-13T23:40:00Z');
  const a1 = { 'morning_briefing_2026-12-13': JSON.stringify({ kiBriefing: 'neu', _savedAt: '2026-12-13T23:10:00Z' }) };
  const r1 = M(mk(a1), now);
  // In MEZ: um 00:10 lokal (14.12.) gespeichert -> uebernommen. In UTC: Schluessel gleich -> nichts zu tun.
  ok(berlin ? (r1 === true && JSON.parse(a1['morning_briefing_2026-12-14']).kiBriefing === 'neu' && 'morning_briefing_2026-12-13' in a1)
            : (r1 === false && !('morning_briefing_2026-12-14' in a1)), 'E20 Eintrag vom heutigen lokalen Tag wird uebernommen, alter bleibt');
  const a2 = { 'morning_briefing_2026-12-13': JSON.stringify({ kiBriefing: 'gestern', _savedAt: '2026-12-13T15:00:00Z' }) };
  ok(M(mk(a2), now) === false && !('morning_briefing_2026-12-14' in a2), 'E20 Eintrag vom lokalen Vortag wird nicht als heute uebernommen');
  const a3 = { 'morning_briefing_2026-12-13': JSON.stringify({ kiBriefing: 'x', _savedAt: '2026-12-13T23:10:00Z' }),
               'morning_briefing_2026-12-14': JSON.stringify({ kiBriefing: 'vorhanden' }) };
  M(mk(a3), now);
  ok(JSON.parse(a3['morning_briefing_2026-12-14']).kiBriefing === 'vorhanden', 'E20 vorhandener neuer Eintrag wird nie ueberschrieben');
  const a4 = { 'morning_briefing_2026-12-13': JSON.stringify({ kiBriefing: 'x' }) };
  ok(M(mk(a4), now) === false, 'E20 ohne _savedAt keine Uebernahme');
  // REVIEW-09: wirklich einmalig. Nach Uebernahme und spaeterem Loeschen des neuen Eintrags
  // (runMorningBriefing vor Neuberechnung) darf ein weiteres Laden ihn nicht wiederherstellen.
  const a5 = { 'morning_briefing_2026-12-13': JSON.stringify({ kiBriefing: 'neu', _savedAt: '2026-12-13T23:10:00Z' }) };
  const st5 = mk(a5);
  const first = M(st5, now);
  delete a5['morning_briefing_2026-12-14'];
  const second = M(st5, now);
  ok(second === false && !('morning_briefing_2026-12-14' in a5) && typeof a5['ko_mb_cache_migrated_v520'] === 'string' &&
     first === berlin, 'E20 Uebernahme nur beim ersten Laden (Merker), kein Wiederherstellen nach Loeschen');
  // Merker wird auch gesetzt, wenn nichts zu uebernehmen war
  const a6 = {}; M(mk(a6), now);
  ok(typeof a6['ko_mb_cache_migrated_v520'] === 'string', 'E20 Merker auch ohne Uebernahme gesetzt');
  // REVIEW-10: Schreibfehler beim Eintrag (Speicher voll) -> kein Merker, naechster Aufruf versucht erneut
  if (berlin) {
    const a7 = { 'morning_briefing_2026-12-13': JSON.stringify({ kiBriefing: 'neu', _savedAt: '2026-12-13T23:10:00Z' }) };
    let full = true;
    const st7 = { getItem: k => (k in a7 ? a7[k] : null),
      setItem: (k, v) => { if (full && k === 'morning_briefing_2026-12-14') throw new Error('QuotaExceededError'); a7[k] = v; } };
    const r7a = M(st7, now);
    const noMark = !('ko_mb_cache_migrated_v520' in a7);
    full = false;
    const r7b = M(st7, now);
    ok(r7a === false && noMark && r7b === true && JSON.parse(a7['morning_briefing_2026-12-14']).kiBriefing === 'neu' &&
       typeof a7['ko_mb_cache_migrated_v520'] === 'string', 'E20 Speicher voll: kein Merker, zweiter Aufruf uebernimmt');
  } else ok(true, 'E20 Speicher voll: kein Merker, zweiter Aufruf uebernimmt');
  // schreibgeschuetzter Speicher: keine Ausnahme nach aussen, keine Uebernahme
  const a8 = { 'morning_briefing_2026-12-13': JSON.stringify({ kiBriefing: 'neu', _savedAt: '2026-12-13T23:10:00Z' }) };
  const ro = { getItem: k => (k in a8 ? a8[k] : null), setItem: () => { throw new Error('SecurityError'); } };
  let thrown = false, r8;
  try { r8 = M(ro, now); } catch (e) { thrown = true; }
  ok(!thrown && r8 === false && Object.keys(a8).length === 1, 'E20 schreibgeschuetzter Speicher: false, nichts geschrieben');
}

console.log('RESULT ' + results.join(','));
process.exit(fails ? 1 : 0);
