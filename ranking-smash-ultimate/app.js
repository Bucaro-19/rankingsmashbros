const $ = selector => document.querySelector(selector);
let snapshot=null, published=null, includeInternational=false, loading=false;
let latestSeason = null, requestedSeason = null, viewingArchive = false;
const FIRST_SEASON = 2026;
const seasonFormat = new Intl.DateTimeFormat('en-US', {year:'numeric', timeZone:'America/Guatemala'});
let top100=null, scopeChanging=false;
let playerMatches=[], allPlayerMatches=[], visibleMatches=20;
const dateFormat=new Intl.DateTimeFormat('es-GT',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Guatemala'});
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function safeLink(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['start.gg', 'www.start.gg'].includes(url.hostname) ? url.href : null;
  } catch { return null; }
}
function empty(target, title, description) {
  const box = element('div', undefined, 'empty');
  const icon = element('span', '↗', 'empty-icon');
  icon.setAttribute('aria-hidden', 'true');
  box.append(icon, element('h3', title), element('p', description));
  target.replaceChildren(box);
}
function resultNode(match) {
  const row = element('article', undefined, 'result-row');
  const url = safeLink(match.url);
  const title = element(url ? 'a' : 'strong', match.score || 'Marcador no disponible');
  if (url) { title.href = url; title.target = '_blank'; title.rel = 'noopener noreferrer'; }
  row.append(title, element('p', `${match.tournament} · ${match.country || 'País no indicado'} · ${match.date}`));
  return row;
}
function renderPlayerMatches() {
  $('#player-matches').replaceChildren(...playerMatches.slice(0, visibleMatches).map(resultNode));
  $('#player-history-count').textContent = `${Math.min(visibleMatches, playerMatches.length)} de ${playerMatches.length} sets válidos · del más reciente al más antiguo.`;
  $('#player-more').hidden = visibleMatches >= playerMatches.length;
  if (!playerMatches.length) empty($('#player-matches'), 'Todavía sin resultados', 'No encontramos sets presenciales completados en los datos consultados para esta ventana.');
}
function activityView(player, data) {
  if (!player.activity) return null;
  const catalog = new Map((data.events || []).map(event => [event.id, event]));
  const {events, months} = player.activity;
  if (!Array.isArray(events) || !Array.isArray(months) || events.length !== player.events
      || new Set(events.map(event => event.id)).size !== events.length) throw new Error('Actividad inválida');
  const ledger = events.map(record => {
    const event = catalog.get(record.id);
    if (!event || !/^\d{4}-\d{2}-\d{2}$/.test(event.date)
        || !Number.isInteger(record.wins) || record.wins < 0
        || !Number.isInteger(record.losses) || record.losses < 0
        || record.wins + record.losses < 1) throw new Error('Torneo de actividad inválido');
    return {...event, wins: record.wins, losses: record.losses};
  }).sort((a,b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
  if (ledger.reduce((n,e) => n+e.wins,0) !== player.wins
      || ledger.reduce((n,e) => n+e.losses,0) !== player.losses
      || player.sets !== player.wins + player.losses
      || JSON.stringify([...new Set(ledger.map(e => e.date.slice(0,7)))].sort()) !== JSON.stringify(months)) throw new Error('Totales de actividad inválidos');
  return {ledger, months};
}
function showPlayerMatches(event = null) {
  playerMatches = event ? allPlayerMatches.filter(match => match.eventId === event.id) : allPlayerMatches;
  visibleMatches = 20;
  $('#player-history-title').textContent = event ? `Sets en ${event.name}` : 'Sets considerados en este corte';
  $('#player-all-results').hidden = !event;
  renderPlayerMatches();
}
function renderActivity(player) {
  const view = activityView(player, snapshot);
  $('#player-activity').hidden = !view;
  if (!view) return;
  $('#activity-summary').textContent = `${view.months.length} ${view.months.length === 1 ? 'mes con actividad' : 'meses con actividad'} · ${player.events} torneos · ${player.sets} sets válidos.`;
  const monthNames = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
  const monthLong = ['Enero','Febrero','Marzo','Abril','Mayo','Junio','Julio','Agosto','Septiembre','Octubre','Noviembre','Diciembre'];
  const cutMonth = Number(snapshot.seasonLabel.split(' – ')[1]?.split('/')[1]);
  $('#activity-months').replaceChildren(...monthNames.map((name, index) => {
    const key = `${snapshot.seasonYear}-${String(index+1).padStart(2,'0')}`;
    const count = view.ledger.filter(event => event.date.startsWith(key)).length;
    const future = index+1 > cutMonth;
    const item = element('li', undefined, `activity-month${count ? ' is-active' : ''}${future ? ' is-future' : ''}`);
    const label = count ? `${count} ${count === 1 ? 'torneo' : 'torneos'}` : future ? 'Tras el corte' : 'Sin registro';
    item.setAttribute('aria-label', `${monthLong[index]} ${snapshot.seasonYear}: ${label}`);
    item.append(element('strong', name), element('span', label));
    return item;
  }));
  $('#activity-events-title').textContent = `Ver los ${player.events} torneos que cuentan`;
  $('#activity-events').open = false;
  $('#activity-ledger').replaceChildren(...view.ledger.map(event => {
    const item = element('li');
    const url = safeLink(event.url);
    const title = element(url ? 'a' : 'strong', event.name);
    if (url) { title.href=url; title.target='_blank'; title.rel='noopener noreferrer'; }
    const button = element('button', 'Ver sets', 'activity-sets');
    button.type='button'; button.setAttribute('aria-label', `Ver sets en ${event.name}, ${event.date}`);
    button.addEventListener('click', () => { showPlayerMatches(event); $('#player-history-title').scrollIntoView({block:'start'}); });
    item.append(title, element('p', `${event.eventName} · ${event.country} · ${event.date}`),
      element('p', `${event.wins} ${event.wins === 1 ? 'victoria' : 'victorias'} · ${event.losses} ${event.losses === 1 ? 'derrota' : 'derrotas'} · ${event.wins+event.losses} sets válidos`), button);
    return item;
  }));
}
function validateMains(player) {
  const mains = player.mains, c = player.mainCoverage;
  if (!Array.isArray(mains) || !c || mains.some(m => typeof m.characterId !== 'string' || typeof m.name !== 'string' || !m.name.trim() || !Number.isInteger(m.games) || m.games < 1)
      || new Set(mains.map(m=>m.characterId)).size !== mains.length
      || ['setsQueried','setsWithSelections','gamesWithSelections','ambiguousGames'].some(k=>!Number.isInteger(c[k]) || c[k]<0)
      || c.setsQueried !== player.sets || c.setsWithSelections > c.setsQueried
      || mains.reduce((n,m)=>n+m.games,0) !== c.gamesWithSelections
      || mains.some((m,i)=>i>0 && (m.games>mains[i-1].games || (m.games===mains[i-1].games && m.characterId<mains[i-1].characterId)))) throw new Error('Personajes inválidos');
}
function validate(data, nested = false) {
  if (!data || typeof data !== 'object') throw new Error('Datos inválidos');
  const pilot = [2, 3].includes(data.schemaVersion) && ['local_pilot', 'international_pilot'].includes(data.status) && data.rankingComputed === true;
  const coverage = data.schemaVersion === 1 && ['awaiting_data', 'coverage_only'].includes(data.status) && data.rankingComputed === false;
  if ((!pilot && !coverage) || !Array.isArray(data.players) || !Array.isArray(data.results)) throw new Error('Formato inválido');
  for (const player of data.players) {
    if (typeof player.id !== 'string' || typeof player.tag !== 'string' || !Number.isInteger(player.sets) || player.sets < 0) throw new Error('Jugador inválido');
    if (player.knownAs != null && typeof player.knownAs !== 'string') throw new Error('Alias inválido');
    if (pilot && (!Number.isInteger(player.rank) || player.rank < 1 || !Number.isInteger(player.rating) || !Number.isInteger(player.wins) || !Number.isInteger(player.losses) || !Number.isInteger(player.events) || typeof player.countryBasis !== 'string')) throw new Error('Clasificación inválida');
    if (player.previousRank != null && (!Number.isInteger(player.previousRank) || player.previousRank < 1)) throw new Error('Posición anterior inválida');
    if (data.schemaVersion === 3) validateMains(player);
    if (player.activity) activityView(player, data);
    if (coverage && typeof player.historyComplete !== 'boolean') throw new Error('Cobertura inválida');
  }
  for (const match of data.results) {
    if (!Array.isArray(match.playerIds) || typeof match.tournament !== 'string' || typeof match.date !== 'string' || (match.score !== null && typeof match.score !== 'string') || (match.country !== null && typeof match.country !== 'string')) throw new Error('Resultado inválido');
  }
  for (const name of ['players', 'events', 'sets', 'countries']) {
    if ((data.status === 'coverage_only' || pilot) && (!Number.isInteger(data.counts?.[name]) || data.counts[name] < 0)) throw new Error('Conteo inválido');
  }
  if ((data.status === 'coverage_only' || pilot) && !Number.isFinite(Date.parse(data.generatedAt))) throw new Error('Fecha inválida');
  if (pilot && (data.players.some((player, index) => player.rank !== index + 1) || typeof data.scope !== 'string'
      || data.counts.players !== data.players.length || new Set(data.players.map((player) => player.id)).size !== data.players.length)) throw new Error('Ranking inválido');
  if (pilot && data.rankingCoverage === 'all_eligible' && (data.counts.eligiblePlayers !== data.players.length || data.counts.top100 !== Math.min(100, data.players.length))) throw new Error('Clasificación incompleta');
  if (data.seasonYear != null && (!Number.isInteger(data.seasonYear) || data.seasonYear < FIRST_SEASON || data.seasonYear > 2099)) throw new Error('Temporada inválida');
  if (data.rankingScope === 'guatemala' && (data.status !== 'local_pilot'
      || !Array.isArray(data.events) || data.events.some(e => e.country !== 'GT')
      || data.results.some(m => m.country !== 'GT'))) throw new Error('Vista local inválida');
  if ('localRanking' in data) {
    if (nested || data.rankingScope !== 'combined') throw new Error('Vistas inválidas');
    const local = validate(data.localRanking, true);
    if (local.rankingScope !== 'guatemala' || local.generatedAt !== data.generatedAt
        || local.seasonYear !== data.seasonYear || local.seasonLabel !== data.seasonLabel
        || local.methodVersion !== data.methodVersion
        || !Array.isArray(data.events)
        || JSON.stringify(local.eligibilityRules) !== JSON.stringify(data.eligibilityRules)
        || JSON.stringify(local.events.map(e=>e.id).sort()) !== JSON.stringify(data.events.filter(e=>e.country==='GT').map(e=>e.id).sort())) throw new Error('Las vistas no corresponden al mismo corte');
  }
  return data;
}
function chooseSnapshot(data, international) {
  if (!international && !data.localRanking) throw new Error('Vista local no disponible');
  return international ? data : data.localRanking;
}
function activeSeason(liveYear, date = new Date()) {
  return Math.max(liveYear ?? FIRST_SEASON, Number(seasonFormat.format(date)));
}
function historicalSeason(year) {
  return Number.isInteger(latestSeason) && Number.isInteger(year) && year >= FIRST_SEASON && year < latestSeason;
}
function methodologyUrl(local, year, hash = '') {
  const params = [];
  if (local) params.push('scope=guatemala');
  if (historicalSeason(year)) params.push('season=' + year);
  return './metodologia.html' + (params.length ? '?' + params.join('&') : '') + hash;
}
function renderSeasonLinks() {
  const links = $('#season-links');
  links.hidden = !historicalSeason(FIRST_SEASON);
  if (links.hidden) return;
  const anchors = [];
  for (let year = latestSeason; year >= FIRST_SEASON; year--) {
    const params = new URLSearchParams();
    if (year < latestSeason) params.set('season', String(year));
    if (includeInternational) params.set('scope', 'international');
    const link = element('a', String(year));
    link.href = './' + (params.size ? '?' + params : '') + '#ranking';
    if (year === (published?.seasonYear ?? latestSeason)) link.setAttribute('aria-current', 'page');
    if (year === latestSeason) link.setAttribute('aria-label', year + ', temporada vigente');
    anchors.push(link);
  }
  const focused = links.contains(document.activeElement) ? document.activeElement.href : null;
  links.replaceChildren(...anchors);
  if (focused) anchors.find(link => link.href === focused)?.focus({preventScroll:true});
}
const welcomeStorageKey = 'smashgt.welcome.2027';
let loadingWelcome = false, welcomeObserver = null;
function offerSeasonWelcome() {
  if (loadingWelcome || welcomeObserver || activeSeason(null) !== 2027 || historicalSeason(requestedSeason) || document.hidden) return;
  const panel = $('#welcome-2027');
  if (!panel) return;
  try {
    if (localStorage.getItem(welcomeStorageKey)) return;
  } catch {
    return;
  }
  const start = () => showSeasonWelcome(panel);
  if ('IntersectionObserver' in window) {
    welcomeObserver = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.intersectionRatio >= .25)) return;
      welcomeObserver.disconnect();
      welcomeObserver = null;
      if (!document.hidden) void start();
    }, {threshold:.25});
    welcomeObserver.observe(panel.closest('.gt-hero'));
  } else {
    void start();
  }
}
async function showSeasonWelcome(panel) {
  loadingWelcome = true;
  try {
    if (localStorage.getItem(welcomeStorageKey)) return;
    const {play} = await import('./bienvenida-2027.js?v=20270101-autoplay');
    const start = () => {
      if (localStorage.getItem(welcomeStorageKey) || document.hidden) return;
      localStorage.setItem(welcomeStorageKey, 'seen');
      play(panel);
    };
    if (navigator.locks) await navigator.locks.request(welcomeStorageKey, start);
    else start();
  } catch {
    // A failed introduction should leave the ranking usable.
  } finally {
    loadingWelcome = false;
  }
}
async function fetchCut(path, signal) {
  const response = await fetch(path, {cache:'no-cache', signal});
  if (!response.ok) throw new Error('Sin datos');
  return validate(await response.json());
}
function damageColor(rank) {
  const stops=[[244,241,234],[255,210,63],[255,140,40],[255,77,46],[200,30,40]];
  const x=Math.min(.999999,Math.max(0,1-(rank-1)/14))*4, i=Math.floor(x), f=x-i;
  return `rgb(${stops[i].map((v,k)=>Math.round(v+(stops[i+1][k]-v)*f)).join(',')})`;
}
function rankDelta(player, data) {
  return data.previousCutAt && Number.isInteger(player.previousRank) ? player.previousRank - player.rank : null;
}
function movement(player, data=snapshot) {
  const delta = rankDelta(player, data);
  if (delta === null) return {text:'—',label:data.previousCutAt?'Sin puesto previo publicado':'Sin corte anterior comparable',kind:'same'};
  if (!delta) return {text:'—',label:'Sin cambio de puesto',kind:'same'};
  const places = Math.abs(delta);
  return {
    text: delta > 0 ? `▲ ${places}` : `▼ ${places}`,
    label: `${delta > 0 ? 'Subió' : 'Bajó'} ${places} ${places === 1 ? 'puesto' : 'puestos'}`,
    kind: delta > 0 ? 'up' : 'down'
  };
}
function mainList(player) { return (player.mains || []).slice(0,3); }
function imageNode(name, kind='icon', fallback='?') {
  const asset=characterAsset(name);
  const missing=()=>element('span',fallback,kind==='portrait'&&fallback!=='?'?'unknown-hero':'unknown-art');
  if (!asset) return missing();
  const img=element('img'); img.src=asset[kind]; img.alt=kind==='portrait'?'':name; img.loading=kind==='icon'?'lazy':'eager'; img.decoding='async';
  if (kind==='portrait' && asset[kind].startsWith('./')) img.className='is-tight';
  img.addEventListener('error',()=>img.replaceWith(missing()),{once:true});
  return img;
}
function playerSub(player) { return [mainList(player)[0]?.name || 'Main sin registro',player.knownAs?`antes ${player.knownAs}`:null,`${player.events} torneos`].filter(Boolean).join(' · '); }
function openFrom(player) { return ()=>openPlayer(player); }
function openingState(opening) {
  for (const id of ['hero-player', 'hero-stats', 'clasificados', 'list-note']) $('#'+id).hidden = opening;
  for (const id of ['hero-mystery', 'hero-goals', 'year-wait']) $('#'+id).hidden = !opening;
  $('#schedule-note').parentElement.hidden = opening;
  const title = $('#hero-title');
  title.classList.toggle('is-question', opening);
  title.firstChild.textContent = opening ? '¿Quién' : 'Los que';
  title.querySelector('span').textContent = opening ? 'mandará' : 'mandan';
  title.querySelector('em').textContent = opening ? 'en el 502?' : 'en el 502.';
}
function renderWaitingSeason() {
  openingState(true);
  renderSeasonLinks();
  $('#hero-season').textContent = `Temporada ${latestSeason} · Primer corte pendiente`;
  const text = `¿Quién será el #1 de ${latestSeason}?  ✦  2 torneos y 4 sets válidos para clasificar  ✦  El podio está por desbloquear  ✦  `.repeat(3);
  const copy = element('span', text);
  copy.setAttribute('aria-hidden', 'true');
  $('#ticker-track').replaceChildren(element('span', text), copy);
  $('#hero-silhouette').innerHTML = RSBPodio.mystery(1);
  $('#podio').hidden = false;
  renderPodium();
  $('#scope-local').disabled = $('#scope-combined').disabled = true;
  $('#refresh').hidden = false;
  $('#data-status').textContent = `Temporada ${latestSeason}`;
  $('#updated').textContent = 'Primer corte pendiente.';
  $('#scope-help').textContent = '';
  $('#schedule-note').textContent = 'El ranking se mostrará cuando haya clasificados en ambas vistas.';
  document.querySelectorAll('a[href^="./metodologia.html"]').forEach(link => {
    link.href = methodologyUrl(false, latestSeason, link.hash);
  });
}
// The year that just closed still holds the places nobody has earned yet.
function closingPodium() {
  if (closing?.seasonYear !== latestSeason - 1) return null;
  const data = chooseSnapshot(closing, includeInternational || !closing.localRanking);
  return {season:data.seasonYear, final:finalCut(data),
    url:`./?season=${data.seasonYear}${includeInternational ? '&scope=international' : ''}#ranking`,
    top:podiumData(data, null, null).top.map(({rank, tag, points, mainIcon}) => ({rank, tag, points, mainIcon}))};
}
function finalCut(data) {
  const year = data.seasonYear;
  return data.seasonLabel === `01/01/${year} – 31/12/${year}`
    && Date.parse(data.generatedAt) >= Date.parse(`${year + 1}-01-01T00:00:00-06:00`);
}
function renderHero() {
  const player=snapshot.players[0];
  $('#hero-season').textContent=`Temporada ${snapshot.seasonYear || 2026} · Corte ${snapshot.seasonLabel.split(' – ')[1]} · Piloto`;
  for (const [id,key] of [['players-count','players'],['events-count','events'],['sets-count','sets']]) $('#'+id).textContent=snapshot.counts[key].toLocaleString('es-GT');
  $('#hero-player').disabled=!player;
  if (!player) { $('#hero-tag').textContent='Sin clasificados';$('#hero-points').textContent='—';$('#hero-art').replaceChildren();return; }
  $('#hero-tag').textContent=player.tag;$('#hero-points').textContent=String(player.rating);
  $('#hero-art').replaceChildren(imageNode(mainList(player)[0]?.name,'portrait',player.tag));
  $('#hero-player').setAttribute('aria-label',`Ver detalle de ${player.tag}, puesto 1`);
  $('#hero-player').onclick=openFrom(player);
  RSBPodio.unlockHero($('#hero-player'), historicalSeason(snapshot.seasonYear) ? null : snapshot.seasonYear);
  const text=snapshot.players.slice(0,10).map(p=>`#${String(p.rank).padStart(2,'0')} ${p.tag} · ${p.rating} pts ${movement(p).text}`).join('  ✦  ')+'  ✦  ';
  const copy=element('span',text);copy.setAttribute('aria-hidden','true');
  $('#ticker-track').replaceChildren(element('span',text),copy);
}
function podiumData(data, playerId, nextTournament) {
  const local = data.rankingScope === 'guatemala';
  const basics = player => ({id:player.id, rank:player.rank, tag:player.tag, points:player.rating});
  const me = playerId ? data.players.find(player => player.id === playerId && player.rank > 3) : null;
  return {
    local, scopeLabel:local ? 'Solo Guatemala' : '+ Internacional',
    season:data.seasonYear, cutLabel:data.seasonLabel?.split(' – ')[1] || '',
    top:data.players.slice(0,3).map(player => {
      const mainName = mainList(player)[0]?.name;
      const art = characterAsset(mainName);
      return {...basics(player), mainName, mainIcon:art?.icon, portrait:art?.portrait,
        tournaments:player.events, delta:rankDelta(player,data), movement:movement(player,data).label};
    }),
    chasers:data.players.slice(3,5).map(basics),
    me:me ? basics(me) : null,
    nextTournament,
    agendaUrl:'./torneos.html',
    methodologyUrl:methodologyUrl(local, data.seasonYear)
  };
}
let podiumPlayerId = null, podiumTournament = null, lastPodium = '', closing = null;
function renderPodium() {
  const root = $('#podio');
  if (!root || root.hidden || typeof RSBPodio === 'undefined') return;
  const data = snapshot ? podiumData(snapshot, podiumPlayerId, podiumTournament)
    : {season:latestSeason, agendaUrl:'./torneos.html', nextTournament:podiumTournament,
      methodologyUrl:methodologyUrl(!includeInternational, latestSeason), last:closingPodium()};
  // An archived year always opens with every place already earned.
  if (snapshot && !historicalSeason(snapshot.seasonYear)) data.unlockSeason = snapshot.seasonYear;
  const key = JSON.stringify(data);
  if (key === lastPodium) return;
  const focused = root.contains(document.activeElement) ? document.activeElement : null;
  if (snapshot) RSBPodio.render(root, data);
  else RSBPodio.renderWaiting(root, data);
  if (focused) {
    const target = [...root.querySelectorAll('button,a')].find(control =>
      focused.dataset.playerId ? control.dataset.playerId === focused.dataset.playerId && control.className === focused.className
        : control.getAttribute('href') === focused.getAttribute('href'));
    target?.focus({preventScroll:true});
  }
  lastPodium = key;
}
function top100Data(data, playerId) {
  const local = data.rankingScope === 'guatemala';
  const players = data.rankingComputed ? data.players.map(player => {
    const mains = mainList(player).map(m => {
      const asset = characterAsset(m.name);
      const base = asset && './assets/characters/' + asset.slug;
      return {slug:asset?.slug || m.characterId, name:m.name,
        icon:base ? base + '-icon.png' : undefined, portrait:base ? base + '-portrait.png' : undefined};
    });
    const recent = (activityView(player, data)?.ledger || []).reverse().map(event => ({w:event.wins, l:event.losses}));
    return {id:player.id, rank:player.rank, tag:player.tag, knownAs:player.knownAs,
      points:player.rating, wins:player.wins, losses:player.losses, tournaments:player.events,
      rankDelta:rankDelta(player, data), main:mains[0] || null, secondaries:mains.slice(1), recent};
  }) : [];
  return {players, meta:{scope:local ? 'gt' : 'intl', cutLabel:data.seasonLabel?.split(' – ')[1] || '',
    season:data.seasonYear, meId:players.some(player => player.id === playerId) ? playerId : null}};
}

function updatePodiumVisibility(filtering) {
  const podium = $('#podio');
  if (!snapshot) return;
  podium.hidden = filtering || !snapshot?.rankingComputed;
  if (!podium.hidden) renderPodium();
}

function playerRivals(player, data) {
  const rivals=new Map(),names=new Map(data.players.map(p=>[p.id,p.tag]));
  for(const match of data.results) {
    const index=match.playerIds.indexOf(player.id);if(index<0)continue;
    const other=match.playerIds[1-index];if(!other)continue;
    const row=rivals.get(other)||{id:other,tag:names.get(other)||match.playerTags?.[1-index]||`Rival #${other}`,wins:0,losses:0};
    row[index===0?'wins':'losses']++;rivals.set(other,row);
  }
  return [...rivals.values()].sort((a,b)=>(b.wins+b.losses)-(a.wins+a.losses)||a.tag.localeCompare(b.tag)).slice(0,5);
}
function openPlayer(player) {
  $('#drawer-rank').textContent=String(player.rank);$('#drawer-art').replaceChildren(imageNode(mainList(player)[0]?.name,'portrait'));
  $('#player-title').textContent=player.tag;$('#player-subtitle').textContent=playerSub(player);
  $('#player-movement').textContent=`${movement(player).text} ${movement(player).label}`;
  const stats=[[String(player.rating),'Puntos'],[`${player.wins}–${player.losses}`,'Sets G–P'],[String(player.events),'Torneos']];
  $('#player-stats').replaceChildren(...stats.map(([value,label],index)=>{const d=element('div'),v=element('strong',value);if(!index)v.style.color=damageColor(player.rank);d.append(v,element('span',label));return d;}));
  $('#player-summary').textContent=`#${player.rank} provisional · ${snapshot.rankingScope==='guatemala'?'Solo Guatemala':'Guatemala + internacionales'} · ${snapshot.seasonLabel}. Elegibilidad: ${player.countryBasis}. Historial de eventos admitidos; puede faltar actividad de start.gg.`;
  const mains=mainList(player),coverage=player.mainCoverage;
  $('#player-mains').replaceChildren(...mains.map((m,i)=>{const d=element('div',undefined,'main-usage'),label=element('span',m.name);label.append(element('small',`${i===0?'Principal detectado':'Secundario'} · ${m.games} partidas`));d.append(imageNode(m.name),label);return d;}));
  const near=mains.length>1 && mains[1].games>=mains[0].games*.8;
  $('#player-main-note').textContent=coverage?`${coverage.gamesWithSelections} partidas con personaje registrado en ${coverage.setsWithSelections} de ${coverage.setsQueried} sets consultados. ${mains.length?'El main se estima por uso registrado; la cobertura puede ser parcial.':'Sin datos para detectar un main.'}${near?' Uso repartido: los dos más usados tienen cantidades cercanas (el segundo alcanza al menos el 80% del primero). Podrá revisarse cuando existan cuentas.':''}${coverage.ambiguousGames?` ${coverage.ambiguousGames} partidas con selecciones ambiguas se omitieron.`:''}`:'Todavía no hay datos de personajes para este jugador.';
  if(!mains.length)$('#player-mains').append(element('span','?','unknown-art'));
  const view=activityView(player,snapshot);
  $('#player-recent').replaceChildren(...(view?.ledger||[]).slice(0,5).map(e=>{const url=safeLink(e.url),r=element(url?'a':'div',undefined,'drawer-event'),label=element('span',e.name),record=element('b',`${e.wins}–${e.losses}`);label.append(element('small',`${e.date} · ${e.country}`));record.style.color=e.wins>e.losses?'#5BE38A':e.wins<e.losses?'#FF4D2E':'#F4F1EA';if(url){r.href=url;r.target='_blank';r.rel='noopener noreferrer';}r.append(label,record);return r;}));
  if(!view)$('#player-recent').append(element('p','El detalle por torneo no está disponible en este corte anterior.','drawer-note'));
  $('#player-rivals').replaceChildren(...playerRivals(player,snapshot).map(r=>{const d=element('div',undefined,'drawer-rival'),record=element('b',`${r.wins}–${r.losses}`);record.style.color=r.wins>r.losses?'#5BE38A':r.wins<r.losses?'#FF4D2E':'#F4F1EA';d.append(element('span',r.tag),record);return d;}));
  allPlayerMatches=snapshot.results.filter(m=>m.playerIds.includes(player.id));showPlayerMatches();renderActivity(player);
  const url=safeLink(player.url);$('#player-link').hidden=!url;if(url)$('#player-link').href=url;
  if(!$('#player-dialog').open)$('#player-dialog').showModal();$('#player-dialog').scrollTop=0;
}
function render() {
  const local=snapshot.rankingScope==='guatemala';
  openingState(false);
  $('#scope-local').disabled=!published.localRanking;$('#scope-combined').disabled=false;
  $('#scope-local').setAttribute('aria-pressed',String(!includeInternational));$('#scope-combined').setAttribute('aria-pressed',String(includeInternational));
  const archived = historicalSeason(snapshot.seasonYear);
  renderSeasonLinks();
  $('#refresh').hidden = viewingArchive;
  const year = snapshot.seasonYear;
  const final = viewingArchive || finalCut(snapshot);
  let schedule = 'Ambas vistas se actualizan los domingos a las 00:00 de Guatemala. La publicación puede demorar.';
  if (archived) schedule = final ? 'El selector permite volver al ranking vigente.' : 'El cierre anual está pendiente de publicación.';
  $('#schedule-note').textContent = schedule;
  const cutTitle = final ? `Corte final ${year}` : archived ? `Último corte ${year}` : 'Ranking piloto';
  $('#data-status').textContent = `${cutTitle} · ${local ? 'Solo Guatemala' : 'Guatemala + internacionales'}`;
  $('#updated').textContent=`Datos: ${dateFormat.format(new Date(snapshot.generatedAt))}`;
  $('#scope-help').textContent=local?'Cálculo independiente con eventos de Guatemala. Cambian puntos, actividad y elegibilidad; las flechas comparan únicamente cortes de esta vista.':'Incluye los eventos admitidos de Guatemala y del extranjero. “Solo Guatemala” recalcula toda la clasificación con eventos locales.';
  $('#list-note').textContent=`${snapshot.scope} Corte ${snapshot.seasonLabel} · ${snapshot.methodVersion}. ${snapshot.previousCutAt?'Movimiento frente al corte del '+dateFormat.format(new Date(snapshot.previousCutAt)):'Sin corte anterior comparable para mostrar movimientos.'}`;
  $('#footer-method').textContent=snapshot.methodVersion;
  document.querySelectorAll('a[href^="./metodologia.html"]').forEach(link => {
    link.href = methodologyUrl(local, snapshot.seasonYear, link.hash);
  });
  renderHero();
  const {players, meta} = top100Data(snapshot, podiumPlayerId);
  top100.setData(players, meta);
}
function setScope(international) {
  if(!published || (!international&&!published.localRanking))return;
  includeInternational=international;snapshot=chooseSnapshot(published,international);
  if($('#player-dialog').open)$('#player-dialog').close();render();
}
function changeScope(international) {
  if (scopeChanging || international === includeInternational || !published) return;
  scopeChanging = true;
  top100.setLoading(true);
  // Both views are in memory. Let the loading state paint before replacing the rows.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    setScope(international);
    scopeChanging = false;
  }));
}
// Background checks stay quiet while a complete cut is on screen: one slow answer on a weak
// connection is not worth an alarm. The notice appears when the visitor asked, when nothing could
// be loaded, or after three checks in a row failed.
let failedChecks=0;
async function refresh(asked=false) {
  if (loading || viewingArchive) return;
  loading = true;
  $('#refresh').disabled = true;
  if (!snapshot && latestSeason === null) top100?.setLoading(true);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const live = await fetchCut('./data/public.json', controller.signal);
    const lastSeason = latestSeason;
    latestSeason = activeSeason(live.seasonYear);
    closing = live.seasonYear < latestSeason ? live : null;
    let next = live.seasonYear === latestSeason ? live : null;
    let archiveUnavailable = false;

    if (historicalSeason(requestedSeason)) {
      if (requestedSeason === live.seasonYear) {
        next = live;
      } else {
        try {
          const archive = await fetchCut(`./data/season-${requestedSeason}.json`, controller.signal);
          if (archive.seasonYear !== requestedSeason || !archive.localRanking
              || archive.seasonLabel !== `01/01/${requestedSeason} – 31/12/${requestedSeason}`) throw new Error('Archivo inválido');
          next = archive;
          viewingArchive = true;
        } catch {
          archiveUnavailable = true;
        }
      }
    }

    const chosen = next ? chooseSnapshot(next, includeInternational) : null;
    const changed = lastSeason !== latestSeason || snapshot?.generatedAt !== chosen?.generatedAt
      || snapshot?.rankingScope !== chosen?.rankingScope || snapshot?.seasonYear !== chosen?.seasonYear;
    published = next;
    snapshot = chosen;
    if (changed || asked) {
      if (changed && $('#player-dialog').open) $('#player-dialog').close();
      if (snapshot) render();
      else renderWaitingSeason();
    }
    $('#load-error').hidden = !archiveUnavailable;
    if (archiveUnavailable) $('#load-error').textContent = `No pudimos cargar la temporada ${requestedSeason}.`;
    failedChecks = 0;
    offerSeasonWelcome();
  } catch {
    failedChecks++;
    if (latestSeason === null) {
      top100?.setError();
      $('#data-status').textContent = 'Ranking no disponible';
      $('#updated').textContent = 'Usa Actualizar para intentarlo de nuevo.';
    }
    if (latestSeason !== null && asked !== true && failedChecks < 3) return;
    $('#load-error').textContent = 'No pudimos actualizar el ranking. Intenta de nuevo en un momento.';
    $('#load-error').hidden = false;
  } finally {
    clearTimeout(timer);
    loading = false;
    $('#refresh').disabled = false;
  }
}
function renderDemo(slug='pikachu',animate=false) {
  const selected=CHARACTER_CATALOG.find(c=>c.slug===slug)||CHARACTER_CATALOG[0];if(!selected)return;
  $('#demo-art').replaceChildren(imageNode(selected.name,'portrait'));$('#demo-icon').replaceChildren(imageNode(selected.name));$('#demo-main-name').textContent=`Main · ${selected.name}`;
  document.querySelectorAll('#demo-roster button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.slug===selected.slug)));
  if(animate){$('#demo-card').classList.remove('is-pop');requestAnimationFrame(()=>requestAnimationFrame(()=>$('#demo-card').classList.add('is-pop')));$('#demo-status').textContent=`Carta de demostración: ${selected.name}. No se guardó tu selección.`;}
}
// Keep browser-only bindings after this boundary so contract tests load pure helpers.
const pageParams = new URLSearchParams(window.location.search);
requestedSeason = /^20[2-9]\d$/.test(pageParams.get('season') || '') ? Number(pageParams.get('season')) : null;
includeInternational = pageParams.get('scope') === 'international';
top100 = RSBTop100.mount($('#clasificados'), {
  onSelect: row => {
    const player = snapshot?.players.find(entry => entry.id === row.id);
    if (player) openPlayer(player);
  },
  onFilterChange: updatePodiumVisibility
});
document.addEventListener('rsb:account', event => {
  podiumPlayerId = event.detail.playerId;
  renderPodium();
  if (snapshot) top100.setMe(snapshot.players.find(player => player.id === podiumPlayerId)?.id ?? null);
});
document.addEventListener('rsb:agenda-featured', event => {
  podiumTournament = event.detail;
  renderPodium();
});
$('#podio')?.addEventListener('click', event => {
  const id = event.target.closest('button[data-player-id]')?.dataset.playerId;
  const player = snapshot?.players.find(entry => entry.id === id);
  if (player) openPlayer(player);
});
$('#scope-local').onclick=()=>changeScope(false);$('#scope-combined').onclick=()=>changeScope(true);
$('#refresh').onclick=()=>refresh(true);$('#player-close').onclick=()=>$('#player-dialog').close();
$('#player-dialog').addEventListener('click',event=>{const rect=$('#player-dialog').getBoundingClientRect();if(event.target===$('#player-dialog')&&(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom))$('#player-dialog').close();});
$('#player-all-results').onclick=()=>showPlayerMatches();$('#player-more').onclick=()=>{visibleMatches+=20;renderPlayerMatches();};
$('#ticker-pause').onclick=()=>{const paused=$('#ticker-track').classList.toggle('is-paused');$('#ticker-pause').setAttribute('aria-pressed',String(paused));$('#ticker-pause').setAttribute('aria-label',paused?'Reanudar barra de resultados':'Pausar barra de resultados');$('#ticker-pause').textContent=paused?'▶':'Ⅱ';};
$('#demo-roster').replaceChildren(...CHARACTER_CATALOG.map(c=>{const b=element('button');b.type='button';b.dataset.slug=c.slug;b.title=c.name;b.setAttribute('aria-label',`Probar ${c.name}`);b.setAttribute('aria-pressed','false');b.append(imageNode(c.name));b.onclick=()=>renderDemo(c.slug,true);return b;}));
renderDemo();refresh();setInterval(()=>{if(!document.hidden)refresh();},60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
