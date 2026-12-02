#!/usr/bin/env node
/*
 * Abnahmetests SUITE №80 (Alpha Desk „Beste Chancen“, A1–A9) — v517.
 *
 * Laedt die reinen Funktionen selectBestOpportunities(), bestOppForeignTickers(),
 * _alphaTickerLine() und die Konstanten BEST_OPP_* direkt aus index.html (kein
 * DOM, kein Netz) und prueft sie mit synthetischen Faellen. Optional zusaetzlich
 * gegen einen echten Snapshot und die echte Strategie-Zuordnung aus ko-prompts.js.
 *
 * Aufruf:
 *   node tests/best-opportunity.test.js [--snapshot <pfad.json.gz>] [--ko-prompts <pfad/ko-prompts.js>]
 *     [--baseline-index <pfad/index.html v516>]
 *
 * Ausgabe enthaelt bewusst keine Einzeltitel (oeffentliches Repo): nur Zaehlungen.
 * Aus dem Snapshot wird ausschliesslich der Abschnitt "leaderboards" verwendet.
 * Exit 1 bei jedem fehlgeschlagenen Test.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const zlib = require('zlib');

const args = process.argv.slice(2);
function arg(name) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; }
const indexPath = path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(indexPath, 'utf8');

function slice(src, startMarker, endMarker) {
  const a = src.indexOf(startMarker);
  if (a < 0) throw new Error('Marker nicht gefunden: ' + startMarker);
  const b = src.indexOf(endMarker, a);
  if (b < 0) throw new Error('Endmarker nicht gefunden: ' + endMarker);
  return src.slice(a, b);
}
const code =
  slice(html, '// ── SUITE №80: Alpha Desk „Beste Chancen“', 'function _bestOppEsc(') + '\n' +
  slice(html, '// ── SUITE №82 Q3 (v519): Boersenwaehrung', 'async function runAlphaLbKI()');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(code + '\nthis.selectBestOpportunities=selectBestOpportunities;this.bestOppForeignTickers=bestOppForeignTickers;'
  + 'this._alphaTickerLine=_alphaTickerLine;this.BEST_OPP_THRESHOLDS=BEST_OPP_THRESHOLDS;this.BEST_OPP_MAX_PER_STRATEGY=BEST_OPP_MAX_PER_STRATEGY;this._gateDataBasisVerified=_gateDataBasisVerified;', ctx);
const { selectBestOpportunities, bestOppForeignTickers, _alphaTickerLine, BEST_OPP_THRESHOLDS, BEST_OPP_MAX_PER_STRATEGY, _gateDataBasisVerified } = ctx;

let failed = 0, passed = 0;
function check(name, cond, info) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; console.log('  FAIL ' + name + (info ? ' — ' + info : '')); }
}
const J = (x) => JSON.stringify(x);

// Strategie-Zuordnung wie ko-prompts.js (STRATEGIES[*].lbKey), fuer synthetische Faelle
const LB2STRAT = {
  ko_long: 'ko', long_minervini: 'momentum', long_breakout: 'breakout', vcp_setups: 'vcp',
  long_swing: 'swing', long_mr: 'meanrev', options_csp: 'csp_wheel', options_atmna: 'atmna',
  options_weekly: 'weekly_income', options_cc: 'cc', options_collar: 'collar',
  long_dividend: 'dividend', long_value: 'value', short_fading: 'fading_short', short_breakdown: 'breakdown'
};
const KNOWN = ['ko', 'momentum', 'breakout', 'vcp', 'swing', 'meanrev', 'dividend', 'value',
  'csp_wheel', 'atmna', 'weekly_income', 'cc', 'collar', 'fading_short', 'breakdown'];
const s2l = (k) => LB2STRAT[k] || null;
function gatesAll(color, overrides) {
  const g = {}; KNOWN.forEach(k => { g[k] = { color: color }; });
  return Object.assign(g, overrides || {});
}
const row = (sym, f) => Object.assign({ sym: sym, score: 100, grade: 'A+', price: 10 }, f);
// Logik-Tests mit unterstelltem Datenbasis-Nachweis; der Produktionsstand (kein Nachweis) wird in F0 geprueft.
const OPTS = { knownStrategies: KNOWN, strategyOrder: KNOWN, gateDataBasisVerified: true };

console.log('Synthetische Faelle');
// Fall 0: Produktionsstand — Datenbasis nicht nachweisbar -> gesperrt (Entscheidung 01.12.2026)
{
  const lbs = { long_mr: [row('R1', { sMrLong: 80 })] };
  const g = gatesAll('red', { meanrev: { color: 'green' } });
  check('F0 _gateDataBasisVerified() liefert derzeit false', _gateDataBasisVerified() === false);
  const r = selectBestOpportunities(lbs, g, s2l, { knownStrategies: KNOWN, strategyOrder: KNOWN, gateDataBasisVerified: _gateDataBasisVerified() });
  check('F0 ohne Nachweis: ERROR GATE_DATA_BASIS_UNVERIFIED, keine Auswahl', r.status === 'ERROR' && r.errors.length === 1 && r.errors[0].code === 'GATE_DATA_BASIS_UNVERIFIED' && r.groups.length === 0, J(r));
  const r2 = selectBestOpportunities(lbs, g, s2l, { knownStrategies: KNOWN, strategyOrder: KNOWN });
  check('F0 fehlende Angabe gilt als nicht nachgewiesen', r2.status === 'ERROR' && r2.errors[0].code === 'GATE_DATA_BASIS_UNVERIFIED');
}
// Fall 1: nur MR gruen; Momentum-Zeilen mit hohem Composite duerfen nicht erscheinen (A1/A3)
{
  const lbs = {
    long_minervini: [row('M1', { sMinervini: 100 }), row('M2', { sMinervini: 99 })],
    long_mr: [row('R3', { score: 40, sMrLong: 50 }), row('R1', { score: 30, sMrLong: 80 }), row('R2', { score: 20, sMrLong: 80 }), row('R4', { score: 90, sMrLong: 44 })]
  };
  const r = selectBestOpportunities(lbs, gatesAll('red', { meanrev: { color: 'green' } }), s2l, OPTS);
  check('F1 Status OK', r.status === 'OK', r.status);
  check('F1 genau eine Gruppe (meanrev)', r.groups.length === 1 && r.groups[0].stratId === 'meanrev', J(r.groups.map(g => g.stratId)));
  check('F1 Rangfolge nach sMrLong, Gleichstand nach Symbol, Schwelle 45', J(r.groups[0].candidates.map(c => c.sym)) === J(['R1', 'R2', 'R3']), J(r.groups[0].candidates.map(c => c.sym)));
  check('F1 Gleichstand markiert', r.groups[0].candidates[0].tieCount === 2 && r.groups[0].candidates[2].tieCount === 1);
  check('F1 kein Titel aus nicht gruenem Leaderboard', r.groups.every(g => g.gate === 'green') && !r.groups.some(g => g.lbKey === 'long_minervini'));
}
// Fall 2: Automatische Pruefung — jeder Kandidat stammt aus dem Leaderboard seiner Strategie, Gate gruen
{
  const lbs = {
    long_minervini: [row('A', { sMinervini: 90 }), row('B', { sMinervini: 74 })],
    long_swing: [row('C', { sSwing: 70 }), row('A', { sSwing: 71 })],
    long_mr: [row('D', { sMrLong: 60 })],
    short_breakdown: [row('E', { sBreakdown: 55, sFading: 10 })],
    short_fading: [row('F', { sFading: 69 })]
  };
  const gates = gatesAll('red', { momentum: { color: 'green' }, swing: { color: 'green' }, breakdown: { color: 'green' }, meanrev: { color: 'amber' } });
  const r = selectBestOpportunities(lbs, gates, s2l, OPTS);
  let allOk = true;
  r.groups.forEach(g => {
    if (gates[g.stratId].color !== 'green' || LB2STRAT[g.lbKey] !== g.stratId) allOk = false;
    g.candidates.forEach(c => { if (!lbs[g.lbKey].some(x => x.sym === c.sym && x[g.field] === c.score)) allOk = false; });
  });
  check('F2 jeder Kandidat aus eigenem Leaderboard, Gate gruen', allOk);
  check('F2 Gruppen in Strategie-Reihenfolge', J(r.groups.map(g => g.stratId)) === J(['momentum', 'swing', 'breakdown']), J(r.groups.map(g => g.stratId)));
  check('F2 Gelb gesperrt (meanrev GATE_NOT_GREEN)', r.skipped.some(s => s.stratId === 'meanrev' && s.reason === 'GATE_NOT_GREEN'));
  check('F2 Titel in zwei Strategien getrennt dargestellt', r.groups.filter(g => g.candidates.some(c => c.sym === 'A')).length === 2);
}
// Fall 3: kein Kandidat ueber der Schwelle -> NO_QUALIFIED_OPPORTUNITY (A5), keine Fehler
{
  const lbs = { long_mr: [row('X', { sMrLong: 44 }), row('Y', { sMrLong: 0 })] };
  const r = selectBestOpportunities(lbs, gatesAll('red', { meanrev: { color: 'green' } }), s2l, OPTS);
  check('F3 NO_QUALIFIED_OPPORTUNITY', r.status === 'NO_QUALIFIED_OPPORTUNITY' && r.errors.length === 0 && r.groups.length === 0, r.status + ' ' + J(r.errors));
  check('F3 Score 0 ist gueltiger Wert (kein MISSING_SCORE)', !r.errors.some(e => e.code === 'MISSING_SCORE'));
}
// Fall 4: gruene Strategie ohne dokumentierte Schwelle (A4) -> kein Kandidat, kein Fehler
{
  const lbs = { vcp_setups: [row('V', { sVcp: 100 })] };
  const r = selectBestOpportunities(lbs, gatesAll('red', { vcp: { color: 'green' } }), s2l, OPTS);
  check('F4 NO_DOCUMENTED_THRESHOLD -> NO_QUALIFIED_OPPORTUNITY', r.status === 'NO_QUALIFIED_OPPORTUNITY' && r.skipped.some(s => s.reason === 'NO_DOCUMENTED_THRESHOLD'), r.status);
}
// Fall 5: A7 Fehlerzustaende, je eigener Code
{
  const g = gatesAll('red', { meanrev: { color: 'green' } });
  const missingId = selectBestOpportunities({ neu_lb: [row('Z', {})] }, g, s2l, OPTS);
  check('F5a fehlende Strategie-ID -> MISSING_STRATEGY_ID, Status ERROR', missingId.status === 'ERROR' && missingId.errors[0].code === 'MISSING_STRATEGY_ID', J(missingId));
  const unknownId = selectBestOpportunities({ long_mr: [row('Z', { sMrLong: 80 })] }, g, () => 'xyz', OPTS);
  check('F5b unbekannte Strategie-ID -> UNKNOWN_STRATEGY_ID', unknownId.status === 'ERROR' && unknownId.errors[0].code === 'UNKNOWN_STRATEGY_ID', J(unknownId.errors));
  const missingScore = selectBestOpportunities({ long_mr: [row('Z', { sMrLong: null }), row('W', {})] }, g, s2l, OPTS);
  check('F5c fehlender Score (null/fehlt) -> MISSING_SCORE je Zeile', missingScore.status === 'ERROR' && missingScore.errors.length === 2 && missingScore.errors.every(e => e.code === 'MISSING_SCORE'), J(missingScore.errors));
  const zero = selectBestOpportunities({ long_mr: [row('Z', { sMrLong: 0 })] }, g, s2l, OPTS);
  check('F5d gueltiger Score 0 -> regulaer, kein Fehler', zero.status === 'NO_QUALIFIED_OPPORTUNITY' && zero.errors.length === 0, J(zero));
  const noGateStrat = selectBestOpportunities({ long_mr: [row('Z', { sMrLong: 80 })] }, { momentum: { color: 'green' } }, s2l, OPTS);
  check('F5e fehlendes Gate fuer Strategie -> MISSING_GATE', noGateStrat.status === 'ERROR' && noGateStrat.errors[0].code === 'MISSING_GATE', J(noGateStrat.errors));
  const noGates = selectBestOpportunities({ long_mr: [row('Z', { sMrLong: 80 })] }, null, s2l, OPTS);
  check('F5f Gates insgesamt nicht verfuegbar -> MISSING_GATE', noGates.status === 'ERROR' && noGates.errors[0].code === 'MISSING_GATE');
  const noData = selectBestOpportunities(null, g, s2l, OPTS);
  check('F5g keine Leaderboard-Daten -> NO_LEADERBOARD_DATA', noData.status === 'ERROR' && noData.errors[0].code === 'NO_LEADERBOARD_DATA');
  const mixed = selectBestOpportunities({ long_mr: [row('Z', { sMrLong: 80 })], neu_lb: [row('Q', {})] }, g, s2l, OPTS);
  check('F5h Fehler bleibt bei OK sichtbar, kein Fallback', mixed.status === 'OK' && mixed.errors.length === 1 && mixed.groups.length === 1);
  const codes = ['MISSING_STRATEGY_ID', 'UNKNOWN_STRATEGY_ID', 'MISSING_SCORE', 'MISSING_GATE', 'NO_LEADERBOARD_DATA'];
  check('F5i fuenf unterscheidbare Fehlercodes', new Set(codes).size === 5);
}
// Fall 6: A9 Determinismus — Wiederholung und gemischte Eingabereihenfolge, Begrenzung
{
  const base = [];
  for (let i = 0; i < 12; i++) base.push(row('T' + String.fromCharCode(65 + i), { sMinervini: i < 7 ? 100 : 80 }));
  const g = gatesAll('red', { momentum: { color: 'green' } });
  const r1 = selectBestOpportunities({ long_minervini: base }, g, s2l, OPTS);
  const shuffled = base.slice().reverse();
  const r2 = selectBestOpportunities({ long_minervini: shuffled }, g, s2l, OPTS);
  const strip = (r) => J(r.groups.map(x => ({ s: x.stratId, c: x.candidates.map(c => [c.sym, c.score, c.rank, c.tieCount]), h: x.hiddenTies, q: x.qualifiedCount })));
  check('F6 identische Auswahl bei gemischter Eingabe', strip(r1) === strip(r2));
  check('F6 Begrenzung auf ' + BEST_OPP_MAX_PER_STRATEGY + ' je Strategie', r1.groups[0].candidates.length === BEST_OPP_MAX_PER_STRATEGY);
  check('F6 verdeckter Gleichstand ausgewiesen (2 weitere mit 100)', r1.groups[0].hiddenTies === 2 && r1.groups[0].qualifiedCount === 12, J({ h: r1.groups[0].hiddenTies, q: r1.groups[0].qualifiedCount }));
  check('F6 weitere qualifizierte Titel gezaehlt (7 nicht angezeigt)', r1.groups[0].hiddenQualified === 7 && r1.groups[0].lbSize === 12);
  let same = true; for (let i = 0; i < 20; i++) if (strip(selectBestOpportunities({ long_minervini: base }, g, s2l, OPTS)) !== strip(r1)) same = false;
  check('F6 20 Wiederholungen identisch', same);
}
// Fall 7: A9-Kontrolle fremder Titel im KI-Text
{
  const f = bestOppForeignTickers('Analyse: AAA und BBB.X gleichauf; CCC wird genannt; RSI und EMA50 neutral.', ['AAA', 'BBB.X'], ['AAA', 'BBB.X', 'CCC', 'DDD']);
  check('F7 fremder Titel erkannt, eigene und Indikator-Kuerzel nicht', J(f) === J(['CCC']), J(f));
  check('F7 leerer Text -> keine Treffer', bestOppForeignTickers('', ['AAA'], ['AAA']).length === 0);
}
// Fall 9: Breakdown nur in Aggregator-Richtung (sBreakdown ≥ 55 UND ≥ sFading)
{
  const lbs = { short_breakdown: [row('B1', { sBreakdown: 60, sFading: 40 }), row('B2', { sBreakdown: 60, sFading: 61 }), row('B3', { sBreakdown: 55, sFading: 55 }), row('B4', { sBreakdown: 40, sFading: 60 }), row('B5', { sBreakdown: 70 })] };
  const r = selectBestOpportunities(lbs, gatesAll('red', { breakdown: { color: 'green' } }), s2l, OPTS);
  check('F9 Breakdown: nur B1/B3, B2 (Fading-Richtung) und B4 (unter Schwelle) ausgeschlossen', r.groups.length === 1 && J(r.groups[0].candidates.map(c => c.sym)) === J(['B1', 'B3']), J(r.groups.map(g => g.candidates.map(c => c.sym))));
  check('F9 fehlender Vergleichs-Score sFading -> MISSING_SCORE', r.errors.length === 1 && r.errors[0].code === 'MISSING_SCORE' && r.errors[0].sym === 'B5', J(r.errors));
}
// Fall 8: Schwellen entsprechen dem dokumentierten Ist-Stand (SUITE №80 A4)
check('F8 Schwellen wie dokumentiert', J(BEST_OPP_THRESHOLDS) === J({ meanrev: { field: 'sMrLong', min: 45 }, momentum: { field: 'sMinervini', min: 75 }, swing: { field: 'sSwing', min: 70 }, fading_short: { field: 'sFading', min: 70 }, breakdown: { field: 'sBreakdown', min: 55, gteField: 'sFading' } }));

// ── Optional: echte Strategie-Zuordnung aus ko-prompts.js ───────────────────
const kpPath = arg('--ko-prompts');
let realS2L = null;
if (kpPath) {
  console.log('ko-prompts.js');
  const KP = require(path.resolve(kpPath));
  realS2L = KP.stratFromLb;
  const mism = Object.keys(LB2STRAT).filter(k => KP.stratFromLb(k) !== LB2STRAT[k]);
  check('KP stratFromLb loest alle 15 Leaderboards wie erwartet auf', mism.length === 0, J(mism));
  check('KP unbekannter Schluessel -> keine Zuordnung', !KP.stratFromLb('gibt_es_nicht'));
}

// ── Optional: Snapshot (nur Abschnitt leaderboards) ─────────────────────────
const snapPath = arg('--snapshot');
let snapLbs = null;
if (snapPath) {
  console.log('Snapshot ' + path.basename(snapPath));
  const raw = zlib.gunzipSync(fs.readFileSync(snapPath));
  const snap = JSON.parse(raw.toString('utf8'));
  snapLbs = snap.leaderboards;
  delete snap.trackRecord;
  const s2lUse = realS2L || s2l;
  // Ampel 01.12.2026: nur Mean Reversion gruen (s. SUITE №80 Anlass)
  const gates = gatesAll('red', { meanrev: { color: 'green' } });
  const r0 = selectBestOpportunities(snapLbs, gates, s2lUse, { knownStrategies: KNOWN, strategyOrder: KNOWN, gateDataBasisVerified: _gateDataBasisVerified() });
  check('S0 Produktionsstand: Snapshot-Auswahl gesperrt (GATE_DATA_BASIS_UNVERIFIED)', r0.status === 'ERROR' && r0.errors[0].code === 'GATE_DATA_BASIS_UNVERIFIED');
  const r = selectBestOpportunities(snapLbs, gates, s2lUse, OPTS);
  const mr = (snapLbs.long_mr || []).filter(x => typeof x.sMrLong === 'number' && x.sMrLong >= 45)
    .sort((a, b) => b.sMrLong - a.sMrLong || (a.sym < b.sym ? -1 : a.sym > b.sym ? 1 : 0)).slice(0, BEST_OPP_MAX_PER_STRATEGY).map(x => x.sym);
  check('S1 Status OK, nur Gruppe meanrev', r.status === 'OK' && r.groups.length === 1 && r.groups[0].stratId === 'meanrev', r.status + ' ' + J(r.groups.map(g => g.stratId)));
  check('S1 Kandidaten = Spitze des MR-Leaderboards nach sMrLong', r.groups.length === 1 && J(r.groups[0].candidates.map(c => c.sym)) === J(mr));
  const momSyms = new Set((snapLbs.long_minervini || []).map(x => x.sym));
  const mrSyms = new Set((snapLbs.long_mr || []).map(x => x.sym));
  check('S1 kein Titel aus nicht gruenem Leaderboard (nur aus long_mr)', r.groups.every(g => g.candidates.every(c => mrSyms.has(c.sym))));
  console.log('       Info: ' + r.groups.map(g => g.stratId + ': ' + g.candidates.length + ' angezeigt, ' + g.qualifiedCount + ' ueber Schwelle, Gleichstand verdeckt ' + g.hiddenTies).join('; ')
    + ' · Ueberschneidung angezeigte MR-Kandidaten mit Momentum-LB: ' + r.groups[0].candidates.filter(c => momSyms.has(c.sym)).length
    + ' · Fehler: ' + r.errors.length + ' · uebersprungen: ' + r.skipped.length);
  check('S1 keine Fehlerzustaende mit echten Daten', r.errors.length === 0, J(r.errors.map(e => e.code + ':' + e.lbKey)));
}

// ── Optional: _alphaTickerLine() gibt fuer runAlphaLbKI() dieselben Zeilen aus wie v516 ──
const basePath = arg('--baseline-index');
if (basePath && snapLbs) {
  console.log('Vergleich runAlphaLbKI()-Zeilen v516 vs. v517');
  const old = fs.readFileSync(basePath, 'utf8');
  const loop = slice(old, '  var tickerLines = tickers.map(function(t, i) {', "  // FIX (06.09.2026, Single-Source-of-Truth-Umbau, Axel-Entscheidung): vorher");
  const oc = {}; vm.createContext(oc);
  let allSame = true, n = 0;
  Object.keys(snapLbs).forEach(lbKey => {
    const tickers = (snapLbs[lbKey] || []).slice(0, 15);
    oc._alphaLB = lbKey; oc.tickers = tickers;
    const oldLines = vm.runInContext(loop + '\ntickerLines;', oc);
    // SUITE №82 Q3 (v519): Waehrungsformat fuer den Vergleich auf das alte "$"-Format zuruecksetzen
    const newLines = tickers.map((t, i) => _alphaTickerLine(t, i, lbKey)).join('\n')
      .replace(/([0-9][0-9.,]*|-|--) (EUR|SEK|AUD|GBp)(?=[\s()\]\-,]|$)/g, '$$$1');
    if (oldLines !== newLines) allSame = false;
    n += tickers.length;
  });
  check('B1 identische Prompt-Zeilen fuer alle 15 Leaderboards (' + n + ' Zeilen)', allSame);
}

console.log('\n' + passed + ' bestanden, ' + failed + ' fehlgeschlagen');
process.exit(failed ? 1 : 0);
