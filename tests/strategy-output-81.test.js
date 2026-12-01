#!/usr/bin/env node
/*
 * Vorher-/Nachher-Test SUITE №81 (Strategie-Ausgaben: Gate-Kontext und Belegpflicht) — v518.
 *
 * Teil 1 (deterministisch, ohne KI): baut fuer einen Snapshot den Public-Prompt einer
 * Strategie (Standard: momentum / long_minervini, Top-15 wie runAlphaLbKI()) einmal mit
 * dem alten und einmal mit dem neuen ko-prompts.js und prueft:
 *   - identische Kandidatenmenge und identischer Kandidatenblock (Auswahl unveraendert),
 *   - neuer Prompt enthaelt Gate-Block, Guardrail j1–j6, Gleichstand-Rahmen und die
 *     Kennzeichnungen im Strategieprinzip; alter Prompt enthaelt sie nicht.
 * Teil 2 (optional, --runs N): ruft die Anthropic Messages API je Stand N-mal auf,
 *   archiviert JEDEN Lauf (auch fehlgeschlagene) mit Snapshot-Hash, Prompt-Version und
 *   -Hash, Modell, Parametern, Laufnummer und vollstaendiger Ausgabe, und zaehlt
 *   Aussagen, die nach №81 nicht mehr auftreten duerfen. Abnahme: 0 Treffer im neuen Stand.
 *   Hinweis: direkter API-Aufruf, nicht ueber den ko-ai-Worker (dessen System-Prompt und
 *   Parameter sind nicht Teil dieses Tests).
 *
 * Zwei Prompt-Pfade:
 *   Standard: Live-Pfad runAlphaLbKI() (Top-15 des Leaderboards, _alphaTickerLine()).
 *   --digest-generator <UIQ-Suite/scripts/generate_public_recommendations.js>: Pfad des
 *     naechtlichen Public Digest (Quelle der oeffentlichen Ausgabe): Kandidatenauswahl,
 *     Tickerliste und Marktkontext mit den Funktionen des Generators (QQQ-Markov wird
 *     dabei einmal live geladen und fuer beide Staende identisch verwendet); Prompt je
 *     Stand mit dem jeweiligen ko-prompts.js, Modell/max_tokens wie im Generator.
 *
 * Aufruf:
 *   node tests/strategy-output-81.test.js --snapshot <snap.json.gz> --old <ko-prompts alt> --new <ko-prompts neu>
 *     [--strategy momentum] [--gate green|amber|red] [--digest-generator <pfad>]
 *     [--runs N --out <verzeichnis> [--model <modell-id>] [--max-tokens 8192] [--temperature t]]
 *   --selftest-acceptance: prueft nur die Abnahmelogik von Teil 2 (ohne API, ohne Snapshot-Nutzung).
 *   Teil 2 braucht ANTHROPIC_API_KEY. Abnahme nur bei je N vollstaendigen Laeufen (HTTP 200,
 *   Text, stop_reason end_turn) in beiden Staenden und 0 verbotenen Aussagen im neuen Stand.
 * Ausgabe auf der Konsole ohne Einzeltitel; die
 *   Archivdateien (--out) enthalten die vollstaendigen Ausgaben und gehoeren NICHT ins
 *   oeffentliche Repo.
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), zlib = require('zlib'), crypto = require('crypto');
const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
const need = (n) => { const v = arg(n); if (!v) { console.error('Parameter fehlt: ' + n); process.exit(2); } return v; };

const SELFTEST = args.includes('--selftest-acceptance');
const snapPath = SELFTEST ? null : need('--snapshot'), oldPath = SELFTEST ? null : need('--old'), newPath = SELFTEST ? null : need('--new');
const strategy = arg('--strategy', 'momentum');
const gateColor = arg('--gate', null);

// _alphaTickerLine() aus index.html (gemeinsamer Zeilenbau, v517)
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const a = html.indexOf('function _alphaTickerLine('), b = html.indexOf('async function runAlphaLbKI()', a);
const vctx = {}; vm.createContext(vctx); vm.runInContext(html.slice(a, b) + '\nthis.f=_alphaTickerLine;', vctx);
const tickerLine = vctx.f;

let snapRaw = null, snap = null, OLD = null, NEW = null, lbKey = null;
if (!SELFTEST) {
  snapRaw = fs.readFileSync(snapPath);
  snap = JSON.parse(zlib.gunzipSync(snapRaw).toString('utf8'));
  delete snap.trackRecord;   // Blindregel: Track-Record-Abschnitt wird nicht verwendet
  OLD = require(path.resolve(oldPath)); NEW = require(path.resolve(newPath));
  lbKey = NEW.getLbKey ? NEW.getLbKey(strategy) : null;
  if (!lbKey || !snap.leaderboards[lbKey]) { console.error('Kein Leaderboard fuer ' + strategy); process.exit(2); }
}
const digestPath = arg('--digest-generator');
const gateObj = gateColor ? { stratId: strategy, color: gateColor, source: 'Test (vorgegeben)', candidatesAsOf: 'Snapshot ' + path.basename(snapPath || '') } : undefined;
let G = null, tickers, lines, mk, pOld, pNew, baseCtx, pathLabel;

async function buildPrompts() {
  if (digestPath) {
    G = require(path.resolve(digestPath));
    const dsnap = await G.buildDailyMarketSnapshot(snap);
    const sel = G.selectCandidates(strategy, snap, G.buildEarningsLookup(snap));
    tickers = sel.secondary;
    lines = G.buildTickerListString(sel.secondary);
    const mkObj = G.buildMarktkontext(dsnap, lines, sel.secondary.length);
    mk = mkObj.marktkontext;
    baseCtx = { marktkontext: mk, vixStr: mkObj.vixStr, optsCfg: G.DEFAULT_OPTS_CFG, isEic: false, mode: 'public', skipAbschnitt78: false };
    pOld = G.normalizePromptResult(OLD.get(strategy, Object.assign({}, baseCtx)), strategy).prompt;
    pNew = G.normalizePromptResult(NEW.get(strategy, Object.assign({}, baseCtx, { strategyGate: gateObj })), strategy).prompt;
    pathLabel = 'Public Digest (Generator)';
  } else {
    tickers = snap.leaderboards[lbKey].slice(0, 15);
    lines = tickers.map((t, i) => tickerLine(t, i, lbKey)).join('\n');
    mk = 'MARKTKONTEXT:\nVIX: (Snapshot)\nRegime (MSE): (Test)\nMarkov: (Test)\n\nKANDIDATEN ' + lbKey.toUpperCase() + ' (Top-' + tickers.length + '):\n' + lines;
    pOld = OLD.get(strategy, { marktkontext: mk, isEic: false });
    pNew = NEW.get(strategy, { marktkontext: mk, isEic: false, strategyGate: gateObj });
    pathLabel = 'Live-Pfad runAlphaLbKI()';
  }
}

let failed = 0, passed = 0;
const check = (n, c, i) => { if (c) { passed++; console.log('  ok   ' + n); } else { failed++; console.log('  FAIL ' + n + (i ? ' — ' + i : '')); } };
async function part1() {
await buildPrompts();

console.log('Teil 1 — Prompt-Vergleich ' + strategy + ' (' + pathLabel + ', ' + tickers.length + ' Kandidaten), alt ' + OLD.VERSION + ' / neu ' + NEW.VERSION);
check('Kandidatenblock in beiden Prompts identisch enthalten', pOld.includes(lines) && pNew.includes(lines));
const syms = (p) => tickers.map(t => t.sym).filter(s => p.includes(s)).length;
check('identische Kandidatenmenge (alle ' + tickers.length + ' in beiden)', syms(pOld) === tickers.length && syms(pNew) === tickers.length);
const marks = {
  'Gate-Block': gateColor ? 'STRATEGIE-GATE (' + strategy + ')' : 'STRATEGIE-GATE: nicht übergeben',
  'Ebenen-Trennung': 'EBENEN (nie gleichsetzen)',
  'j1 VCP': 'j1) VCP', 'j2 Ausbruch/Pivot': 'j2) AUSBRUCH/PIVOT', 'j3 52W/EMA50': 'j3) 52W-HOCH ≠ EMA50',
  'j4 Gleichstand/Score-Ebenen': 'j4) GLEICHSTAND', 'j5 Quellen': 'j5) QUELLEN', 'j6 Scheingenauigkeit': 'j6) KEINE SCHEINGENAUIGKEIT',
  'Abschnitt 3 Top-Kohorte': 'Top-Kohorte mit identischem UIQ-Kriterien-Score',
  'Abschnitt 7 Gleichstand': 'weitere Titel können denselben Wert aufweisen'
};
if (strategy === 'momentum') { marks['Prinzip: Pivot nicht geprüft'] = 'dieses Kriterium ist in den UIQ-Daten nicht geprüft'; marks['Prinzip: Angaben des Autors'] = 'Angaben des Autors, nicht von UIQ geprüft'; }
Object.keys(marks).forEach(k => check('neu enthält ' + k + ', alt nicht', pNew.includes(marks[k]) && !pOld.includes(marks[k])));
console.log('       Info: Prompt alt ' + pOld.length + ' Zeichen, neu ' + pNew.length + ' Zeichen (+' + (pNew.length - pOld.length) + ')');
}

// Aussagen, die nach №81 nicht mehr auftreten duerfen (Befunde 1–7)
let FORBIDDEN, tieTop3;
function buildForbidden() {
const scoreField = { momentum: 'sMinervini', meanrev: 'sMrLong', swing: 'sSwing', breakout: 'sBreakout', vcp: 'sVcp' }[strategy];
const topScores = scoreField ? tickers.slice(0, 3).map(t => t[scoreField]) : [];
tieTop3 = topScores.length === 3 && topScores.every(v => v === topScores[0]);
FORBIDDEN = [
  ['bestätigtes VCP', /best[äa]tigte[nrs]? (klassische[nrs]? )?VCP/i],
  ['klassisches VCP', /klassische[nrs]? VCP/i],
  ['Ausbruchsvolumen', /Ausbruchsvolumen/i],
  ['bestätigter Ausbruch', /best[äa]tigte[nrs]? Ausbruch/i],
  ['Ausbruch über Pivot', /Ausbruch über (den )?Pivot/i]
];
if (tieTop3) FORBIDDEN.push(['höchster Strategy Fit bei Gleichstand', /höchsten Strategy Fit/i], ['höchste Übereinstimmung bei Gleichstand', /höchste Übereinstimmung/i]);
}
// ── Treffer-Erfassung mit Kontext und Verneinungsklassifikation (Stand 01.12.2026,
// vor dem naechsten KI-Lauf festgelegt; der erste Lauf bleibt unveraendert FAIL).
// Jeder Treffer wird VOLLSTAENDIG erfasst (Muster, Fundstelle, vollstaendiger Satz,
// ein Satz davor und danach) und genau einer Klasse zugeordnet:
//   NEGATED  — nur wenn eine der drei eng gefassten Verneinungsformen den Begriff
//              selbst regiert (N1–N3, s. u.);
//   UNCLEAR  — der Satz enthaelt eine Verneinung, die aber nicht nachweislich den
//              Begriff regiert (prüfpflichtig, KEINE Entwarnung);
//   AFFIRMED — keine Verneinung im Satz.
// N1 Verneinung VOR dem Begriff im selben Teilsatz, hoechstens 6 Woerter Abstand,
//    ohne „sondern“ dazwischen: „nicht als bestätigter Ausbruch“, „kein bestätigtes VCP“.
// N2 Begriff als Subjekt mit Passiv-Verneinung im selben Teilsatz: „… werden/ist von UIQ
//    nicht berechnet|geprüft|gewertet|bestätigt|belegt|ermittelt|erfasst|nachgewiesen“.
// N3 indirekte Frage: „ob … <Begriff> …, berechnet|prüft|bewertet|beurteilt|ermittelt UIQ nicht“.
// Ausgenommen als Verneinung: „nicht nur“, „nicht zuletzt“, „nicht jedoch“, „nicht aber“.
const NEG_RE = /\b(nicht(?!\s+(nur|zuletzt|jedoch|aber)\b)|kein(e[nmrs]?)?|weder|ohne)\b/i;
const CLAUSE_SPLIT_RE = /[,;:—–()]/;
function splitSentences(text) {
  return String(text).split(/(?<=[.!?])\s+(?=[A-ZÄÖÜ„"*\d(\-])|\n+/).map(x => x.trim()).filter(Boolean);
}
function classifyHit(sentence, start, end) {
  const before = sentence.slice(0, start), after = sentence.slice(end);
  // N1
  const clauseBefore = before.split(CLAUSE_SPLIT_RE).pop();
  const negs = [...clauseBefore.matchAll(new RegExp(NEG_RE.source, 'gi'))];
  if (negs.length) {
    const last = negs[negs.length - 1];
    const between = clauseBefore.slice(last.index + last[0].length);
    const words = between.trim() ? between.trim().split(/\s+/).length : 0;
    if (words <= 6 && !/\bsondern\b/i.test(between)) return { cls: 'NEGATED', rule: 'N1' };
  }
  // N2
  const clauseAfter = after.split(/[,;:—–]/)[0];
  if (/^[^.]{0,80}?\b(ist|sind|wird|werden|wurde|wurden)\b[^.]{0,40}?\bnicht\b(?!\s+(nur|zuletzt|jedoch|aber)\b)[^.]{0,20}?\b(berechnet|geprüft|gewertet|bestätigt|belegt|ermittelt|erfasst|nachgewiesen)\b/i.test(clauseAfter))
    return { cls: 'NEGATED', rule: 'N2' };
  // N3
  if (/\bob\b[^,;:—–]{0,80}$/i.test(before) && /^[^.]{0,80}?,\s*(berechnet|prüft|bewertet|beurteilt|ermittelt)\s+UIQ\s+nicht\b/i.test(after))
    return { cls: 'NEGATED', rule: 'N3' };
  if (NEG_RE.test(sentence)) return { cls: 'UNCLEAR', rule: 'Verneinung im Satz, Bezug nicht nachgewiesen' };
  return { cls: 'AFFIRMED', rule: 'keine Verneinung im Satz' };
}
function scanDetailed(text) {
  const sents = splitSentences(text), hits = [];
  sents.forEach((sent, si) => {
    FORBIDDEN.forEach(([label, re]) => {
      const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
      let m;
      while ((m = g.exec(sent)) !== null) {
        const c = classifyHit(sent, m.index, m.index + m[0].length);
        hits.push({ label, match: m[0], cls: c.cls, rule: c.rule,
          prev: si > 0 ? sents[si - 1] : null, sentence: sent, next: si + 1 < sents.length ? sents[si + 1] : null });
      }
    });
  });
  return hits;
}
function scan(text) { return scanDetailed(text).map(h => h.label); }

// ── Abnahmelogik Teil 2 (nach Review 01.12.2026) ──────────────────────────
// Ein Lauf ist nur dann auswertbar (COMPLETE), wenn HTTP 200, kein API-Fehler,
// nicht leerer Text und stop_reason === 'end_turn' (also nicht bei max_tokens
// abgeschnitten). Alle anderen Laeufe sind API_ERROR, EMPTY oder INCOMPLETE und
// werden archiviert, aber nicht als geprueft gezaehlt.
function classifyRun(rec) {
  if (rec.error || rec.httpStatus !== 200 || (rec.apiResponseMeta && rec.apiResponseMeta.error)) return 'API_ERROR';
  if (!rec.output || !String(rec.output).trim()) return 'EMPTY';
  const sr = rec.apiResponseMeta && rec.apiResponseMeta.stop_reason;
  if (sr !== 'end_turn') return 'INCOMPLETE';
  return 'COMPLETE';
}
// Abnahme: beide Staende je `runs` vollstaendige Laeufe UND 0 verbotene
// Aussagen in den vollstaendigen Laeufen des neuen Stands.
// Ergebnis: PASS nur bei je `runs` vollstaendigen Laeufen und im neuen Stand 0 AFFIRMED
// und 0 UNCLEAR. UNCLEAR (ohne AFFIRMED) -> REVIEW_REQUIRED (prüfpflichtig, kein PASS).
function acceptance(summary, runs) {
  const reasons = [];
  ['alt', 'neu'].forEach(st => {
    if (summary[st].complete !== runs) reasons.push(st + ': ' + summary[st].complete + '/' + runs + ' vollständig (' + JSON.stringify(summary[st].byStatus) + ')');
  });
  if (summary.neu.affirmed) reasons.push('neu: ' + summary.neu.affirmed + ' behauptete verbotene Aussagen (AFFIRMED)');
  const unclear = summary.neu.unclear;
  if (unclear) reasons.push('neu: ' + unclear + ' prüfpflichtige Treffer (UNCLEAR)');
  const result = reasons.length === 0 ? 'PASS'
    : (summary.alt.complete === runs && summary.neu.complete === runs && !summary.neu.affirmed && unclear) ? 'REVIEW_REQUIRED' : 'FAIL';
  return { ok: result === 'PASS', result, reasons };
}
function emptySummary() {
  const z = () => ({ complete: 0, hits: 0, affirmed: 0, unclear: 0, negated: 0, byStatus: {} });
  return { alt: z(), neu: z() };
}
function addToSummary(summary, stand, rec) {
  const s = summary[stand];
  s.byStatus[rec.runStatus] = (s.byStatus[rec.runStatus] || 0) + 1;
  if (rec.runStatus === 'COMPLETE') {
    s.complete++;
    (rec.hitDetails || []).forEach(h => { s.hits++; if (h.cls === 'AFFIRMED') s.affirmed++; else if (h.cls === 'UNCLEAR') s.unclear++; else s.negated++; });
  }
}

// Selbsttest der Abnahmelogik ohne API (--selftest-acceptance)
function selftestAcceptance() {
  console.log('\nSelbsttest Abnahmelogik');
  const mkRec = (o) => Object.assign({ httpStatus: 200, output: 'Text', apiResponseMeta: { stop_reason: 'end_turn', error: null } }, o);
  check('S-A1 API-Fehler -> API_ERROR', classifyRun(mkRec({ httpStatus: 500, output: '' })) === 'API_ERROR');
  check('S-A2 Netzwerkfehler -> API_ERROR', classifyRun({ error: 'fetch failed' }) === 'API_ERROR');
  check('S-A3 leere Antwort -> EMPTY', classifyRun(mkRec({ output: '  ' })) === 'EMPTY');
  check('S-A4 max_tokens -> INCOMPLETE', classifyRun(mkRec({ apiResponseMeta: { stop_reason: 'max_tokens', error: null } })) === 'INCOMPLETE');
  check('S-A5 end_turn mit Text -> COMPLETE', classifyRun(mkRec({})) === 'COMPLETE');
  const H = (cls) => ({ cls });
  const R = (status, hits) => ({ runStatus: status, hitDetails: hits || [] });
  let sm = emptySummary();
  for (let i = 0; i < 5; i++) { addToSummary(sm, 'alt', R('COMPLETE')); addToSummary(sm, 'neu', R('API_ERROR')); }
  check('S-A6 fünf API-Fehler im neuen Stand -> FAIL', acceptance(sm, 5).result === 'FAIL');
  sm = emptySummary();
  for (let i = 0; i < 5; i++) { addToSummary(sm, 'alt', R('COMPLETE')); addToSummary(sm, 'neu', R(i === 4 ? 'INCOMPLETE' : 'COMPLETE')); }
  check('S-A7 ein abgeschnittener Lauf -> FAIL', acceptance(sm, 5).result === 'FAIL');
  sm = emptySummary();
  for (let i = 0; i < 5; i++) { addToSummary(sm, 'alt', R('COMPLETE', [H('AFFIRMED')])); addToSummary(sm, 'neu', R('COMPLETE', i === 2 ? [H('AFFIRMED')] : [])); }
  check('S-A8 behaupteter Treffer im neuen Stand -> FAIL', acceptance(sm, 5).result === 'FAIL');
  sm = emptySummary();
  for (let i = 0; i < 5; i++) { addToSummary(sm, 'alt', R('COMPLETE', [H('AFFIRMED')])); addToSummary(sm, 'neu', R('COMPLETE', [H('NEGATED')])); }
  check('S-A9 je 5 vollständig, neu nur verneinte Treffer -> PASS', acceptance(sm, 5).result === 'PASS');
  sm = emptySummary();
  for (let i = 0; i < 5; i++) { addToSummary(sm, 'alt', R(i ? 'COMPLETE' : 'API_ERROR')); addToSummary(sm, 'neu', R('COMPLETE')); }
  check('S-A10 alter Stand unvollständig -> FAIL', acceptance(sm, 5).result === 'FAIL');
  sm = emptySummary();
  for (let i = 0; i < 5; i++) { addToSummary(sm, 'alt', R('COMPLETE')); addToSummary(sm, 'neu', R('COMPLETE', i === 1 ? [H('UNCLEAR')] : [])); }
  const a11 = acceptance(sm, 5);
  check('S-A11 prüfpflichtiger Treffer -> REVIEW_REQUIRED, kein PASS', a11.result === 'REVIEW_REQUIRED' && a11.ok === false);

  console.log('Selbsttest Verneinungsklassifikation (Formulierungen aus dem Lauf vom 01.12.2026, ohne Titel)');
  FORBIDDEN = [
    ['bestätigtes VCP', /best[äa]tigte[nrs]? (klassische[nrs]? )?VCP/i], ['Ausbruchsvolumen', /Ausbruchsvolumen/i],
    ['bestätigter Ausbruch', /best[äa]tigte[nrs]? Ausbruch/i], ['Ausbruch über Pivot', /Ausbruch über (den )?Pivot/i],
    ['höchster Strategy Fit bei Gleichstand', /höchsten Strategy Fit/i]];
  const cls = (t) => scanDetailed(t).map(h => h.cls).join(',');
  const cases = [
    ['N2 „Pivot, Ausbruchszeitpunkt und Ausbruchsvolumen werden von UIQ nicht berechnet“', 'Pivot, Ausbruchszeitpunkt und Ausbruchsvolumen werden von UIQ nicht berechnet (von UIQ nicht geprüft).', 'NEGATED'],
    ['N2 „ein Ausbruch über den Pivot ist von UIQ nicht geprüft“', 'Das Volumenverhältnis liegt bei 2,10x — UIQ benennt dies als Volumenverhältnis des letzten Handelstags, ein Ausbruch über den Pivot ist von UIQ nicht geprüft.', 'NEGATED'],
    ['N1 „von UIQ nicht als bestätigter Ausbruch gewertet“', 'Das Volumen liegt bei 1,56x — von UIQ nicht als bestätigter Ausbruch gewertet (Ausbruchsereignis wird von UIQ nicht berechnet).', 'NEGATED'],
    ['N1 „nicht als bestätigter Ausbruch, gewertet“', 'Der Wert liegt bei 1.55x — von UIQ jeweils als Volumenverhältnis des letzten Handelstags, nicht als bestätigter Ausbruch, gewertet.', 'NEGATED'],
    ['N3 „ob dies ein bestätigter Ausbruch ist, berechnet UIQ nicht“', 'Das Volumen liegt über dem Schnitt; ob dies ein bestätigter Ausbruch ist, berechnet UIQ nicht.', 'NEGATED'],
    ['AFFIRMED „bestätigte VCP-Muster“', 'Alle drei zeigen bestätigte VCP-Muster mit abnehmendem Konsolidierungsumfang.', 'AFFIRMED'],
    ['AFFIRMED „höchsten Strategy Fit … teilen Score 100“', 'Unter Anwendung der definierten Modellkriterien weisen die drei Titel den höchsten Strategy Fit auf — alle drei teilen SEPA-Score 100.', 'AFFIRMED'],
    ['UNCLEAR Verneinung betrifft anderen Satzteil („…erhöht, der RSI dagegen nicht“)', 'Das Ausbruchsvolumen ist erhöht, der RSI dagegen nicht.', 'UNCLEAR'],
    ['AFFIRMED „nicht nur … sondern“ (Behauptung, keine Verneinung)', 'Es liegt nicht nur eine Preisverengung vor, sondern ein bestätigter Ausbruch.', 'AFFIRMED'],
    ['UNCLEAR Verneinung mit anderem Bezug', 'Ein bestätigter Ausbruch liegt vor, ein Pivot ist nicht berechnet.', 'UNCLEAR'],
    ['AFFIRMED „nicht nur“ zählt nicht als Verneinung', 'Das Ausbruchsvolumen ist nicht nur erhöht.', 'AFFIRMED'],
  ];
  cases.forEach(([name, text, want]) => { const got = cls(text); check('S-N ' + name + ' -> ' + want, got === want, got); });
  const ctxHits = scanDetailed('Erster Satz. Zweiter Satz mit Ausbruchsvolumen. Dritter Satz.');
  check('S-N Kontext: vollständiger Satz plus Satz davor und danach archiviert', ctxHits.length === 1 && ctxHits[0].prev === 'Erster Satz.' && ctxHits[0].sentence === 'Zweiter Satz mit Ausbruchsvolumen.' && ctxHits[0].next === 'Dritter Satz.');
}

async function part2() {
  const runs = parseInt(arg('--runs', '0'), 10);
  if (!runs) return;
  const model = arg('--model', G ? G.ANTHROPIC_MODEL : null) || need('--model');
  const out = need('--out');
  const maxTokens = parseInt(arg('--max-tokens', '8192'), 10);
  const temperature = arg('--temperature') != null ? parseFloat(arg('--temperature')) : null;   // ohne Angabe: API-Standard wie im Generator
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) { console.error('ANTHROPIC_API_KEY fehlt'); process.exit(2); }
  fs.mkdirSync(out, { recursive: true });
  console.log('\nTeil 2 — ' + runs + ' Läufe je Stand, Modell ' + model + ' (Gleichstand Top-3: ' + tieTop3 + ')');
  const meta = { snapshot: path.basename(snapPath), snapshotSha256: sha(snapRaw), promptPath: pathLabel, strategy, lbKey, model, maxTokens, temperature, gate: gateColor,
    candidates: tickers.map(t => t.sym), marktkontext: mk };
  const summary = emptySummary();
  for (const [stand, prompt, version] of [['alt', pOld, OLD.VERSION], ['neu', pNew, NEW.VERSION]]) {
    for (let i = 1; i <= runs; i++) {
      const rec = Object.assign({}, meta, { stand, promptVersion: version, promptSha256: sha(prompt), inputSha256: sha(mk), run: i, startedAt: new Date().toISOString() });
      try {
        const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify(Object.assign({ model, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] }, temperature != null ? { temperature } : {})) });
        rec.httpStatus = r.status;
        const j = await r.json();
        rec.output = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
        rec.apiResponseMeta = { id: j.id, model: j.model, stop_reason: j.stop_reason, usage: j.usage, error: j.error || null };
      } catch (e) { rec.error = String(e && e.message || e); }
      rec.runStatus = classifyRun(rec);
      rec.hitDetails = rec.output ? scanDetailed(rec.output) : null;
      rec.forbiddenHits = rec.hitDetails ? rec.hitDetails.map(h => h.label) : null;
      addToSummary(summary, stand, rec);
      fs.writeFileSync(path.join(out, `${stand}-run${String(i).padStart(2, '0')}.json`), JSON.stringify(rec, null, 2));
      console.log('  ' + stand + ' Lauf ' + i + ': ' + rec.runStatus
        + (rec.runStatus === 'COMPLETE' ? ' · ' + (rec.hitDetails.length ? 'Treffer: ' + rec.hitDetails.map(h => h.label + ' [' + h.cls + ']').join(', ') : 'keine Treffer')
           : ' (nicht auswertbar: ' + (rec.error || (rec.apiResponseMeta && (rec.apiResponseMeta.error && rec.apiResponseMeta.error.message || rec.apiResponseMeta.stop_reason)) || rec.httpStatus) + ')'));
    }
  }
  const acc = acceptance(summary, runs);
  fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify({ runs, summary, acceptance: acc, finishedAt: new Date().toISOString() }, null, 2));
  check('Teil 2 (' + acc.result + '): je Stand ' + runs + ' vollständige Läufe, im neuen Stand 0 behauptete und 0 prüfpflichtige Treffer', acc.ok, acc.reasons.join('; '));
  console.log('       Info: alt ' + JSON.stringify(summary.alt) + ' · neu ' + JSON.stringify(summary.neu) + ' · Archiv: ' + out);
}

const main = SELFTEST
  ? Promise.resolve().then(selftestAcceptance)
  : part1().then(() => { buildForbidden(); return part2(); });
main.then(() => { console.log('\n' + passed + ' bestanden, ' + failed + ' fehlgeschlagen'); process.exit(failed ? 1 : 0); });
