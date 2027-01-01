const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Load validation without browser event bindings; use the real published-data contract.
const source = fs.readFileSync(path.join(__dirname, '../../ranking-smash-ultimate/app.js'), 'utf8');
const helpers = source.split('// Keep browser-only bindings')[0];
const validate = vm.runInNewContext(helpers + '\nvalidate;');
function fixture() {
  return {
    schemaVersion: 2, status: 'international_pilot', rankingComputed: true,
    generatedAt: '2026-10-01T12:00:00Z', scope: 'Guatemala', seasonYear: 2026,
    rankingCoverage: 'all_eligible', results: [],
    counts: {players: 155, eligiblePlayers: 155, top100: 100, events: 2, sets: 310, countries: 1},
    players: Array.from({length: 155}, (_, i) => ({id: String(i + 1), tag: `Jugador ${i + 1}`,
      rank: i + 1, previousRank: i + 2, rating: 1500 - i, sets: 4, events: 2,
      wins: 2, losses: 2, countryBasis: 'país del perfil'})),
  };
}
test('all positions and movement beyond position 100 load successfully', () => {
  assert.equal(validate(fixture()).players[154].previousRank, 156);
});
test('a legacy top-100 cut still loads while deployment updates the data', () => {
  const data = fixture(); data.players = data.players.slice(0, 100); data.counts.players = 100;
  delete data.rankingCoverage; delete data.counts.top100; delete data.counts.eligiblePlayers;
  assert.equal(validate(data).players.length, 100);
});
test('truncated and inconsistent full rankings are rejected', () => {
  for (const change of ['truncated', 'gap', 'duplicate']) {
    const data = fixture();
    if (change === 'truncated') { data.players.pop(); data.counts.players--; }
    if (change === 'gap') data.players[154].rank = 157;
    if (change === 'duplicate') data.players[154].id = '1';
    assert.throws(() => validate(data));
  }
});

function dualFixture() {
  const data = fixture();
  data.rankingScope = 'combined';
  data.events = [{id:'gt',country:'GT'},{id:'mx',country:'MX'}];
  data.localRanking = structuredClone(data);
  data.localRanking.rankingScope = 'guatemala';
  data.localRanking.status = 'local_pilot';
  data.localRanking.events = [{id:'gt',country:'GT'}];
  return data;
}
test('both views must share a cut and local data excludes foreign events and results', () => {
  assert.equal(validate(dualFixture()).localRanking.rankingScope, 'guatemala');
  for (const corruption of ['date','method','event','set','missing']) {
    const data = dualFixture();
    if (corruption === 'date') data.localRanking.generatedAt = '2026-10-02T12:00:00Z';
    if (corruption === 'method') data.localRanking.methodVersion = 'other';
    if (corruption === 'event') data.localRanking.events[0].country = 'MX';
    if (corruption === 'set') data.localRanking.results.push({playerIds:['1','2'],tournament:'Foreign',date:'2026-01-01',score:'2-0',country:'MX'});
    if (corruption === 'missing') data.localRanking = null;
    assert.throws(()=>validate(data));
  }
});
test('selecting a view returns that calculation and never silently falls back', () => {
  const choose = vm.runInNewContext(helpers + '\nchooseSnapshot;');
  const data = dualFixture();
  data.localRanking.players.reverse(); // Deliberately distinguish returned lists.
  assert.equal(choose(data,true),data);
  assert.equal(choose(data,false),data.localRanking);
  assert.throws(()=>choose(fixture(),false));
});

const activityView = vm.runInNewContext(helpers + '\nactivityView;');
function activityFixture() {
  return {player:{id:'1',events:2,sets:5,wins:3,losses:2,activity:{months:['2026-01','2026-02'],events:[{id:'b',wins:1,losses:1},{id:'a',wins:2,losses:1}]}},
    data:{events:[{id:'a',date:'2026-01-15',name:'Enero'},{id:'b',date:'2026-02-28',name:'Febrero'}]}};
}
test('activity joins by event id and sorts the ledger without changing points', () => {
  const {player,data}=activityFixture(); const before=JSON.stringify(player);
  const view=activityView(player,data);
  assert.equal(view.ledger[0].name,'Febrero');
  assert.equal(view.months.length,2);
  assert.equal(JSON.stringify(player),before);
  assert.equal(activityView({id:'legacy'},data),null);
});
test('activity rejects invented months, duplicate events and inconsistent totals', () => {
  for(const corruption of ['months','duplicate','unknown','totals','negative']) {
    const {player,data}=activityFixture();
    if(corruption==='months')player.activity.months.push('2026-03');
    if(corruption==='duplicate')player.activity.events[0].id='a';
    if(corruption==='unknown')player.activity.events[0].id='other';
    if(corruption==='totals')player.sets++;
    if(corruption==='negative')player.activity.events[0].wins=-1;
    assert.throws(()=>activityView(player,data));
  }
});
test('the published combined and local player ledgers load under the browser contract', () => {
  const data=JSON.parse(fs.readFileSync(path.join(__dirname,'../../ranking-smash-ultimate/data/public.json'),'utf8'));
  assert.equal(validate(data),data);
  for(const scope of [data,data.localRanking]) for(const player of scope.players) assert.ok(activityView(player,scope));
});
test('schema 3 preserves existing rank checks and rejects invalid character counts',()=>{
  const data=fixture();data.schemaVersion=3;
  for(const p of data.players){p.mains=[];p.mainCoverage={setsQueried:4,setsWithSelections:0,gamesWithSelections:0,ambiguousGames:0};}
  assert.equal(validate(data),data);
  data.players[0].mains=[{characterId:'1',name:'Mario',games:1}];
  assert.throws(()=>validate(data));
  data.players[0].mainCoverage.gamesWithSelections=1;data.players[0].mainCoverage.setsWithSelections=1;
  assert.equal(validate(data),data);
  data.players[0].rank=999;assert.throws(()=>validate(data));
});
const newHelpers=vm.runInNewContext(helpers+'\n({movement,playerRivals,damageColor});');
test('the zone list receives real ranks, mains, aliases and event form for the active cut', () => {
  const adapter = vm.runInNewContext(helpers + '\ntop100Data;', {
    characterAsset: name => name === 'Mario' ? {slug:'mario'} : null
  });
  const data = dualFixture();
  data.rankingScope = 'guatemala';
  data.previousCutAt = '2026-09-27T12:00:00Z';
  const {player, data:{events}} = activityFixture();
  data.events = events;
  Object.assign(data.players[154], {...player, id:'155', tag:'Ángel', knownAs:'Antes', mains:[
    {characterId:'1',name:'Mario'}, {characterId:'2',name:'Otro'}
  ]});
  const {players, meta} = adapter(data, '155');
  assert.equal(players.length, 155);
  assert.equal(players[0].rank, 1);
  const last = JSON.parse(JSON.stringify(players[154]));
  assert.deepEqual(last, {
    id:'155', rank:155, tag:'Ángel', knownAs:'Antes', points:1346, wins:3, losses:2,
    tournaments:2, rankDelta:1, main:{slug:'mario', name:'Mario', icon:'./assets/characters/mario-icon.png', portrait:'./assets/characters/mario-portrait.png'},
    secondaries:[{slug:'2',name:'Otro'}], recent:[{w:2,l:1},{w:1,l:1}]
  });
  assert.equal(meta.scope, 'gt');
  assert.equal(meta.meId, '155');
  const combined = adapter({...data, rankingScope:'combined', previousCutAt:null}, 'missing');
  assert.equal(combined.players[154].rankDelta, null);
  assert.equal(combined.players[0].main, null);
  assert.equal(combined.meta.meId, null);
});
test('movement requires comparable cut; rival records use stable IDs and winner order',()=>{
  const p={id:'1',rank:10,previousRank:12};
  assert.equal(newHelpers.movement(p,{}).text,'—');
  assert.equal(newHelpers.movement(p,{previousCutAt:'2026-01-01'}).text,'▲ 2');
  assert.equal(newHelpers.movement({...p,previousRank:5},{previousCutAt:'2026-01-01'}).text,'▼ 5');
  const data={players:[{id:'2',tag:'Nuevo alias'}],results:[{playerIds:['1','2']},{playerIds:['2','1']},{playerIds:['1','3'],playerTags:['Yo','Extranjero']}]};
  const rivals=newHelpers.playerRivals(p,data);
  assert.equal(rivals[0].tag,'Nuevo alias');assert.equal(rivals[0].wins,1);assert.equal(rivals[0].losses,1);
  assert.equal(rivals[1].tag,'Extranjero');
  assert.equal(newHelpers.damageColor(100),'rgb(244,241,234)');
});
test('all roster names resolve including DLC; local assets exist and aliases map safely',()=>{
  const char=vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../../ranking-smash-ultimate/characters.js'),'utf8')+'\n({catalog:CHARACTER_CATALOG,asset:characterAsset});');
  for (const c of char.catalog) {
    assert.ok(char.asset(c.name), c.name);
    for (const type of ['icon','portrait']) {
      assert.ok(fs.existsSync(path.join(__dirname, '../../ranking-smash-ultimate/assets/characters', c.slug + '-' + type + '.png')));
      if (c[type].startsWith('./')) assert.ok(fs.existsSync(path.join(__dirname, '../../ranking-smash-ultimate', c[type])));
    }
  }
  for(const name of ['Sora','Joker','Hero','Banjo & Kazooie','Byleth','Min Min','Steve','Sephiroth','Pyra/Mythra','Kazuya','Terry','Piranha Plant','Rosalina'])assert.ok(char.asset(name),name);
  assert.equal(char.asset('<script>'),null);
});

test('the calendar view opens at midnight in Guatemala even if the live cut is for the previous year', () => {
  const season = vm.runInNewContext(helpers + '\nactiveSeason;');
  assert.equal(season(2026, new Date('2027-01-01T05:59:59.999Z')), 2026);
  assert.equal(season(2026, new Date('2027-01-01T06:00:00.000Z')), 2027);
  assert.equal(season(2027, new Date('2027-01-01T06:00:00.000Z')), 2027);
});

test('first load selects Guatemala; a manual international selection survives refresh', async () => {
  const data=dualFixture(), controls=new Map();
  const FixtureDate = class extends Date {
    constructor(...args) { super(...(args.length ? args : ['2026-10-01T12:00:00Z'])); }
  };
  const context=vm.createContext({AbortController,setTimeout,clearTimeout,Date:FixtureDate,
    document:{querySelector:selector=>{if(!controls.has(selector))controls.set(selector,{disabled:false,hidden:true,open:false});return controls.get(selector);}},
    fetch:async()=>({ok:true,json:async()=>structuredClone(data)})});
  vm.runInContext(helpers+'\nrender=()=>{};',context);
  assert.equal(vm.runInContext('includeInternational',context),false);
  await vm.runInContext('refresh()',context);
  assert.equal(vm.runInContext('snapshot.rankingScope',context),'guatemala');
  vm.runInContext('setScope(true)',context);
  await vm.runInContext('refresh()',context);
  assert.equal(vm.runInContext('snapshot.rankingScope',context),'combined');
  vm.runInContext('setScope(false)',context);
  assert.equal(vm.runInContext('snapshot.rankingScope',context),'guatemala');
  const html=fs.readFileSync(path.join(__dirname,'../../ranking-smash-ultimate/index.html'),'utf8');
  assert.match(html,/id="scope-local"[^>]*aria-pressed="true"/);
  assert.match(html,/id="scope-combined"[^>]*aria-pressed="false"/);
});


test('podium uses published points and previous places from the active scope and a confirmed player ID', () => {
  const select = vm.runInNewContext(helpers + '\npodiumData;', {characterAsset:()=>null});
  const combined = fixture();
  combined.previousCutAt = '2026-09-27T12:00:00Z';
  const local = {...combined, rankingScope:'guatemala', previousCutAt:null,
    players:combined.players.slice(1).map((player,i)=>({...player,rank:i+1,rating:2000-i*13}))};
  const international = select(combined,'5',null);
  assert.deepEqual(Array.from(international.top, p=>p.points), [1500,1499,1498]);
  assert.equal(international.top[0].movement,'Subió 1 puesto');
  assert.equal(international.top[0].delta,1);
  assert.equal(international.me.rank,5);
  assert.equal(international.local,false);
  const guatemala = select(local,'5',null);
  assert.deepEqual(Array.from(guatemala.top, p=>p.points), [2000,1987,1974]);
  assert.equal(guatemala.top[0].delta,null);
  assert.equal(guatemala.me.rank,4);
  assert.equal(guatemala.local,true);
  for (const id of ['2','1',null]) assert.equal(select(local,id,null).me,null);
});

async function checkWelcomeBlockedAudio(mutedAutoplayAllowed) {
  const script = fs.readFileSync(path.join(__dirname, '../../ranking-smash-ultimate/bienvenida-2027.js'), 'utf8');
  const hero = {classList: new Set()};
  hero.classList.remove = hero.classList.delete.bind(hero.classList);

  const document = Object.assign(new EventTarget(), {activeElement: null});
  const attempts = [];
  const timers = new Set();
  let userGesture = false;
  const video = Object.assign(new EventTarget(), {
    muted: true, playing: false,
    hasAttribute(name) { return Object.hasOwn(this, name); },
    removeAttribute(name) { delete this[name]; },
    pause() { this.playing = false; },
    load() {},
    async play() {
      attempts.push({muted: this.muted, userGesture});
      if (!userGesture && !(this.muted && mutedAutoplayAllowed)) {
        throw new DOMException('Autoplay blocked', 'NotAllowedError');
      }
      if (!this.playing) this.dispatchEvent(new Event('playing'));
      this.playing = true;
    },
  });
  const start = Object.assign(new EventTarget(), {hidden: true});
  const sound = Object.assign(new EventTarget(), {hidden: true});
  const controls = new Map([
    ['video', video], ['[data-welcome-start]', start],
    ['[data-welcome-sound]', sound],
  ]);
  const panel = {
    hidden: true,
    closest: () => hero,
    querySelector: selector => controls.get(selector),
    contains: () => false,
  };
  const play = vm.runInNewContext(script.replace('export function', 'function') + '\nplay;', {
    document, matchMedia: () => ({matches: false}),
    setTimeout: () => { const timer = Symbol(); timers.add(timer); return timer; },
    clearTimeout: timer => timers.delete(timer),
  });

  play(panel);
  await new Promise(setImmediate);
  assert.deepEqual(attempts, [
    {muted: false, userGesture: false}, {muted: true, userGesture: false},
  ]);
  assert.equal(start.hidden, mutedAutoplayAllowed);
  assert.equal(sound.hidden, !mutedAutoplayAllowed);
  if (mutedAutoplayAllowed) assert.equal(sound.textContent, 'Activar sonido');

  function tap(button) {
    userGesture = true;
    button.dispatchEvent(new Event('click'));
    userGesture = false;
  }
  tap(mutedAutoplayAllowed ? sound : start);
  assert.deepEqual(attempts.at(-1), {muted: false, userGesture: true});
  assert.equal(sound.hidden, false);
  assert.equal(sound.textContent, 'Silenciar');

  tap(sound);
  assert.equal(video.muted, true);
  assert.equal(sound.textContent, 'Activar sonido');
  tap(sound);
  assert.deepEqual(attempts.at(-1), {muted: false, userGesture: true});
  assert.equal(sound.textContent, 'Silenciar');
  // The picture itself also turns the sound on, and a second tap on it never mutes.
  tap(sound);
  tap(video);
  assert.deepEqual(attempts.at(-1), {muted: false, userGesture: true});
  assert.equal(sound.className, '');
  const played = attempts.length;
  tap(video);
  assert.equal(video.muted, false);
  assert.equal(attempts.length, played);
  await new Promise(setImmediate);
  assert.equal(timers.size, 0);

  video.dispatchEvent(new Event('ended'));
  assert.equal(panel.hidden, true);
  assert.equal(hero.classList.has('is-welcoming'), false);
  assert.equal(video.hasAttribute('src'), false);
}

test('welcome autoplays silently when the browser blocks sound, then unmutes on tap', async () => {
  await checkWelcomeBlockedAudio(true);
  const html = fs.readFileSync(path.join(__dirname, '../../ranking-smash-ultimate/index.html'), 'utf8');
  assert.doesNotMatch(html, /data-welcome-skip/);
});

test('welcome offers audible playback on tap if the browser blocks all autoplay', async () => {
  await checkWelcomeBlockedAudio(false);
});

test('the waiting podium recalls only the season that just closed', () => {
  const run = (closing, latest) => vm.runInNewContext(helpers + `\nclosing=input; latestSeason=${latest}; includeInternational=true; closingPodium();`,
    {input:closing, characterAsset:()=>null});
  const closed = {...fixture(), seasonYear:2026, seasonLabel:'01/01/2026 – 31/12/2026', generatedAt:'2027-01-01T15:00:00Z'};
  const last = run(closed, 2027);
  assert.equal(last.final, true);
  assert.equal(last.url, './?season=2026&scope=international#ranking');
  assert.deepEqual(Array.from(last.top, player => player.rank), [1,2,3]);
  assert.equal(run({...closed, generatedAt:'2026-12-27T12:00:00Z', seasonLabel:'01/01/2026 – 27/12/2026'}, 2027).final, false);
  assert.equal(run(closed, 2028), null);
  assert.equal(run(null, 2027), null);
});
