const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {test} = require('node:test');

const source = fs.readFileSync(path.join(__dirname, '../../ranking-smash-ultimate/podio.js'), 'utf8');

function load({stored = {}, blocked = false, calm = false} = {}) {
  const store = new Map(Object.entries(stored));
  const localStorage = {
    getItem: key => { if (blocked) throw new Error('blocked'); return store.get(key) ?? null; },
    setItem: (key, value) => { if (blocked) throw new Error('blocked'); store.set(key, String(value)); },
  };
  const window = {matchMedia: () => ({matches: calm})};
  const document = {querySelector: () => null, querySelectorAll: () => [], hidden: false};
  vm.runInNewContext(source, {window, document, localStorage, setTimeout: () => 0, setInterval: () => 0, clearInterval() {}, innerHeight: 800});
  const root = {innerHTML: '', setAttribute() {}, querySelectorAll: () => [], querySelector: () => null};
  return {podio: window.RSBPodio, root, store};
}
const player = rank => ({id: String(rank), rank, tag: `Invento ${rank}`, points: 2000 - rank, delta: null, tournaments: 2});
const cut = (count, extra = {}) => ({season: 2027, scopeLabel: 'Solo Guatemala', local: true, top: [1, 2, 3].slice(0, count).map(player),
  chasers: [], me: null, nextTournament: null, agendaUrl: './torneos.html', methodologyUrl: './metodologia.html', ...extra});
const count = (html, text) => html.split(text).length - 1;

test('before the first cut the three places are locked and last season stands below', () => {
  const {podio, root} = load();
  podio.renderWaiting(root, {season: 2027, agendaUrl: './torneos.html', methodologyUrl: './metodologia.html', nextTournament: null,
    last: {season: 2026, final: true, url: './?season=2026#ranking', top: [{rank: 1, tag: '<Invento>', points: 2100}]}});
  assert.equal(count(root.innerHTML, 'pd-wait'), 3);
  assert.match(root.innerHTML, /0 de 3 puestos abiertos/);
  assert.match(root.innerHTML, /Así cerró 2026/);
  assert.match(root.innerHTML, /&lt;Invento&gt;/);
  podio.renderWaiting(root, {season: 2027, agendaUrl: '', methodologyUrl: '', nextTournament: null, last: null});
  assert.doesNotMatch(root.innerHTML, /pd-last/);
});

test('each earned place unlocks once per season and the free ones stay locked', () => {
  const {podio, root} = load({stored: {'smashgt.podio.2027': '[0,1]'}});
  podio.render(root, cut(2, {unlockSeason: 2027}));
  assert.equal(count(root.innerHTML, 'pd-cover'), 1);
  assert.match(root.innerHTML, /pd-p2 is-locked/);
  assert.doesNotMatch(root.innerHTML, /pd-p1 is-locked/);
  assert.match(root.innerHTML, /pd-p3 pd-wait/);
  assert.match(root.innerHTML, /data-player-id="2"/); // the real card is already there, under the cover
});

test('archives, reduced motion and blocked storage open the podium without animation', () => {
  for (const [options, data] of [[{}, cut(3)], [{calm: true}, cut(3, {unlockSeason: 2027})], [{blocked: true}, cut(3, {unlockSeason: 2027})]]) {
    const {podio, root} = load(options);
    podio.render(root, data);
    assert.equal(count(root.innerHTML, 'pd-cover'), 0);
    assert.equal(count(root.innerHTML, 'data-player-id'), 3);
  }
});
