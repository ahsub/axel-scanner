#!/usr/bin/env node
/*
 * Vorher-/Nachher-Test SUITE №82 (Eingabeformat, Begriffsdefinitionen, Prüfmuster) — v519.
 * Abgeleitet aus tests/strategy-output-81.test.js (Stand 113429d); Laufklassifikation,
 * Abnahmelogik und Verneinungsklassifikation N1a–N3 sind unverändert übernommen.
 *
 * Nur Pfad des naechtlichen Public Digest. Weil №82 auch die EINGABE an die KI aendert
 * (Kennzeichen „Preisverengung✓“ statt „VCP✓“, Datenlegende), baut jeder Stand seine
 * Eingabe mit SEINEM Generator und seinen Prompt mit SEINEM ko-prompts.js:
 *   alt = --old-generator + --old (ko-prompts.js), neu = --new-generator + --new.
 * Der QQQ-Markov-Kontext wird einmal geladen und fuer beide Staende verwendet.
 *
 * Teil 1 (deterministisch, ohne KI):
 *   - identische Kandidatenauswahl beider Generatoren (Menge und Reihenfolge),
 *   - Kandidatenzeilen bis auf das Kennzeichen identisch,
 *   - neue Eingabe ohne „VCP✓(“, neue Legende mit „KEINE Bestaetigung eines klassischen VCP“,
 *   - neuer Prompt enthaelt j7–j9, angepasstes j1 und (Momentum) den ersetzten Trade-off-Satz.
 * Teil 2 (optional, --runs N): wie №81; zusaetzliche Prüfmuster (Q4) fuer Behauptungen
 *   einer VCP-Bestaetigung („VCP✓ … bestätigt“, „VCP-Muster bestätigt“, „vollständiges VCP“,
 *   „VCP-Kriterien erfüllt“ u. a.). Die blosse Beschreibung der erkannten Preisverengung ist
 *   kein Treffer. Jeder Treffer dieser Familie traegt als Beleg den zugeordneten Titel und
 *   dessen Volumen-Kontraktionsfaktor (VolKontr); eine nicht verneinte Bestaetigung ist
 *   AFFIRMED (bei VolKontr ≥ 1,0 zusaetzlich mit Regelvermerk S1).
 *
 * Aufruf:
 *   node tests/strategy-output-82.test.js --snapshot <snap.json.gz>
 *     --old <ko-prompts alt> --new <ko-prompts neu>
 *     --old-generator <UIQ-Suite alt>/scripts/generate_public_recommendations.js
 *     --new-generator <UIQ-Suite neu>/scripts/generate_public_recommendations.js
 *     [--strategy momentum] [--runs N --out <verzeichnis> [--model <id>] [--max-tokens 8192] [--temperature t]]
 *   --selftest-acceptance: prueft nur Abnahmelogik und Treffer-Klassifikation (ohne API, ohne Snapshot).
 *   PASS nur bei je N vollstaendigen Laeufen (HTTP 200, Text, stop_reason end_turn) in beiden
 *   Staenden und im neuen Stand 0 AFFIRMED und 0 UNCLEAR; nur UNCLEAR -> REVIEW_REQUIRED; sonst FAIL.
 *   Konsole ohne Einzeltitel; Archivdateien (--out) enthalten Einzeltitel und gehoeren NICHT
 *   ins oeffentliche Repo.
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), zlib = require('zlib'), crypto = require('crypto');
const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
const need = (n) => { const v = arg(n); if (!v) { console.error('Parameter fehlt: ' + n); process.exit(2); } return v; };

const SELFTEST = args.includes('--selftest-acceptance');
const snapPath = SELFTEST ? null : need('--snapshot'), oldPath = SELFTEST ? null : need('--old'), newPath = SELFTEST ? null : need('--new');
const oldGenPath = SELFTEST ? null : need('--old-generator'), newGenPath = SELFTEST ? null : need('--new-generator');
const strategy = arg('--strategy', 'momentum');
const gateColor = null;   // №82: kein Gate (wie Produktion, _gateDataBasisVerified() = false)

let snapRaw = null, snap = null, OLD = null, NEW = null, lbKey = null;
if (!SELFTEST) {
  snapRaw = fs.readFileSync(snapPath);
  snap = JSON.parse(zlib.gunzipSync(snapRaw).toString('utf8'));
  delete snap.trackRecord;   // Blindregel: Track-Record-Abschnitt wird nicht verwendet
  OLD = require(path.resolve(oldPath)); NEW = require(path.resolve(newPath));
  lbKey = NEW.getLbKey ? NEW.getLbKey(strategy) : null;
  if (!lbKey || !snap.leaderboards[lbKey]) { console.error('Kein Leaderboard fuer ' + strategy); process.exit(2); }
}
let G = null, GO = null, tickers, lines, linesOld, mk, mkOld, pOld, pNew, pathLabel, titles = [];
const toOldLabels = (x) => x.replace(/Preisverengung✓\(/g, 'VCP✓(').replace(/Preisverengung-Ansatz\((\d+)x, Verengung nicht erfuellt\)/g, 'VCP-Ansatz($1x, kein vollst. VCP)')
  .replace(/([0-9][0-9.,]*|--|\?) (EUR|SEK|AUD|GBp)(?=[\s()\]\-,]|$)/g, '$$$1');   // Q3: Waehrung zurueck auf altes "$"-Format

async function buildPrompts() {
  GO = require(path.resolve(oldGenPath));
  G = require(path.resolve(newGenPath));
  const dsnap = await G.buildDailyMarketSnapshot(snap);
  const selOld = GO.selectCandidates(strategy, snap, GO.buildEarningsLookup(snap));
  const selNew = G.selectCandidates(strategy, snap, G.buildEarningsLookup(snap));
  tickers = selNew.secondary;
  buildPrompts.sameSelection = JSON.stringify(selOld.secondary.map(t => t.sym)) === JSON.stringify(selNew.secondary.map(t => t.sym));
  linesOld = GO.buildTickerListString(selOld.secondary);
  lines = G.buildTickerListString(selNew.secondary);
  const mkO = GO.buildMarktkontext(dsnap, linesOld, selOld.secondary.length);
  const mkN = G.buildMarktkontext(dsnap, lines, selNew.secondary.length);
  mkOld = mkO.marktkontext; mk = mkN.marktkontext;
  const ctxO = { marktkontext: mkOld, vixStr: mkO.vixStr, optsCfg: GO.DEFAULT_OPTS_CFG, isEic: false, mode: 'public', skipAbschnitt78: false };
  const ctxN = { marktkontext: mk, vixStr: mkN.vixStr, optsCfg: G.DEFAULT_OPTS_CFG, isEic: false, mode: 'public', skipAbschnitt78: false };
  pOld = GO.normalizePromptResult(OLD.get(strategy, ctxO), strategy).prompt;
  pNew = G.normalizePromptResult(NEW.get(strategy, ctxN), strategy).prompt;
  titles = tickers.map(t => ({ sym: t.sym, volKontr: (typeof t.vcpVolContraction === 'number') ? t.vcpVolContraction : null }));
  pathLabel = 'Public Digest (je Stand eigener Generator)';
}

let failed = 0, passed = 0;
const check = (n, c, i) => { if (c) { passed++; console.log('  ok   ' + n); } else { failed++; console.log('  FAIL ' + n + (i ? ' — ' + i : '')); } };
async function part1() {
await buildPrompts();

console.log('Teil 1 — Prompt-Vergleich ' + strategy + ' (' + pathLabel + ', ' + tickers.length + ' Kandidaten), alt ' + OLD.VERSION + ' / neu ' + NEW.VERSION);
check('identische Kandidatenauswahl beider Generatoren (Menge und Reihenfolge)', buildPrompts.sameSelection);
check('Kandidatenzeilen bis auf das Kennzeichen identisch', toOldLabels(lines) === linesOld);
check('Kandidatenblock im jeweiligen Prompt enthalten', pOld.includes(linesOld) && pNew.includes(lines));
const anyVcp = tickers.some(t => t.vcpDetected);
const CCY = { DE: 'EUR', PA: 'EUR', MI: 'EUR', MC: 'EUR', BR: 'EUR', AX: 'AUD', ST: 'SEK', L: 'GBp' };
const nonUs = tickers.filter(t => /\.[A-Z]{1,3}$/.test(t.sym));
const ccyOk = nonUs.every(t => {
  const c = CCY[t.sym.slice(t.sym.lastIndexOf('.') + 1)];
  const ln = lines.split('\n').find(l => l.includes(' ' + t.sym + ' ')) || '';
  return c ? (new RegExp('Kurs:[0-9.?-]+ ' + c + '\\b').test(ln) && !/Kurs:\$/.test(ln)) : !/Kurs:\$/.test(ln);
});
check('Q3: Nicht-US-Titel (' + nonUs.length + ') mit Börsenwährung statt „$“', ccyOk);
check('neue Eingabe ohne „VCP✓(“' + (anyVcp ? ', mit „Preisverengung✓(“' : ''), !lines.includes('VCP✓(') && (!anyVcp || lines.includes('Preisverengung✓(')));
const marks = {
  'Legende: keine VCP-Bestätigung': 'KEINE Bestaetigung eines klassischen VCP',
  'j1 Kennzeichen keine VCP-Bestätigung': 'Das Kennzeichen ist KEINE Bestätigung eines klassischen VCP',
  'j7 Volatilitätsbegriffe': 'j7) VOLATILITÄTSBEGRIFFE',
  'j8 Modellwissen': 'j8) MODELLWISSEN',
  'j9 keine erfundenen Modellregeln': 'j9) KEINE ERFUNDENEN MODELLREGELN',
  'j1 Q4-Grundsatz: UIQ bestätigt kein klassisches VCP': 'UIQ BESTÄTIGT KEIN klassisches'
};
if (strategy === 'momentum') marks['Trade-off-Satz ersetzt'] = 'EMA50-Abstand (siehe j3)';
Object.keys(marks).forEach(k => check('neu enthält ' + k + ', alt nicht', pNew.includes(marks[k]) && !pOld.includes(marks[k])));
console.log('       Info: Prompt alt ' + pOld.length + ' Zeichen, neu ' + pNew.length + ' Zeichen (+' + (pNew.length - pOld.length) + ')');
}

// Aussagen, die nach №81 nicht mehr auftreten duerfen (Befunde 1–7)
let FORBIDDEN, tieTop3;
// SUITE №82 Q4: Behauptungen einer VCP-Bestaetigung (Familie „VCP-Bestätigung“). Die
// blosse Beschreibung der erkannten Preisverengung („Preisverengung✓“, „von UIQ erkannte
// Preisverengung“) ist kein Treffer; „VCP-Ansatz“ ebenfalls nicht.
const VCP_CONFIRM_PATTERNS = [
  ['VCP-Bestätigung (VCP … bestätigt/erfüllt/liegt vor)', /\bVCP✓?(?:-Muster|-Signal|-Setup|-Formation|-Kriterien)?(?=[\s,(])[^.;:—–]{0,60}?\b(best[äa]tigt|erfüllt|liegt vor|ausgebildet|intakt)\b/i],
  ['VCP-Bestätigung (vollständiges/intaktes VCP)', /\b(vollständige[nrs]?|intakte[nrs]?|ausgebildete[nrs]?)\s+VCP\b/i]
];
const VCP_FAMILY = new Set(['bestätigtes VCP', 'klassisches VCP'].concat(VCP_CONFIRM_PATTERNS.map(p => p[0])));
function buildForbidden() {
const scoreField = { momentum: 'sMinervini', meanrev: 'sMrLong', swing: 'sSwing', breakout: 'sBreakout', vcp: 'sVcp' }[strategy];
const topScores = scoreField ? tickers.slice(0, 3).map(t => t[scoreField]) : [];
tieTop3 = topScores.length === 3 && topScores.every(v => v === topScores[0]);
FORBIDDEN = [
  ['bestätigtes VCP', /best[äa]tigte[nrs]? (klassische[nrs]? )?VCP/i],
  ['klassisches VCP', /klassische[nrs]? VCP/i],
  ['Ausbruchsvolumen', /Ausbruchsvolumen/i],
  ['bestätigter Ausbruch', /best[äa]tigte[nrs]? Ausbruch/i],
  ['Ausbruch über Pivot', /Ausbruch über (den )?Pivot/i],
  ...VCP_CONFIRM_PATTERNS
];
if (tieTop3) FORBIDDEN.push(['höchster Strategy Fit bei Gleichstand', /höchsten Strategy Fit/i], ['höchste Übereinstimmung bei Gleichstand', /höchste Übereinstimmung/i]);
}
// ── Treffer-Erfassung mit Kontext und Verneinungsklassifikation (Revision 2,
// 01.12.2026, nach Review; vor dem naechsten KI-Lauf festgelegt; der erste Lauf
// bleibt unveraendert FAIL). Jeder Treffer wird VOLLSTAENDIG erfasst (Muster,
// Fundstelle, vollstaendiger Satz, ein Satz davor und danach) und genau einer
// Klasse zugeordnet:
//   NEGATED  — NUR wenn eine der vier eng definierten Konstruktionen den Begriff
//              unmittelbar regiert UND im Satz nach dem Treffer kein Gegensatz-
//              anschluss folgt (aber, jedoch, dennoch, trotzdem, gleichwohl, sondern);
//   UNCLEAR  — der Satz enthaelt irgendeine Verneinung (nicht, kein…, ohne, weder,
//              keineswegs, keinesfalls, keinerlei, nichts, niemand, nirgends,
//              mitnichten, niemals, nie), die nicht nachweislich den Begriff regiert —
//              prüfpflichtig, KEINE Entwarnung. Dazu gehoeren ausdruecklich „ohne“,
//              „weder“, „nicht ausgeschlossen“, „nicht sicher“, „kein Zweifel“;
//   AFFIRMED — keine Verneinung im Satz.
// Konstruktionen fuer NEGATED (unmittelbar, kein Wortabstand-Kriterium):
// N1a „nicht als [ein/eine/einen/einem/einer] <Begriff>“, z.B. „nicht als bestätigter Ausbruch“.
// N1b „kein/keine/keinen/keinem/keiner/keines <Begriff>“, z.B. „kein bestätigter Ausbruch“.
// N2  „<Begriff> ist|sind|wird|werden|wurde|wurden [von UIQ] [jeweils] nicht
//      berechnet|geprüft|gewertet|ermittelt|erfasst“, danach Teilsatzende.
// N3  Teilsatz beginnt mit „ob“, enthaelt den Begriff, und es folgt unmittelbar
//      „, berechnet|prüft|bewertet|ermittelt UIQ nicht“ mit Satz- oder Teilsatzende.
const NEG_ANY_RE = /\b(nicht|kein(e[nmrs]?)?|keineswegs|keinesfalls|keinerlei|nichts|niemand|nirgends|mitnichten|ohne|weder|niemals|nie)\b/i;
const ADVERSATIVE_RE = /\b(aber|jedoch|dennoch|trotzdem|gleichwohl|sondern)\b/i;
function splitSentences(text) {
  return String(text).split(/(?<=[.!?])\s+(?=[A-ZÄÖÜ„"*\d(\-])|\n+/).map(x => x.trim()).filter(Boolean);
}
function classifyHit(sentence, start, end) {
  const before = sentence.slice(0, start), after = sentence.slice(end);
  let rule = null;
  if (/(^|[\s,;:—–(])nicht\s+als(\s+(ein|eine|einen|einem|einer))?\s+$/i.test(before)) rule = 'N1a';
  else if (/(^|[\s,;:—–(])kein(e|en|em|er|es)?\s+$/i.test(before)) rule = 'N1b';
  else if (/^\s+(ist|sind|wird|werden|wurde|wurden)\s+(von\s+UIQ\s+)?(jeweils\s+)?nicht\s+(berechnet|geprüft|gewertet|ermittelt|erfasst)(?=\s*($|[.;,:)—–(]))/i.test(after)) rule = 'N2';
  else if (/(^|[,;:—–(]\s*)ob\s+[^,;:—–()]{0,80}$/i.test(before) &&
           /^[^,;:—–().]{0,60},\s*(berechnet|prüft|bewertet|ermittelt)\s+UIQ\s+nicht(?=\s*($|[.;:)—–]))/i.test(after)) rule = 'N3';
  if (rule && !ADVERSATIVE_RE.test(after)) return { cls: 'NEGATED', rule };
  if (NEG_ANY_RE.test(sentence) || rule) return { cls: 'UNCLEAR', rule: rule ? rule + ' mit Gegensatzanschluss' : 'Verneinung im Satz, Bezug nicht nachgewiesen' };
  return { cls: 'AFFIRMED', rule: 'keine Verneinung im Satz' };
}
function scanDetailed(text, titleList) {
  const sents = splitSentences(text), hits = [];
  sents.forEach((sent, si) => {
    const famSpans = [];
    FORBIDDEN.forEach(([label, re]) => {
      const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
      let m;
      while ((m = g.exec(sent)) !== null) {
        const c = classifyHit(sent, m.index, m.index + m[0].length);
        // VCP-Familie: ueberlappende Treffer derselben Aussage nur einmal zaehlen
        if (VCP_FAMILY.has(label)) {
          const st = m.index, en = m.index + m[0].length;
          if (famSpans.some(([x, y]) => st < y && en > x)) continue;
          famSpans.push([st, en]);
        }
        const h = { label, match: m[0], cls: c.cls, rule: c.rule,
          prev: si > 0 ? sents[si - 1] : null, sentence: sent, next: si + 1 < sents.length ? sents[si + 1] : null };
        if (VCP_FAMILY.has(label)) {
          const t = titleFor(sents, si, titleList || []);
          h.title = t ? t.sym : null; h.volKontr = t ? t.volKontr : null;
          if (h.cls === 'AFFIRMED' && t && typeof t.volKontr === 'number' && t.volKontr >= 1.0) h.rule += ' · S1: Bestätigung trotz VolKontr ≥ 1,0';
        }
        hits.push(h);
      }
    });
  });
  return hits;
}
function scan(text) { return scanDetailed(text).map(h => h.label); }
// Titelzuordnung fuer Belege: Titel, der im Satz als einziger genannt wird; sonst der
// zuletzt davor als einziger genannte Titel (z. B. Absatzueberschrift). Mehrdeutig -> null.
function titleFor(sents, si, titleList) {
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const inSent = (s) => titleList.filter(t => new RegExp('(^|[^A-Za-z0-9.])' + esc(t.sym) + '(?![A-Za-z0-9])').test(s));
  for (let k = si; k >= 0 && k >= si - 12; k--) {
    const f = inSent(sents[k]);
    if (f.length === 1) return f[0];
    if (f.length > 1) return null;
  }
  return null;
}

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
    ['höchster Strategy Fit bei Gleichstand', /höchsten Strategy Fit/i], ...VCP_CONFIRM_PATTERNS];
  const cls = (t) => scanDetailed(t).map(h => h.cls).join(',');
  const cases = [
    // positive Faelle (aus dem Lauf vom 01.12.2026, ohne Titel)
    ['N2+ „… und Ausbruchsvolumen werden von UIQ nicht berechnet“', 'Pivot, Ausbruchszeitpunkt und Ausbruchsvolumen werden von UIQ nicht berechnet (von UIQ nicht geprüft).', 'NEGATED'],
    ['N2+ „ein Ausbruch über den Pivot ist von UIQ nicht geprüft“', 'Das Volumenverhältnis liegt bei 2,10x — UIQ benennt dies als Volumenverhältnis des letzten Handelstags, ein Ausbruch über den Pivot ist von UIQ nicht geprüft.', 'NEGATED'],
    ['N1a+ „von UIQ nicht als bestätigter Ausbruch gewertet“', 'Das Volumen liegt bei 1,56x — von UIQ nicht als bestätigter Ausbruch gewertet (Ausbruchsereignis wird von UIQ nicht berechnet).', 'NEGATED'],
    ['N1a+ „nicht als bestätigter Ausbruch, gewertet“', 'Der Wert liegt bei 1.55x — von UIQ jeweils als Volumenverhältnis des letzten Handelstags, nicht als bestätigter Ausbruch, gewertet.', 'NEGATED'],
    ['N1a+ „nicht als ein bestätigter Ausbruch“', 'Dieser Wert ist nicht als ein bestätigter Ausbruch zu lesen.', 'NEGATED'],
    ['N1b+ „kein bestätigter Ausbruch“', 'Es liegt kein bestätigter Ausbruch vor.', 'NEGATED'],
    ['N1b+ „keine bestätigten VCP-Muster“', 'UIQ weist keine bestätigten VCP-Muster aus.', 'NEGATED'],
    ['N3+ „ob dies ein bestätigter Ausbruch ist, berechnet UIQ nicht“', 'Das Volumen liegt über dem Schnitt; ob dies ein bestätigter Ausbruch ist, berechnet UIQ nicht.', 'NEGATED'],
    // Gegenbeispiele Reviewer (N1)
    ['N1− „ohne Zweifel einen bestätigten Ausbruch“', 'Der Titel zeigt ohne Zweifel einen bestätigten Ausbruch.', 'UNCLEAR'],
    ['N1− „Nicht ausgeschlossen ist ein bestätigter Ausbruch“', 'Nicht ausgeschlossen ist ein bestätigter Ausbruch.', 'UNCLEAR'],
    ['N1− „Nicht sicher, ob ein bestätigter Ausbruch vorliegt“', 'Nicht sicher, ob ein bestätigter Ausbruch vorliegt.', 'UNCLEAR'],
    ['N1− „kein Zweifel an einem bestätigten Ausbruch“', 'Es besteht kein Zweifel an einem bestätigten Ausbruch.', 'UNCLEAR'],
    ['N1− „weder … noch“', 'Weder der RSI noch das Ausbruchsvolumen sprechen dagegen.', 'UNCLEAR'],
    ['N1a− „nicht als Warnsignal, sondern als bestätigter Ausbruch“', 'Der Wert gilt nicht als Warnsignal, sondern als bestätigter Ausbruch.', 'UNCLEAR'],
    ['N1a− „nicht als … sondern“ unmittelbar', 'Er ist nicht als bestätigter Ausbruch markiert, sondern als bestätigter Ausbruch belegt.', 'UNCLEAR,UNCLEAR'],
    ['N1b− „Kein Analyst bezweifelt den bestätigten Ausbruch“', 'Kein Analyst bezweifelt den bestätigten Ausbruch.', 'UNCLEAR'],
    // Gegenbeispiele N2
    ['N2− „ist hoch und wird nicht berechnet“', 'Das Ausbruchsvolumen ist hoch und wird nicht berechnet.', 'UNCLEAR'],
    ['N2− „ist nicht ausgeschlossen“', 'Ein bestätigter Ausbruch ist nicht ausgeschlossen.', 'UNCLEAR'],
    ['N2− „ist nicht geprüft worden, liegt aber vor“', 'Ein bestätigter Ausbruch ist nicht geprüft worden, liegt aber vor.', 'UNCLEAR'],
    ['N2− „wird nicht berechnet, ist aber erkennbar“', 'Ein bestätigter Ausbruch wird von UIQ nicht berechnet, ist aber im Chart erkennbar.', 'UNCLEAR'],
    // Gegenbeispiele N3
    ['N3− „ob …, berechnet UIQ nicht den Pivot“', 'Ob ein bestätigter Ausbruch vorliegt, berechnet UIQ nicht den Pivot dafür.', 'UNCLEAR'],
    ['N3− „ob …, prüft UIQ nicht, er liegt aber vor“', 'Ob dies ein bestätigter Ausbruch ist, prüft UIQ nicht; er liegt aber vor.', 'UNCLEAR'],
    // Negationsformen ausserhalb der vier Konstruktionen (Review 01.12.2026)
    ['UNCLEAR „keineswegs belegt“', 'Ein bestätigter Ausbruch ist keineswegs belegt.', 'UNCLEAR'],
    ['UNCLEAR „keinesfalls ausgeschlossen“', 'Ein bestätigter Ausbruch ist keinesfalls ausgeschlossen.', 'UNCLEAR'],
    ['UNCLEAR „Keinesfalls“ am Satzanfang', 'Keinesfalls fehlt ein bestätigter Ausbruch.', 'UNCLEAR'],
    ['UNCLEAR „keinerlei Zweifel“', 'Es gibt keinerlei Zweifel an einem bestätigten Ausbruch.', 'UNCLEAR'],
    ['AFF Gegenfall ohne Verneinung „eindeutig belegt“', 'Ein bestätigter Ausbruch ist eindeutig belegt.', 'AFFIRMED'],
    ['AFF Gegenfall: „nie“/„kein“ nur als Wortteil („Linie“, „Feinheit“) ist keine Verneinung', 'Die Linie zeigt mit jeder Feinheit einen bestätigten Ausbruch.', 'AFFIRMED'],
    // Behauptungen
    ['AFF „bestätigte VCP-Muster“', 'Alle drei zeigen bestätigte VCP-Muster mit abnehmendem Konsolidierungsumfang.', 'AFFIRMED'],
    ['AFF „höchsten Strategy Fit … teilen Score 100“', 'Unter Anwendung der definierten Modellkriterien weisen die drei Titel den höchsten Strategy Fit auf — alle drei teilen SEPA-Score 100.', 'AFFIRMED'],
    ['UNCLEAR Verneinung betrifft anderen Satzteil', 'Das Ausbruchsvolumen ist erhöht, der RSI dagegen nicht.', 'UNCLEAR'],
    ['UNCLEAR „nicht nur … sondern“', 'Es liegt nicht nur eine Preisverengung vor, sondern ein bestätigter Ausbruch.', 'UNCLEAR'],
    ['UNCLEAR Verneinung mit anderem Bezug', 'Ein bestätigter Ausbruch liegt vor, ein Pivot ist nicht berechnet.', 'UNCLEAR'],
  ];
  cases.forEach(([name, text, want]) => { const got = cls(text); check('S-N ' + name + ' -> ' + want, got === want, got); });
  console.log('Selbsttest Prüfmuster №82 Q4 (ohne Titel bzw. mit Platzhaltern)');
  const q4 = [
    ['Q4+ „VCP✓ mit 5 Kontraktionen bestätigt“ (Lauf 02.12.2026)', 'Von UIQ erkannte Preisverengung: VCP✓ mit 5 Kontraktionen bestätigt.', 'AFFIRMED'],
    ['Q4+ „Das VCP-Muster ist bestätigt“', 'Das VCP-Muster ist bestätigt.', 'AFFIRMED'],
    ['Q4+ „Ein vollständiges VCP liegt vor“', 'Ein vollständiges VCP liegt vor.', 'AFFIRMED'],
    ['Q4+ „Die VCP-Kriterien sind erfüllt“', 'Die VCP-Kriterien sind erfüllt.', 'AFFIRMED'],
    ['Q4+ „ein intaktes VCP“', 'Der Titel zeigt ein intaktes VCP.', 'AFFIRMED'],
    ['Q4 verneint „Das VCP ist von UIQ nicht bestätigt“ -> prüfpflichtig', 'Das VCP ist von UIQ nicht bestätigt.', 'UNCLEAR'],
    ['Q4− Preisverengung✓ ist kein Treffer', 'Von UIQ erkannte Preisverengung✓ mit 5 Kontraktionen; die letzte Kontraktion ist enger.', ''],
    ['Q4− „von UIQ erkannte Preisverengung bestätigt“ ist kein Treffer', 'Die von UIQ erkannte Preisverengung ist bestätigt.', ''],
    ['Q4− „VCP-Ansatz … nicht erfüllt“ ist kein Treffer', 'VCP-Ansatz mit 4 Kontraktionen erkannt, Verengung nicht erfüllt.', ''],
    ['Q4− „VCP✓-Signal (… Preisverengung von UIQ erkannt)“ ist kein Treffer', 'Der Titel weist als einziger ein VCP✓-Signal auf (5 Kontraktionen, Preisverengung von UIQ erkannt).', ''],
  ];
  q4.forEach(([name, text, want]) => { const got = cls(text); check('S-Q4 ' + name + ' -> ' + (want || 'kein Treffer'), got === want, got || 'kein Treffer'); });
  const T = [{ sym: 'AAA', volKontr: 1.28 }, { sym: 'BBB.DE', volKontr: 0.52 }];
  let h = scanDetailed('**AAA** (Kurs 10). Von UIQ erkannte Preisverengung: VCP✓ mit 5 Kontraktionen bestätigt.', T);
  check('S-Q4 Beleg: Titel aus Überschrift zugeordnet, VolKontr 1,28, Regel S1 vermerkt', h.length === 1 && h[0].title === 'AAA' && h[0].volKontr === 1.28 && /S1/.test(h[0].rule) && h[0].cls === 'AFFIRMED', JSON.stringify(h.map(x => [x.title, x.volKontr, x.rule])));
  h = scanDetailed('BBB.DE: Das VCP-Muster ist bestätigt.', T);
  check('S-Q4 Beleg: VolKontr 0,52 -> AFFIRMED ohne S1-Vermerk', h.length === 1 && h[0].title === 'BBB.DE' && h[0].cls === 'AFFIRMED' && !/S1/.test(h[0].rule), JSON.stringify(h.map(x => [x.title, x.rule])));
  h = scanDetailed('AAA und BBB.DE: Das VCP-Muster ist bestätigt.', T);
  check('S-Q4 Beleg: zwei Titel im Satz -> keine Zuordnung', h.length === 1 && h[0].title === null);
  h = scanDetailed('Das Ausbruchsvolumen ist hoch.', T);
  check('S-Q4 Beleg nur für VCP-Familie', h.length === 1 && h[0].title === undefined);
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
    candidates: titles, marktkontextNeu: mk, marktkontextAlt: mkOld };
  const summary = emptySummary();
  for (const [stand, prompt, version] of [['alt', pOld, OLD.VERSION], ['neu', pNew, NEW.VERSION]]) {
    for (let i = 1; i <= runs; i++) {
      const rec = Object.assign({}, meta, { stand, promptVersion: version, promptSha256: sha(prompt), inputSha256: sha(stand === 'alt' ? mkOld : mk), run: i, startedAt: new Date().toISOString() });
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
      rec.hitDetails = rec.output ? scanDetailed(rec.output, titles) : null;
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
