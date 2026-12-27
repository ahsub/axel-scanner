#!/usr/bin/env node
/*
 * Tests zu uiq-tracker #180 (C1, Warnhinweis an allen App-Ampeln) und #181 (C1b, keine Freigabetexte
 * an den App-Ampeln). Nur Anzeige. Sollverhalten: #180, #181, REVIEW-01 Befund R01-1.
 * Laedt die Funktionen direkt aus index.html und fuehrt sie in einer vm-Sandbox aus.
 * Kein Netz, kein Browser.
 *   W1 Fester Hinweis im HTML an drei Stellen (Startseite, Regime-Kasten, Liste im Scanner):
 *      vollstaendiger Wortlaut, gleich APP_GATE_WARNING_TEXT, ausserhalb der Elemente, die neu
 *      gezeichnet werden; nicht ausgeblendet, unabhaengig vom Server-Stand.
 *   W2 Regime-Fenster: Hinweis genau einmal, vor der ersten Strategie, ohne und mit Marktkontext.
 *   W3 Scanner-Karte: Kurzzeichen bei jeder Farbe; Text der Karte sonst unveraendert.
 *   W4 "Beste Options-Kombination": Hinweis im Fenster; Zusatz nur, wenn Gates im Prompt standen.
 *   W5 Options-Desk, fuenf Strategien: wie W4; bei Digest-Text und bei KI-Fehler kein Hinweis.
 *   W6 Unveraendert: Prompts enthalten den Hinweis nicht; _lastMseResult bleibt gleich.
 *   W7 Nur mit BASE_INDEX_PATH (index.html vor C1): ohne die C1-Zeilen und nach Ruecknahme der acht
 *      in C1B_CHANGES aufgefuehrten C1b-Stellen ist die Datei byteweise gleich, und beide Options-
 *      Prompts sind zeichengleich. Sonst "NICHT AUSGEFUEHRT"; die Schlusszeile nennt das.
 *   W8 (C1b) Strategie-Notizen und Regime-Satz erscheinen an keiner App-Ampel, auch nicht als Tooltip
 *      und nicht nach Neuzeichnen; Farben, Regime-Bezeichnung und Klickziel bleiben. Eingaben enthalten
 *      absichtlich "Voll freigegeben" (Notiz) und "voll freigegeben" (Regime-Satz).
 * Aufruf:     node tests/app-gate-warning-180.test.js     Exit 1 bei jedem Fehler.
 * Vollpruefung: git show <Basis>:index.html > /tmp/base.html
 *             BASE_INDEX_PATH=/tmp/base.html node tests/app-gate-warning-180.test.js
 * Gegenprobe: INDEX_PATH=/tmp/base.html node tests/app-gate-warning-180.test.js (muss scheitern)
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const src = fs.readFileSync(process.env.INDEX_PATH || path.join(__dirname, '..', 'index.html'), 'utf8');
const base = process.env.BASE_INDEX_PATH ? fs.readFileSync(process.env.BASE_INDEX_PATH, 'utf8') : null;
const TEXT = 'App-Berechnung mit bekannten Fehlern, nicht als Freigabe verwenden. Maßgeblich ist die '
  + 'Server-Ampel im Briefing, sofern dort ein geprüfter, aktueller Stand vorliegt.';
const ZUSATZ = 'Die Strategie-Ampel der App ist in diesen KI-Text eingegangen.';

let fails = 0, passed = 0;
const skipped = [];
function ok(cond, msg) { if (cond) passed++; else fails++; console.log((cond ? 'OK    ' : 'FAIL  ') + msg); }
function count(s, t) { return s.split(t).length - 1; }
// Funktion bis zur schliessenden Klammer in Spalte 0 (alle geladenen Funktionen stehen auf oberster Ebene)
function grab(s, head) {
  const a = s.indexOf(head);
  if (a < 0) return '';
  return s.slice(a, s.indexOf('\n}', a) + 2);
}
function helpers(s) {
  const a = s.indexOf('// C1-180 BEGIN'), b = s.indexOf('// C1-180 END');
  return a < 0 ? '' : s.slice(a, b);
}

// ── kleine DOM-Attrappe: merkt sich eingefuegtes HTML in Reihenfolge ─────────────────────────
function el() {
  const e = {
    style: {}, _html: '', children: [], dataset: {}, className: '', title: '',
    set innerHTML(v) { this._html = String(v); }, get innerHTML() { return this._html; },
    set textContent(v) { this._text = String(v); }, get textContent() { return this._text || ''; },
    insertAdjacentHTML(where, h) {
      if (where === 'afterbegin') this._html = h + this._html;
      else if (where === 'afterend') this._after = (this._after || '') + h;
      else this._html += h;
    },
    addEventListener() {}, remove() {}, appendChild(c) { this.children.push(c); }, querySelector() { return null; }
  };
  return e;
}

// ── W1 ───────────────────────────────────────────────────────────────────────
{
  const sb = {}; vm.createContext(sb);
  vm.runInContext(helpers(src) + '\nthis.T = typeof APP_GATE_WARNING_TEXT === "string" ? APP_GATE_WARNING_TEXT : null;', sb);
  ok(sb.T === TEXT, 'W1 Wortlaut der Konstante entspricht der Entscheidung (#102, #180)');
  const scriptsOut = src.replace(/<!--[\s\S]*?-->/g, '').replace(/<script[\s\S]*?<\/script>/gi, '');
  for (const [k, target] of [['home', 'home-strategy-gates'], ['scanner-box', 'mse-gates'], ['scanner-list', 'scan-container']]) {
    const m = scriptsOut.match(new RegExp('<div data-app-gate-warning="' + k + '"([^>]*)>([^<]*)</div>', 'g')) || [];
    ok(m.length === 1 && m[0].includes(TEXT) && m[0].includes('⚠'), 'W1 ' + k + ': genau einmal, voller Wortlaut');
    ok(m.length === 1 && !/display:\s*none|visibility|opacity/.test(m[0]), 'W1 ' + k + ': nicht ausgeblendet');
    const w = scriptsOut.indexOf(m[0] || '\u0000'), t = scriptsOut.indexOf('id="' + target + '"');
    ok(w > 0 && t > 0 && Math.abs(w - t) < 900, 'W1 ' + k + ': unmittelbar bei #' + target);
    if (k === 'scanner-list') ok(w > 0 && w < t, 'W1 scanner-list: steht ueber der Liste');
    else ok(w > t && /<\/div>\s*$/.test(scriptsOut.slice(t, w)), 'W1 ' + k + ': hinter dem Element, das neu gezeichnet wird');
  }
  const js = (src.match(/<script[\s\S]*?<\/script>/gi) || []).join('\n').replace(helpers(src), '');
  ok(!/querySelector(All)?\([^)]*app-gate-warning/.test(js), 'W1 kein Code blendet den Hinweis aus oder aendert ihn');
}

const STRATS = { ko: ['green', true], momentum: ['amber', true], breakout: ['red', false], csp_wheel: ['green', true], meanrev: ['red', false], cc: ['amber', true] };
function mse(withCtx) {
  const st = {};
  for (const k in STRATS) st[k] = { color: STRATS[k][0], active: STRATS[k][1], note: 'PRIORITÄT 1 — Voll freigegeben, Notiz ' + k };
  const r = { regime: 'BULL_QUIET', label: '🟢 BULL QUIET', color: 'x', action: 'Trendfolge + CSP voll freigegeben', strategies: st };
  if (withCtx) r._context = { downgrades: [{ strategy: 'momentum', from: 'green', to: 'amber', reason: 'Test' }] };
  return r;
}
function sandbox(s, state, extra) {
  const nodes = {}, body = el();
  const sb = Object.assign({
    console: { log() {}, warn() {} }, showKoToast() {}, setTimeout() {},
    document: { getElementById: id => nodes[id] || null, createElement: () => el(), body: body },
    KoMarketState: {
      _lastRegime: 'BULL_QUIET', _lastMetrics: {}, STRATEGY_ORDER: Object.keys(STRATS), STRATEGY_LABELS: {},
      getStrategyGates: () => Object.assign({ description: 'd' }, mse(false))
    }
  }, extra || {});
  sb.window = sb; sb._lastMseResult = state; sb._nodes = nodes; sb._body = body;
  vm.createContext(sb);
  vm.runInContext(helpers(s), sb);
  return sb;
}

// ── W2 ───────────────────────────────────────────────────────────────────────
for (const [name, st] of [['mit Marktkontext', mse(true)], ['ohne Marktkontext', mse(false)], ['ohne App-Ampel (Basis-Gates)', null]]) {
  const sb = sandbox(src, st, { _alphaData: null });
  const before = JSON.stringify(st);
  vm.runInContext(grab(src, 'function showMSEDetail()') + '\nshowMSEDetail();', sb);
  const h = sb._body.children.length ? sb._body.children[0].innerHTML : '';
  ok(count(h, TEXT) === 1, 'W2 Regime-Fenster ' + name + ': Hinweis genau einmal');
  ok(h.indexOf('STRATEGY ROUTER') < h.indexOf(TEXT) && h.indexOf(TEXT) < h.indexOf('🟢 ko') && h.indexOf('🟢 ko') > 0, 'W2 ' + name + ': vor der ersten Strategie');
  ok(JSON.stringify(sb._lastMseResult) === before, 'W6 Regime-Fenster ' + name + ': _lastMseResult unveraendert');
}

// ── W3 ───────────────────────────────────────────────────────────────────────
function card(s, score, st) {
  const c = el(), sb = sandbox(s, st, { renderCard() {}, currentMarket: 'de', getFinnhubKey: () => null });
  sb._nodes['card-X'] = c;
  const a = s.indexOf('const _origRenderCard = renderCard;'), b = s.indexOf('// Async fetch earnings after card renders', a);
  vm.runInContext(s.slice(a, b).replace('const _orig', 'var _orig') + '\n};\nrenderCard({sym:"X"},{score:' + score + '});', sb);
  return c.children[0] || null;
}
for (const [score, name, sign] of [[70, 'Momentum gelb', '✓'], [55, 'CSP gruen', '✓'], [20, 'Mean Reversion rot', '✗']]) {
  const b = card(src, score, mse(true));
  ok(b && count(b.innerHTML, 'data-app-gate-warning="card"') === 1 && b.innerHTML.startsWith('<span') && b.innerHTML.includes('⚠'), 'W3 Karte ' + name + ': Kurzzeichen vorn');
  ok(b && b.innerHTML.replace(/<span data-app-gate-warning[\s\S]*?<\/span>/, '') === sign + ' BULL QUIET', 'W3 Karte ' + name + ': uebriger Text unveraendert');
}
ok(!!card(src, 70, null) && card(src, 70, null).innerHTML.includes('⚠'), 'W3 Karte aus Basis-Gates (noch kein Briefing): Kurzzeichen');

// ── W8 (C1b, #181) ───────────────────────────────────────────────────────────
const FREIGABE = /freigegeben|PRIORIT|Notiz|Trendfolge/i;
{
  const a = src.indexOf('  window.renderGateWidget = function(el, result, opts) {');
  const b = src.indexOf("  window.addEventListener('ko:regimeChanged'", a);
  const sb = sandbox(src, mse(true), { KoPrompts: { getLbKey: k => k === 'momentum' ? 'long_minervini' : null } });
  for (const id of ['mse-gates', 'home-strategy-gates', 'mse-badge', 'rc-action']) sb._nodes[id] = el();
  vm.runInContext(src.slice(src.indexOf('    window._gateColorMap = {'), src.indexOf('    };', src.indexOf('    window._gateColorMap = {')) + 6) + '\n' + src.slice(a, b), sb);
  const before = JSON.stringify(sb._lastMseResult);
  for (const lauf of ['erstes Zeichnen', 'Neuzeichnen']) {
    vm.runInContext('renderAllGateWidgets()', sb);
    for (const id of ['mse-gates', 'home-strategy-gates']) {
      const h = sb._nodes[id].innerHTML;
      ok(!FREIGABE.test(h), 'W8 #' + id + ', ' + lauf + ': keine Notiz, auch nicht als Tooltip');
      ok(count(h, '<div ') === Object.keys(STRATS).length && h.includes('🟢') && h.includes('🟡') && h.includes('🔴'), 'W8 #' + id + ', ' + lauf + ': alle Strategien mit Farbe');
      ok(h.includes('title="Klicken für passendes Leaderboard"'), 'W8 #' + id + ', ' + lauf + ': Klickhinweis bleibt');
    }
    ok(sb._nodes['rc-action'].textContent === '', 'W8 Regime-Kasten, ' + lauf + ': kein Regime-Satz');
    ok(sb._nodes['mse-badge'].textContent === '🟢 BULL QUIET', 'W8 Regime-Kasten, ' + lauf + ': Regime-Bezeichnung bleibt');
  }
  ok(JSON.stringify(sb._lastMseResult) === before && before.includes('Voll freigegeben'), 'W6 Ampel zeichnen: _lastMseResult samt Notizen unveraendert');
  ok(/<div id="rc-action" style="display:none"><\/div>/.test(src), 'W8 #rc-action ist leer und ausgeblendet');
}
for (const st of [mse(true), null]) {
  const sb = sandbox(src, st, { _alphaData: null });
  vm.runInContext(grab(src, 'function showMSEDetail()') + '\nshowMSEDetail();', sb);
  const h = sb._body.children[0].innerHTML;
  ok(!FREIGABE.test(h) && !h.includes('undefined'), 'W8 Regime-Fenster ' + (st ? 'mit' : 'ohne') + ' App-Ampel: weder Notiz noch Regime-Satz');
  ok(Object.keys(STRATS).every(k => h.includes(' ' + k + '</div>')) && h.includes('BULL QUIET'), 'W8 Regime-Fenster: Strategien und Regime-Bezeichnung bleiben');
}
for (const st of [mse(true), null]) {
  const b = card(src, 70, st);
  ok(b && b.title === 'Regime: BULL_QUIET', 'W8 Karte ' + (st ? 'mit' : 'ohne') + ' App-Ampel: Tooltip ohne Notiz');
}
for (const [name, cached, last, soll] of [['aus Briefing', { regime: 'BULL_QUIET' }, 'BULL_QUIET', '🟢 BULL QUIET'], ['aus letztem Regime', null, 'BULL_QUIET', '🟢 BULL QUIET'], ['ohne Regime', null, null, 'Markteinschätzung via Morning Briefing verfügbar']]) {
  const sb = sandbox(src, null, { _morningCacheKey: () => 'k', localStorage: { getItem: () => JSON.stringify(cached) } });
  const hint = sb._nodes['scanner-hint-text'] = el(); hint.parentElement = el(); sb.KoMarketState._lastRegime = last;
  vm.runInContext(grab(src, 'function updateScannerHint()') + '\nupdateScannerHint();', sb);
  ok(hint.textContent === soll, 'W8 Hinweiszeile ' + name + ': nur Regime-Bezeichnung');
}

// C1b-Stellen (neu -> alt) fuer W7: vollstaendige Liste aller geaenderten Zeilen
const C1B_CHANGES = [
  ['<div id="rc-action" style="display:none"></div>', '<div id="rc-action" style="font-size:11px;color:var(--text3)">Lädt…</div>'],
  ["var title  = clickHint.replace(/^ — /, '');   // C1b (#181): ohne Strategie-Notiz", "var title  = (s.note || '') + clickHint;"],
  ["      // C1b (#181): Regime-Satz (result.action) wird an der App-Ampel nicht mehr angezeigt.\n",
    "      var actionEl = document.getElementById('rc-action');\n      if (actionEl && result.action) { actionEl.textContent = result.action; if (result.color) actionEl.style.color = result.color; }\n"],
  ["badge.title     = 'Regime: ' + (KoMarketState._lastRegime || '—');   // C1b (#181): ohne Strategie-Notiz", "badge.title     = stratInfo.note + ' · Regime: ' + (KoMarketState._lastRegime || '—');"],
  ["      // C1b (#181): Strategie-Notiz wird nicht angezeigt\n", "      + '<div style=\"font-size:11px;color:var(--text3);margin-top:2px\">' + s.note + '</div>'\n"],
  ["    // C1b (#181): Regime-Satz (gates.action) wird nicht angezeigt\n",
    "    // Action\n    + '<div style=\"padding:.75rem 1.25rem;background:var(--bg3);border-bottom:1px solid var(--border2)\">'\n"
    + "    + '<div style=\"font-size:11px;font-weight:600;color:' + gates.color + '\">' + gates.action + '</div>'\n    + '</div>'\n"],
  ["hintEl.textContent = gates.label;   // C1b (#181): ohne Regime-Satz", "hintEl.textContent = gates.label + ' · ' + gates.action;"],
  ["hintEl.textContent = g.label;   // C1b (#181): ohne Regime-Satz", "hintEl.textContent = g.label + ' · ' + g.action;"]
];

// ── W4/W5 ────────────────────────────────────────────────────────────────────
async function options(s, fn, st, o) {
  o = o || {};
  const prompts = [];
  const sb = sandbox(s, st, {
    getAiToken: () => 't', _optionsDeskFilter: 0, _optionsMaxPrice: null, _getVixRobust: () => 14.8, getKiSystemPrompt: x => 'SYS ' + x,
    _optionsWatchlist: { tickers: [{ sym: 'X', optsScore: 9, price: 100, hvp: 40, rsi: 50, atr: 2, ema200: 90, dist200: 5, grade: 'A' }] },
    KI_STRAT_CONFIG: {}, KoPrompts: { get: (k, ctx) => 'P ' + k + ' ' + JSON.stringify(ctx) },
    getTargetDteForStrategy: () => 30, getOptionsCfg: () => ({}), calc3rdFridayExpiration: () => ({ dateStr: '15.01.2027', actualDte: 19 }),
    DIGEST_CACHE_STRATEGIES: o.digest ? ['csp_wheel', 'atmna', 'weekly_income', 'cc', 'collar'] : [],
    fetchDigestAiOutput: async () => 'DIGEST', showKiError: (e) => { if (e) e.innerHTML = 'FEHLER'; },
    koAiCall: async (a, p) => { prompts.push(p); if (o.fail) throw new Error('x'); return 'KI-ANTWORT'; }
  });
  // Date festhalten, damit Prompts vergleichbar sind
  vm.runInContext('Date = class extends Date { constructor(){ super(1798372800000); } };', sb);
  const content = sb._nodes['ki-content'] = el();
  const header = el();
  sb.document.createElement = () => { const m = el(); m.firstElementChild = { firstElementChild: header }; return m; };
  vm.runInContext(grab(s, 'function _getMcmContextForPrompt()') + '\n' + grab(s, 'async function runBestOptionsOpportunityKI()') + '\n'
    + grab(s, 'async function runOptionsKiBriefing(strat)') + '\nthis.run = ' + fn + ';', sb);
  const before = JSON.stringify(st);
  await sb.run();
  return { prompts, content: content.innerHTML, after: header._after || '', same: JSON.stringify(sb._lastMseResult) === before };
}

(async () => {
  const best = '() => runBestOptionsOpportunityKI()';
  for (const [name, st, z] of [['mit App-Ampel', mse(true), 1], ['ohne App-Ampel', null, 0]]) {
    const r = await options(src, best, st);
    ok(r.prompts.length === 1 && count(r.after, TEXT) === 1, 'W4 Beste Options-Kombination ' + name + ': Hinweis genau einmal, ueber dem KI-Text');
    ok(count(r.after, ZUSATZ) === z, 'W4 ' + name + ': Zusatz ' + (z ? 'vorhanden' : 'fehlt richtig'));
    ok(r.prompts.length === 1 && !r.prompts[0].includes('bekannten Fehlern') && r.same, 'W6 ' + name + ': Prompt ohne Hinweis, _lastMseResult unveraendert');
  }
  for (const k of ['csp_wheel', 'atmna', 'weekly_income', 'cc', 'collar']) {
    const f = '() => runOptionsKiBriefing("' + k + '")';
    const r = await options(src, f, mse(true));
    ok(count(r.content, TEXT) === 1 && count(r.content, ZUSATZ) === 1 && r.content.indexOf(TEXT) < r.content.indexOf('KI-ANTWORT'), 'W5 ' + k + ': Hinweis mit Zusatz ueber dem KI-Text');
    ok(r.prompts.length === 1 && !r.prompts[0].includes('bekannten Fehlern') && r.same, 'W6 ' + k + ': Prompt ohne Hinweis, _lastMseResult unveraendert');
    const d = await options(src, f, mse(true), { digest: true });
    ok(d.prompts.length === 0 && d.content.includes('DIGEST') && !d.content.includes('data-app-gate-warning'), 'W5 ' + k + ': Digest-Text ohne Hinweis (nicht aus diesem Prompt)');
  }
  const n = await options(src, '() => runOptionsKiBriefing("cc")', null);
  ok(count(n.content, TEXT) === 1 && count(n.content, ZUSATZ) === 0, 'W5 ohne App-Ampel: Hinweis ohne Zusatz');
  const e = await options(src, '() => runOptionsKiBriefing("cc")', mse(true), { fail: true });
  ok(e.content === 'FEHLER', 'W5 KI-Fehler: Fehlermeldung unveraendert');

  // ── W7 ─────────────────────────────────────────────────────────────────────
  if (!base) { skipped.push('W7'); console.log('---   W7 NICHT AUSGEFUEHRT (BASE_INDEX_PATH fehlt)'); }
  else {
    const h = helpers(src);
    let undone = src;
    for (const [neu, alt] of C1B_CHANGES) {
      ok(count(undone, neu) === 1, 'W7 C1b-Stelle genau einmal: ' + neu.trim().slice(0, 60));
      undone = undone.replace(neu, () => alt);
    }
    const stripped = undone.replace(h + '// C1-180 END\n', '').split('\n')
      .filter(l => !/data-app-gate-warning|_appGateWarning/.test(l)).join('\n');
    ok(h.length > 0 && stripped === base, 'W7 ohne die C1-Zeilen und mit den acht alten C1b-Stellen byteweise gleich der Basis');
    for (const st of [mse(true), mse(false), null]) for (const f of [best].concat(['csp_wheel', 'atmna', 'weekly_income', 'cc', 'collar'].map(k => '() => runOptionsKiBriefing("' + k + '")'))) {
      const a = await options(src, f, st), b = await options(base, f, st);
      ok(a.prompts.length === 1 && a.prompts[0] === b.prompts[0], 'W7 Prompt zeichengleich: ' + f.slice(6) + (st ? (st._context ? ' mit' : ' ohne') + ' Marktkontext' : ' ohne App-Ampel'));
    }
  }
  console.log('\n' + passed + ' bestanden, ' + fails + ' fehlgeschlagen, nicht ausgefuehrt: ' + (skipped.length ? skipped.join(', ') : 'keine'));
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log('FAIL  Abbruch: ' + e.stack); process.exit(1); });
