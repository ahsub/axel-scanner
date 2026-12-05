#!/usr/bin/env node
/*
 * Tests zur Aufgabe uiq-public-auth (v519): Abrufe beim ko-sync-Worker.
 *
 * Laedt die betroffenen Funktionen direkt aus index.html (Klammer-Abgleich nach
 * Funktionsname) und fuehrt sie in einer vm-Sandbox mit nachgebildetem fetch,
 * localStorage und DOM aus. Kein Netz.
 *
 *   B1 _loadHomeSektorKondensat(): Bearer gesetzt; genau ein Abruf; Kachel gefuellt.
 *   B2 loadSektorRS(): Bearer gesetzt; bei gueltigen KV-Daten kein Live-Abruf.
 *   B3 fetchDegradedStatus() / checkDataFreshness(): Bearer gesetzt; Degraded-Banner
 *      bei degraded=true; 404 bzw. Fehler -> Datums-Heuristik (unveraendertes Verhalten).
 *   B4 _loadHomeMakroStrip(): frischer Cache -> kein Live-Abruf; abgelaufener Cache ->
 *      sofortige Anzeige, Live-Abruf, Cache aktualisiert; TTL-Grenze; fehlender/ungueltiger
 *      Cache; localStorage-Fehler beim Lesen und Schreiben; kein KoSync-Aufruf.
 *   Statisch: jeder fetch auf '/public/' in index.html setzt _publicKvAuthHeaders(),
 *      ausgenommen der dokumentierte tote Pfad loadMarketSnapshot() (kein Aufrufer).
 *
 * Aufruf: node tests/public-auth-519.test.js      Exit 1 bei jedem Fehler.
 * Gegenprobe: INDEX_PATH=<index.html v518> node tests/public-auth-519.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const indexPath = process.env.INDEX_PATH || path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(indexPath, 'utf8');

// Funktion (inkl. "async") anhand ihres Namens per Klammer-Abgleich ausschneiden.
// Beruecksichtigt Strings, Template-Literale und Kommentare grob genug fuer diese Funktionen.
function fnSource(name) {
  const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(');
  const m = re.exec(html);
  if (!m) throw new Error('Funktion nicht gefunden: ' + name);
  let i = html.indexOf('{', m.index), depth = 0, q = null;
  for (; i < html.length; i++) {
    const c = html[i], n = html[i + 1];
    if (q) {
      if (c === '\\') { i++; continue; }
      if (c === q) q = null;
      continue;
    }
    if (c === '/' && n === '/') { i = html.indexOf('\n', i); continue; }
    if (c === '/' && n === '*') { i = html.indexOf('*/', i) + 1; continue; }
    if (c === '"' || c === "'" || c === '`') { q = c; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return html.slice(m.index, i + 1); }
  }
  throw new Error('Funktionsende nicht gefunden: ' + name);
}
function varLine(name) {
  const m = new RegExp('^var\\s+' + name + '\\s*=.*$', 'm').exec(html);
  return m ? m[0] : null;
}

let failed = 0, passed = 0;
function check(name, cond, info) {
  if (cond) { passed++; console.log('  ok   ' + name); }
  else { failed++; console.log('  FAIL ' + name + (info ? ' — ' + info : '')); }
}

// ── Sandbox ────────────────────────────────────────────────────────────────
function makeSandbox(opts) {
  opts = opts || {};
  const calls = [];
  const els = {};
  const el = (id) => (els[id] = els[id] || { id, innerHTML: '', textContent: '—', style: {}, disabled: false });
  const lsStore = Object.assign({}, opts.ls || {});
  const localStorage = {
    getItem: (k) => { if (opts.lsGetThrows) throw new Error('SecurityError'); return k in lsStore ? lsStore[k] : null; },
    setItem: (k, v) => { if (opts.lsSetThrows) throw new Error('QuotaExceededError'); lsStore[k] = String(v); },
    removeItem: (k) => { delete lsStore[k]; },
  };
  const fetch = async (url, init) => {
    calls.push({ url: String(url), headers: (init && init.headers) || {} });
    const h = opts.route ? opts.route(String(url)) : null;
    if (!h) return { ok: false, status: 404, json: async () => ({}) };
    return { ok: h.status === 200, status: h.status, json: async () => h.body };
  };
  const ctx = {
    console: { log() {}, warn() {}, error() {} },
    fetch, localStorage, Date, JSON, Math, Object, Array, Promise, setTimeout,
    document: { getElementById: (id) => el(id) },
    KoConfig: { api: { koSync: 'https://ko-sync.test', aiToken: opts.token === undefined ? 'tok-static' : opts.token } },
    SEKTOREN: [{ sym: 'XLK', name: 'Tech' }, { sym: 'XLF', name: 'Finanzen' }],
    _koSyncCalls: [],
  };
  ctx.KoSync = {
    pull: async (k) => { ctx._koSyncCalls.push(['pull', k]); return null; },
    push: async (k) => { ctx._koSyncCalls.push(['push', k]); return false; },
  };
  vm.createContext(ctx);
  return { ctx, calls, els, lsStore };
}
function load(sb, names, extra) {
  const src = names.map(fnSource).join('\n') + '\n' + (extra || '');
  vm.runInContext(src, sb.ctx);
}
const authOf = (c) => c && c.headers && c.headers.Authorization;
const SECTOR_RS = {};
['XLK', 'XLF', 'XLE', 'XLV', 'XLI', 'XLY'].forEach((s, i) => { SECTOR_RS[s] = { sym: s, rs5: 3 - i, ret5: 1, price: 100 }; });
const masterRoute = (url) => url.endsWith('/public/master_market_data')
  ? { status: 200, body: { data: { sectorRS: SECTOR_RS, meta: { generated: new Date().toISOString(), last_trading_day: '2026-12-04' } } } }
  : null;

(async () => {
  // ── B1 ──────────────────────────────────────────────────────────────────
  console.log('B1 _loadHomeSektorKondensat');
  {
    const sb = makeSandbox({ route: masterRoute });
    load(sb, ['getAiToken', '_publicKvAuthHeaders', '_loadHomeSektorKondensat'], 'var _sektorData = [];');
    sb.els['home-sektor-top'] = { innerHTML: '' }; sb.els['home-sektor-flop'] = { innerHTML: '' };
    await sb.ctx._loadHomeSektorKondensat();
    check('genau ein Abruf', sb.calls.length === 1, String(sb.calls.length));
    check('Bearer gesetzt', authOf(sb.calls[0]) === 'Bearer tok-static', JSON.stringify(sb.calls[0] && sb.calls[0].headers));
    check('Top-3 gefuellt', /Tech|XLK/.test(sb.els['home-sektor-top'].innerHTML));
  }
  {
    const sb = makeSandbox({ route: () => ({ status: 401, body: {} }) });
    load(sb, ['getAiToken', '_publicKvAuthHeaders', '_loadHomeSektorKondensat'], 'var _sektorData = [];');
    sb.els['home-sektor-top'] = { innerHTML: '' }; sb.els['home-sektor-flop'] = { innerHTML: '' };
    await sb.ctx._loadHomeSektorKondensat();
    check('401: genau ein Abruf, kein Live-Nachladen', sb.calls.length === 1);
    check('401: Platzhalter angezeigt', /Makro-Tab/.test(sb.els['home-sektor-top'].innerHTML));
  }

  // ── B2 ──────────────────────────────────────────────────────────────────
  console.log('B2 loadSektorRS');
  {
    const sb = makeSandbox({ route: masterRoute });
    load(sb, ['getAiToken', '_publicKvAuthHeaders', 'loadSektorRS'],
      'var _sektorLoading = false, _sektorData = [], _live = 0, _rendered = null;' +
      'function fetchSektorPerf(){ _live++; return Promise.resolve(null); }' +
      'function renderSektorRS(r){ _rendered = r; }');
    await sb.ctx.loadSektorRS();
    check('erster Abruf mit Bearer', authOf(sb.calls[0]) === 'Bearer tok-static');
    check('gueltige KV-Daten: kein Live-Abruf', vm.runInContext('_live', sb.ctx) === 0, String(vm.runInContext('_live', sb.ctx)));
    check('aus KV gerendert', (vm.runInContext('_rendered', sb.ctx) || []).length === 6);
    check('genau ein fetch', sb.calls.length === 1);
  }

  // ── B3 ──────────────────────────────────────────────────────────────────
  console.log('B3 fetchDegradedStatus / checkDataFreshness');
  const DEG = { degraded: true, reason: 'yfinance_low_valid_pct', validPct: 0.41, validCount: 410, totalCount: 1000, detectedAt: '2026-12-05T03:41:00Z' };
  async function runFreshness(route) {
    const sb = makeSandbox({ route });
    load(sb, ['getAiToken', '_publicKvAuthHeaders', 'fetchDegradedStatus', 'checkDataFreshness'],
      'var _heur = 0; function _checkDataFreshnessDateHeuristic(){ _heur++; }');
    sb.els['data-staleness-banner'] = { style: { display: 'none' }, innerHTML: '' };
    sb.ctx.checkDataFreshness({ last_trading_day: '2026-12-04' });
    await new Promise((r) => setTimeout(r, 20));
    return { sb, heur: vm.runInContext('_heur', sb.ctx), banner: sb.els['data-staleness-banner'] };
  }
  {
    const { sb, heur, banner } = await runFreshness((u) => u.endsWith('/public/degraded_status') ? { status: 200, body: DEG } : null);
    check('Abruf /public/degraded_status mit Bearer', sb.calls[0] && sb.calls[0].url.endsWith('/public/degraded_status') && authOf(sb.calls[0]) === 'Bearer tok-static');
    check('degraded=true: Banner sichtbar mit 41%', banner.style.display === 'block' && /41%/.test(banner.innerHTML));
    check('degraded=true: keine Datums-Heuristik', heur === 0);
  }
  {
    const { heur, banner } = await runFreshness((u) => u.endsWith('/public/degraded_status') ? { status: 200, body: { degraded: false } } : null);
    check('degraded=false: Datums-Heuristik', heur === 1 && banner.style.display !== 'block');
  }
  {
    const { heur } = await runFreshness(() => null); // 404
    check('404: Datums-Heuristik (Fallback unveraendert)', heur === 1);
  }
  {
    const { heur } = await runFreshness(() => ({ status: 401, body: {} }));
    check('401: Datums-Heuristik (Fallback unveraendert)', heur === 1);
  }

  // ── B4 ──────────────────────────────────────────────────────────────────
  console.log('B4 _loadHomeMakroStrip');
  const STRIP_FNS = ['_applyHomeStripValues', '_readHomeStripCache', '_writeHomeStripCache', '_loadHomeMakroStrip'];
  const ttlLine = varLine('HOME_STRIP_TTL_MS'), keyLine = varLine('HOME_STRIP_LS_KEY');
  check('Konstanten vorhanden (TTL, localStorage-Key)', !!ttlLine && !!keyLine);
  const TTL = 3 * 60 * 60 * 1000;
  const LIVE = { sp: '6001.0', nq: '21001.0', dax: '20001.0', oil: '70.10', gold: '2600.10' };
  async function runStrip(opts) {
    const sb = makeSandbox(opts);
    load(sb, STRIP_FNS, (ttlLine || '') + '\n' + (keyLine || '') +
      '\nvar _liveCalls = 0, _liveResult = ' + JSON.stringify(opts.live === undefined ? LIVE : opts.live) + ';' +
      'function _fetchHomeStripLive(){ _liveCalls++; return Promise.resolve(_liveResult); }');
    const shown = [];
    ['hm-sp', 'hm-nq', 'hm-dax', 'hm-oil', 'hm-gold'].forEach((id) => {
      const o = { _t: '—' };
      Object.defineProperty(o, 'textContent', { get() { return this._t; }, set(v) { this._t = v; shown.push([id, v]); } });
      sb.els[id] = o;
    });
    await sb.ctx._loadHomeMakroStrip();
    return { sb, shown, live: vm.runInContext('_liveCalls', sb.ctx), cache: sb.lsStore['uiq_home_strip_cache'] };
  }
  const OLD = { sp: '5000.0', nq: '20000.0', dax: '19000.0', oil: '60.00', gold: '2500.00' };
  try {
  const cacheAt = (ageMs, data) => ({ uiq_home_strip_cache: JSON.stringify({ ts: Date.now() - ageMs, data: data || OLD }) });
  {
    const r = await runStrip({ ls: cacheAt(60 * 1000) });
    check('frischer Cache: kein Live-Abruf', r.live === 0);
    check('frischer Cache: Werte angezeigt', r.shown.some(([id, v]) => id === 'hm-sp' && v === '5000.0'));
    check('kein KoSync-Aufruf', r.sb.ctx._koSyncCalls.length === 0);
  }
  {
    const r = await runStrip({ ls: cacheAt(TTL - 5000) });
    check('knapp unter TTL: kein Live-Abruf', r.live === 0);
  }
  {
    const r = await runStrip({ ls: cacheAt(TTL + 1000) });
    const spVals = r.shown.filter(([id]) => id === 'hm-sp').map(([, v]) => v);
    check('abgelaufen: erst alter Wert, dann Live-Wert', spVals[0] === '5000.0' && spVals[spVals.length - 1] === '6001.0', spVals.join(','));
    check('abgelaufen: genau ein Live-Abruf', r.live === 1);
    const c = JSON.parse(r.cache || '{}');
    check('abgelaufen: Cache mit Live-Werten und neuem Zeitstempel', c.data && c.data.sp === '6001.0' && Date.now() - c.ts < 5000);
  }
  {
    const r = await runStrip({ ls: cacheAt(TTL) });
    check('genau an TTL-Grenze: gilt als abgelaufen', r.live === 1);
  }
  {
    const r = await runStrip({ ls: {} });
    check('kein Cache: Live-Abruf und Cache geschrieben', r.live === 1 && !!r.cache);
  }
  {
    const r = await runStrip({ ls: { uiq_home_strip_cache: '{kaputt' } });
    check('ungueltiger Cache (kein JSON): Live-Abruf', r.live === 1 && JSON.parse(r.cache).data.sp === '6001.0');
  }
  {
    const r = await runStrip({ ls: { uiq_home_strip_cache: JSON.stringify({ ts: 'x', data: OLD }) } });
    check('ungueltiger Cache (ts kein Zahlwert): Live-Abruf', r.live === 1);
  }
  {
    const r = await runStrip({ ls: cacheAt(-10 * 60 * 1000) });
    check('Zeitstempel in der Zukunft: Live-Abruf', r.live === 1);
  }
  {
    const r = await runStrip({ ls: {}, lsGetThrows: true });
    check('localStorage-Lesefehler: Live-Abruf, kein Absturz', r.live === 1);
  }
  {
    let threw = false, r;
    try { r = await runStrip({ ls: {}, lsSetThrows: true }); } catch (e) { threw = true; }
    check('localStorage-Schreibfehler: kein Absturz, Live-Werte angezeigt', !threw && r.shown.some(([id, v]) => id === 'hm-sp' && v === '6001.0'));
  }
  {
    const r = await runStrip({ ls: {}, live: null });
    check('Live-Abruf ohne Ergebnis: kein Cache geschrieben', r.live === 1 && !r.cache);
  }

  } catch (e) { check('B4 ausfuehrbar', false, e.message); }

  // ── Statisch ────────────────────────────────────────────────────────────
  console.log('Statisch: /public/-Abrufe');
  // Nur Code: ab dem ersten echten <script>-Tag (nach dem Changelog-Kommentar im Kopf),
  // reine Kommentarzeilen geleert (Positionen bleiben erhalten). Changelog und Kommentare
  // erwaehnen dieselben Namen und Pfade.
  const scriptStart = html.search(/^\s*<script[\s>]/m);
  const code = html.slice(0, scriptStart).replace(/[^\n]/g, ' ') +
    html.slice(scriptStart).split('\n').map((l) => /^\s*(\/\/|\*|\/\*)/.test(l) ? '' : l).join('\n');
  const deadStart = code.indexOf('async function loadMarketSnapshot(');
  const deadEnd = deadStart >= 0 ? deadStart + fnSource('loadMarketSnapshot').length : -1; // gleiche Position in code und html
  const re = /fetch\(\s*([^;]*?\/public\/[^;]*?)\)\s*[;:]/g;
  const missing = [];
  let m, total = 0;
  while ((m = re.exec(code))) {
    if (m.index >= deadStart && m.index < deadEnd) continue;
    total++;
    const stmt = code.slice(m.index, code.indexOf(';', m.index + m[0].length - 1) + 1);
    if (!/_publicKvAuthHeaders\(\)|headers:\s*hdr/.test(stmt)) {
      missing.push('Zeile ' + code.slice(0, m.index).split('\n').length);
    }
  }
  // Abrufe, deren URL in einer Variablen steht (kvUrl/url), zusaetzlich pruefen
  const re2 = /fetch\((kvUrl|url),\s*\{[^}]*\}/g;
  while ((m = re2.exec(code))) {
    const before = code.slice(Math.max(0, m.index - 400), m.index);
    if (!/\/public\//.test(before)) continue;
    total++;
    if (!/_publicKvAuthHeaders\(\)/.test(m[0])) missing.push('Zeile ' + code.slice(0, m.index).split('\n').length);
  }
  check('alle aktiven /public/-Abrufe mit Bearer (' + total + ' geprueft)', missing.length === 0, missing.join(', '));
  check('loadMarketSnapshot weiterhin ohne Aufrufer (Ausnahme berechtigt)',
    (code.match(/loadMarketSnapshot\(/g) || []).length === 2 && (code.match(/getMarketSnapshotTicker\(/g) || []).length === 1);
  check('kein KoSync-Zugriff auf market_strip_snapshot', !/market_strip_snapshot|HOME_STRIP_KV_KEY/.test(code));

  console.log('\n' + passed + ' bestanden, ' + failed + ' fehlgeschlagen');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.log('FAIL Testlauf abgebrochen: ' + e.message); process.exit(1); });
