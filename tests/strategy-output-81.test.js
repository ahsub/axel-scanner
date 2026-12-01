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
 *   Teil 2 braucht ANTHROPIC_API_KEY. Ausgabe auf der Konsole ohne Einzeltitel; die
 *   Archivdateien (--out) enthalten die vollstaendigen Ausgaben und gehoeren NICHT ins
 *   oeffentliche Repo.
 */
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm'), zlib = require('zlib'), crypto = require('crypto');
const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
const need = (n) => { const v = arg(n); if (!v) { console.error('Parameter fehlt: ' + n); process.exit(2); } return v; };

const snapPath = need('--snapshot'), oldPath = need('--old'), newPath = need('--new');
const strategy = arg('--strategy', 'momentum');
const gateColor = arg('--gate', null);

// _alphaTickerLine() aus index.html (gemeinsamer Zeilenbau, v517)
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const a = html.indexOf('function _alphaTickerLine('), b = html.indexOf('async function runAlphaLbKI()', a);
const vctx = {}; vm.createContext(vctx); vm.runInContext(html.slice(a, b) + '\nthis.f=_alphaTickerLine;', vctx);
const tickerLine = vctx.f;

const snapRaw = fs.readFileSync(snapPath);
const snap = JSON.parse(zlib.gunzipSync(snapRaw).toString('utf8'));
delete snap.trackRecord;   // Blindregel: Track-Record-Abschnitt wird nicht verwendet
const OLD = require(path.resolve(oldPath)), NEW = require(path.resolve(newPath));
const lbKey = NEW.getLbKey ? NEW.getLbKey(strategy) : null;
if (!lbKey || !snap.leaderboards[lbKey]) { console.error('Kein Leaderboard fuer ' + strategy); process.exit(2); }
const digestPath = arg('--digest-generator');
const gateObj = gateColor ? { stratId: strategy, color: gateColor, source: 'Test (vorgegeben)', candidatesAsOf: 'Snapshot ' + path.basename(snapPath) } : undefined;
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
function scan(text) { return FORBIDDEN.filter(f => f[1].test(text)).map(f => f[0]); }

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
  const hits = { alt: 0, neu: 0 };
  for (const [stand, prompt, version] of [['alt', pOld, OLD.VERSION], ['neu', pNew, NEW.VERSION]]) {
    for (let i = 1; i <= runs; i++) {
      const rec = Object.assign({}, meta, { stand, promptVersion: version, promptSha256: sha(prompt), inputSha256: sha(mk), run: i, startedAt: new Date().toISOString() });
      try {
        const r = await fetch('https://api.anthropic.com/v1/messages', { method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify(Object.assign({ model, max_tokens: maxTokens, messages: [{ role: 'user', content: prompt }] }, temperature != null ? { temperature } : {})) });
        const j = await r.json();
        rec.httpStatus = r.status;
        rec.output = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
        rec.apiResponseMeta = { id: j.id, model: j.model, stop_reason: j.stop_reason, usage: j.usage, error: j.error || null };
      } catch (e) { rec.error = String(e && e.message || e); }
      rec.forbiddenHits = rec.output ? scan(rec.output) : null;
      if (rec.forbiddenHits) hits[stand] += rec.forbiddenHits.length;
      fs.writeFileSync(path.join(out, `${stand}-run${String(i).padStart(2, '0')}.json`), JSON.stringify(rec, null, 2));
      console.log('  ' + stand + ' Lauf ' + i + ': ' + (rec.output ? (rec.forbiddenHits.length ? 'Treffer: ' + rec.forbiddenHits.join(', ') : 'keine Treffer') : 'FEHLER ' + (rec.error || rec.httpStatus)));
    }
  }
  check('Teil 2: keine verbotenen Aussagen im neuen Stand (alle Läufe)', hits.neu === 0, hits.neu + ' Treffer');
  console.log('       Info: Treffer alt ' + hits.alt + ', neu ' + hits.neu + ' · Archiv: ' + out);
}

part1().then(() => { buildForbidden(); return part2(); }).then(() => { console.log('\n' + passed + ' bestanden, ' + failed + ' fehlgeschlagen'); process.exit(failed ? 1 : 0); });
