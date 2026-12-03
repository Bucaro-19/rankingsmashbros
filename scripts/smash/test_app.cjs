const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Load validation without browser event bindings; use the real published-data contract.
const source = fs.readFileSync(path.join(__dirname, '../../ranking-smash-ultimate/app.js'), 'utf8');
const validate = vm.runInNewContext(source.split('const tabs =')[0] + '\nvalidate;');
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
  const choose = vm.runInNewContext(source.split('const tabs =')[0] + '\nchooseSnapshot;');
  const data = dualFixture();
  data.localRanking.players.reverse(); // Deliberately distinguish returned lists.
  assert.equal(choose(data,true),data);
  assert.equal(choose(data,false),data.localRanking);
  assert.throws(()=>choose(fixture(),false));
});

const activityView = vm.runInNewContext(source.split('const tabs =')[0] + '\nactivityView;');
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
const newHelpers=vm.runInNewContext(source.split('const tabs =')[0]+'\n({filteredPlayers,movement,playerRivals,damageColor});');
test('main search includes secondaries and all positions, preserves rank and aliases',()=>{
  const data=fixture();data.players[154].tag='Ángel';data.players[154].knownAs='OldTag';
  data.players[154].mains=[{characterId:'a',name:'Mario',games:4},{characterId:'b',name:'Luigi',games:3}];
  assert.equal(newHelpers.filteredPlayers(data,'angel','b','top')[0].rank,155);
  assert.equal(newHelpers.filteredPlayers(data,'oldtag',null,'top')[0].rank,155);
  assert.equal(newHelpers.filteredPlayers(data,'','missing','all').length,0);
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
  for(const c of char.catalog){assert.ok(char.asset(c.name),c.name);for(const type of ['icon','portrait'])if(c[type].startsWith('./'))assert.ok(fs.existsSync(path.join(__dirname,'../../ranking-smash-ultimate',c[type])));}
  for(const name of ['Sora','Joker','Hero','Banjo & Kazooie','Byleth','Min Min','Steve','Sephiroth','Pyra/Mythra','Kazuya','Terry','Piranha Plant','Rosalina'])assert.ok(char.asset(name),name);
  assert.equal(char.asset('<script>'),null);
});

test('first load selects Guatemala; a manual international selection survives refresh', async () => {
  const data=dualFixture(), controls=new Map();
  const context=vm.createContext({AbortController,setTimeout,clearTimeout,
    document:{querySelector:selector=>{if(!controls.has(selector))controls.set(selector,{disabled:false,hidden:true,open:false});return controls.get(selector);}},
    fetch:async()=>({ok:true,json:async()=>structuredClone(data)})});
  vm.runInContext(source.split('const tabs =')[0]+'\nrender=()=>{};',context);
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
  const select = vm.runInNewContext(source.split('const tabs =')[0] + '\npodiumData;', {characterAsset:()=>null});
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
