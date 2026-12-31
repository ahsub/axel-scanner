// Regressionstest v520.1: Ein gescheiterter Twelve-Data-Abruf darf die Warteschlange nicht blockieren.
// Aufruf: node tests/td-queue.test.js [Pfad zur index.html]
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(process.argv[2] || path.join(__dirname, '..', 'index.html'), 'utf8');
const a = html.indexOf('async function tdThrottledFetch'), b = html.indexOf('function clearTdCache', a);
assert(a > 0 && b > a, 'tdThrottledFetch nicht gefunden');

function setup() {
  const calls = [], waits = [], cache = {}; let active = 0, maxActive = 0, limited = 0;
  const fetchStub = async (u) => {
    calls.push(u); active++; maxActive = Math.max(maxActive, active);
    await new Promise(r => setImmediate(r)); active--;
    if (u === '404') return { ok: false, status: 404 };
    if (u === 'body') return { ok: true, status: 200, json: async () => ({ status: 'error', message: 'x' }) };
    if (u === '429' && limited++ === 0) return { ok: false, status: 429 };
    return { ok: true, status: 200, json: async () => ({ status: 'ok', values: [u] }) };
  };
  const f = new Function('fetch', 'setTimeout', 'getTdCacheEntry', 'setTdCacheEntry', 'console',
    'var _tdQueue=Promise.resolve(),_tdLastCall=0,_tdCallCount=0;const TD_MIN_DELAY=13000;' +
    html.slice(a, b) + ';return tdThrottledFetch;')(
    fetchStub, (fn, ms) => { waits.push(ms); setImmediate(fn); },
    k => cache[k] || null, (k, v) => { cache[k] = v; }, { log() {} });
  return { f, calls, waits, max: () => maxActive };
}
(async () => {
  for (const bad of ['404', 'body']) {
    const t = setup();
    await assert.rejects(t.f(bad, bad));
    assert.strictEqual((await t.f('A', 'A')).data.values[0], 'A');
    assert.strictEqual((await t.f('A', 'A')).fromCache, true);
  }
  const p = setup();
  const r = await Promise.allSettled(['A', '404', 'B', 'C'].map(x => p.f(x, x)));
  assert.deepStrictEqual(r.map(x => x.status), ['fulfilled', 'rejected', 'fulfilled', 'fulfilled']);
  assert.strictEqual(p.max(), 1, 'Abrufe muessen seriell bleiben');
  assert(p.waits.filter(w => w > 12000 && w <= 13000).length >= 3, 'Mindestabstand fehlt');
  const q = setup();
  assert.strictEqual((await q.f('429', '429')).data.values[0], '429');
  assert(q.waits.includes(65000), '429-Wartezeit fehlt');
  console.log('td-queue: alle Pruefungen bestanden');
})().catch(e => { console.error('FEHLER:', e.message); process.exit(1); });
